/**
 * Per-day Mike notes: the line-based note document behind the notes page.
 *
 * The document is deliberately tiny and local-only (like the diary): an
 * ordered list of user lines, Mike replies and references to food that was
 * logged from a line. Nothing here talks to the network; the line router only
 * classifies text and delegates the real food work to `voiceFoodLog`.
 */
import { formatDate, t } from "../i18n";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { addDays, getDayCutoffHour, isValidKey, localDateKey, todayKey } from "./dates";
import { isFoodScaleQuestion, isMikeRecipeRequest, isRedFlagPrompt, isStatedRestriction } from "./mikeChat";
import { isGeneralTask, leadsWithTaskVerb } from "./mikeConversation";
import { isPersistedSuggestion, loadSessions, type PersistedSuggestion } from "./mikeChatHistory";
import { isMealId, type MealId } from "./diaryMeals";
import type { CustomFood } from "./storage";
import {
  genericDishFollowUp,
  hasListedName,
  isLikelyFoodLogUtterance,
  MEAL_COMPANY_WORDS,
  MEAL_OCCASION_WORDS,
  splitTrailingQuestion,
  parseAndResolveVoiceLog,
  parseFoodLogLocally,
  type ParseAndResolveOptions,
  type VoiceLogResolvedItem,
} from "./voiceFoodLog";
import { normalizeFractions } from "./servingQuantity";

export const MIKE_NOTES_STORAGE_KEY = "mike:notes:v1";

export interface NoteLoggedItem {
  entryId: string;
  foodId: string;
  name: string;
  portion: string;
  kcal: number | null;
}

export interface NoteLogRef {
  meal: MealId;
  totalKcal: number | null;
  entryIds: string[];
  items: NoteLoggedItem[];
  undone?: boolean;
}

export interface NoteUserEntry {
  id: string;
  kind: "user";
  text: string;
  createdAt: number;
  updatedAt?: number;
}

export interface NoteMikeEntry {
  id: string;
  kind: "mike";
  text: string;
  createdAt: number;
  replyToId?: string;
  isClarification?: boolean;
  /** A guest asked Mike something: the reply invites them to sign up (or sign in). */
  needsAccount?: boolean;
}

export interface NoteLogEntry {
  id: string;
  kind: "log";
  createdAt: number;
  sourceLineId: string;
  log: NoteLogRef;
}

export type NoteEntry = NoteUserEntry | NoteMikeEntry | NoteLogEntry;

export interface NoteDayDocument {
  date: string;
  entries: NoteEntry[];
  latestRecipes?: { replyId: string; cards: PersistedSuggestion[] };
  updatedAt: number;
}

export interface MikeNotesStore {
  version: 1;
  migratedChatHistory: boolean;
  days: Record<string, NoteDayDocument>;
}

export interface AppendUserLineOptions {
  id?: string;
  createdAt?: number;
}

export interface AppendMikeReplyOptions extends AppendUserLineOptions {
  replyToId?: string;
  suggestions?: PersistedSuggestion[];
  isClarification?: boolean;
  needsAccount?: boolean;
}

export interface AttachLogOptions {
  id?: string;
  createdAt?: number;
}

export type NoteLineClassification =
  | { kind: "food"; /** Text to log, when a trailing question was split off. */ foodText?: string; question?: string }
  | { kind: "question" }
  | { kind: "unclear"; followUp: string };

export interface ClassifyNoteLineOptions {
  catalogFoods?: readonly Food[];
  customFoods?: CustomFood[];
  /** Mike's immediately preceding message, when it was a coaching question. A
   *  short, food-free answer ("Mornings.", "Yes") then stays conversation. */
  previousMike?: PrecedingMikeTurn | null;
  /** The open thread is a general conversation (write, math, code…): a vague
   *  follow-up stays chat instead of asking "did you eat that?". */
  generalThread?: boolean;
  /** Open chat can ask a natural follow-up for a message with no clear food intent. */
  conversation?: boolean;
}

/** Mike's message right before the person's line. */
export interface PrecedingMikeTurn {
  text: string;
  /** A "How many eggs?" / "What did you have for lunch?" portion or meal
   *  clarification: its answer is food, never coaching talk. */
  isClarification?: boolean;
}

/** The message Mike sent immediately before `lineId`, or null when the
 *  person's line is the first of the thread or follows another person line. */
export function precedingMikeTurn(day: NoteDayDocument | undefined, lineId: string): PrecedingMikeTurn | null {
  const entries = day?.entries ?? [];
  const index = entries.findIndex((entry) => entry.id === lineId);
  for (let i = index - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === "log") continue;
    if (entry.kind !== "mike") return null;
    return { text: entry.text, ...(entry.isClarification ? { isClarification: true } : {}) };
  }
  return null;
}

export type NoteFoodResolution =
  | { kind: "logged"; mealSlot: MealId; items: VoiceLogResolvedItem[]; unmatched?: VoiceLogResolvedItem[] }
  | { kind: "unclear"; followUp: string }
  /** The search only found foods that share no word with the line ("that
   *  wasn't a question tho" → Thompson grapes): it was chat, not food. */
  | { kind: "not_food" };

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}


function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function emptyStore(): MikeNotesStore {
  return { version: 1, migratedChatHistory: false, days: {} };
}

function readLoggedItem(value: unknown): NoteLoggedItem | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.entryId !== "string" ||
    typeof value.foodId !== "string" ||
    typeof value.name !== "string" ||
    typeof value.portion !== "string"
  ) {
    return null;
  }
  return {
    entryId: value.entryId,
    foodId: value.foodId,
    name: value.name,
    portion: value.portion,
    kcal: finiteOrNull(value.kcal),
  };
}

function readLogRef(value: unknown): NoteLogRef | null {
  if (!isRecord(value) || !isMealId(value.meal)) return null;
  if (!Array.isArray(value.entryIds) || !value.entryIds.every((id) => typeof id === "string")) return null;
  if (!Array.isArray(value.items)) return null;
  const items = value.items
    .map(readLoggedItem)
    .filter((item): item is NoteLoggedItem => item !== null);
  return {
    meal: value.meal,
    totalKcal: finiteOrNull(value.totalKcal),
    entryIds: [...value.entryIds],
    items,
    ...(typeof value.undone === "boolean" ? { undone: value.undone } : {}),
  };
}

function readEntry(value: unknown): NoteEntry | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.createdAt !== "number" ||
    !Number.isFinite(value.createdAt)
  ) {
    return null;
  }
  const base = { id: value.id, createdAt: value.createdAt };
  if (value.kind === "user" && typeof value.text === "string") {
    return {
      ...base,
      kind: "user",
      text: value.text,
      ...(finiteOrNull(value.updatedAt) != null ? { updatedAt: finiteOrNull(value.updatedAt)! } : {}),
    };
  }
  if (value.kind === "mike" && typeof value.text === "string") {
    return {
      ...base,
      kind: "mike",
      text: value.text,
      ...(typeof value.replyToId === "string" ? { replyToId: value.replyToId } : {}),
      ...(typeof value.isClarification === "boolean" ? { isClarification: value.isClarification } : {}),
      ...(typeof value.needsAccount === "boolean" ? { needsAccount: value.needsAccount } : {}),
    };
  }
  if (value.kind === "log" && typeof value.sourceLineId === "string") {
    const log = readLogRef(value.log);
    if (log) return { ...base, kind: "log", sourceLineId: value.sourceLineId, log };
  }
  return null;
}

function readDay(value: unknown, key: string): NoteDayDocument | null {
  if (!isRecord(value) || !Array.isArray(value.entries)) return null;
  const saved = value.latestRecipes;
  const latestRecipes = isRecord(saved) && typeof saved.replyId === "string" && Array.isArray(saved.cards)
    ? { replyId: saved.replyId, cards: saved.cards.filter(isPersistedSuggestion).slice(0, 3) } : undefined;
  return {
    date: typeof value.date === "string" && isValidKey(value.date) ? value.date : key,
    entries: value.entries.map(readEntry).filter((entry): entry is NoteEntry => entry !== null),
    ...(latestRecipes?.cards.length ? { latestRecipes } : {}),
    updatedAt: finiteOrNull(value.updatedAt) ?? 0,
  };
}

function readStore(raw: unknown): MikeNotesStore {
  if (!isRecord(raw) || raw.version !== 1) return emptyStore();
  const days: Record<string, NoteDayDocument> = {};
  if (isRecord(raw.days)) {
    for (const [key, value] of Object.entries(raw.days)) {
      const day = readDay(value, key);
      if (day) days[day.date] = day;
    }
  }
  return { version: 1, migratedChatHistory: raw.migratedChatHistory === true, days };
}

/** Reads the store, running the one-time chat migration when needed. */
export function loadNotesStore(): MikeNotesStore {
  let store: MikeNotesStore;
  try {
    store = readStore(JSON.parse(storage()?.getItem(MIKE_NOTES_STORAGE_KEY) ?? "null"));
  } catch {
    store = emptyStore();
  }
  if (!store.migratedChatHistory) {
    store = migrateChatSessionsToNotes(store);
    saveNotesStore(store);
  }
  return store;
}

export function saveNotesStore(store: MikeNotesStore): void {
  try {
    storage()?.setItem(MIKE_NOTES_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // quota/private mode: keep the in-memory copy, never throw at the caller
  }
}

/** Fired on window as the notes conversation is wiped, so every mounted notes
 *  page (the visible one or a swipe neighbour) drops its in-memory copy. */
export const MIKE_NOTES_CLEARED_EVENT = "mike:notes-cleared";

let notesGeneration = 0;

/** Counts every wipe. Work started before a wipe compares its number and stays out. */
export function mikeNotesGeneration(): number {
  return notesGeneration;
}

/**
 * Leaving the Mike tab wipes the whole notes conversation: every day's lines,
 * Mike replies and logged-food cards. Only the notes document goes; the diary
 * entries those cards pointed at are never touched. The one-time migration
 * flag stays set, so the legacy recipe chat can never be pulled back in.
 * Mounted pages hear the event first and flush their pending removals, then
 * the empty store is written.
 */
export function clearMikeNotesConversation(): void {
  notesGeneration += 1;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MIKE_NOTES_CLEARED_EVENT));
  saveNotesStore({ version: 1, migratedChatHistory: true, days: {} });
}

/** "New chat": drops one day's conversation. Food it logged stays in the diary. */
export function clearDayNote(store: MikeNotesStore, dateKey: string): boolean {
  if (!store.days[dateKey]) return false;
  delete store.days[dateKey];
  return true;
}

export function getDayNote(store: MikeNotesStore, dateKey: string): NoteDayDocument {
  return store.days[dateKey] ?? { date: dateKey, entries: [], updatedAt: 0 };
}

/** Newest `createdAt` of a day's entries (or of all days when no key is given),
 *  or null when there are no entries. Read-only: day notes use `createdAt`,
 *  so a caller can feed it to the idle-reset helpers without deleting notes. */
export function lastNoteEntryAt(store: MikeNotesStore, dateKey?: string): number | null {
  const days = dateKey === undefined
    ? Object.values(store?.days ?? {})
    : [store?.days?.[dateKey]];
  let latest: number | null = null;
  for (const day of days) {
    if (!day || !Array.isArray(day.entries)) continue;
    for (const entry of day.entries) {
      if (!entry || typeof entry.createdAt !== "number" || !Number.isFinite(entry.createdAt)) continue;
      if (latest === null || entry.createdAt > latest) latest = entry.createdAt;
    }
  }
  return latest;
}

function withDay(store: MikeNotesStore, dateKey: string, entries: NoteEntry[]): NoteDayDocument {
  const day: NoteDayDocument = { ...store.days[dateKey], date: dateKey, entries, updatedAt: Date.now() };
  store.days[dateKey] = day;
  return day;
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function hasNoteContent(day: NoteDayDocument | undefined): boolean {
  if (!day) return false;
  return day.entries.some((entry) =>
    entry.kind === "log" ? !entry.log.undone : entry.text.trim().length > 0,
  );
}

/** Seven local-day keys, oldest first, ending with today (cutoff-aware). */
export function lastSevenDays(todayDateKey?: string): string[] {
  const end = todayDateKey && isValidKey(todayDateKey) ? todayDateKey : todayKey(getDayCutoffHour());
  return Array.from({ length: 7 }, (_, index) => addDays(end, index - 6));
}

/** "Thursday, December 3" — the date stamp above the note body. */
export function formatNoteDateStamp(dateKey: string): string {
  if (!isValidKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split("-").map(Number);
  return formatDate(new Date(y, m - 1, d), { weekday: "long", month: "long", day: "numeric" });
}

export function appendUserLine(
  store: MikeNotesStore,
  dateKey: string,
  text: string,
  options: AppendUserLineOptions = {},
): NoteUserEntry {
  const entry: NoteUserEntry = {
    id: options.id ?? newId("note-u"),
    kind: "user",
    text,
    createdAt: options.createdAt ?? Date.now(),
  };
  withDay(store, dateKey, [...getDayNote(store, dateKey).entries, entry]);
  return entry;
}

export function appendMikeReply(
  store: MikeNotesStore,
  dateKey: string,
  text: string,
  options: AppendMikeReplyOptions = {},
): NoteMikeEntry {
  const entry: NoteMikeEntry = {
    id: options.id ?? newId("note-m"),
    kind: "mike",
    text,
    createdAt: options.createdAt ?? Date.now(),
    ...(options.replyToId ? { replyToId: options.replyToId } : {}),
    ...(options.isClarification ? { isClarification: true } : {}),
    ...(options.needsAccount ? { needsAccount: true } : {}),
  };
  const day = withDay(store, dateKey, [...getDayNote(store, dateKey).entries, entry]);
  if (options.suggestions?.length) day.latestRecipes = { replyId: entry.id, cards: options.suggestions.slice(0, 3) };
  else delete day.latestRecipes;
  return entry;
}

/** Edits text in place. A line that already logged food is never re-logged. */
export function updateUserLineText(
  store: MikeNotesStore,
  dateKey: string,
  lineId: string,
  text: string,
): boolean {
  const day = getDayNote(store, dateKey);
  let changed = false;
  const entries = day.entries.map((entry) => {
    if (entry.kind === "user" && entry.id === lineId) {
      changed = true;
      return { ...entry, text, updatedAt: Date.now() };
    }
    return entry;
  });
  if (changed) withDay(store, dateKey, entries);
  return changed;
}

export function updateMikeReplyText(
  store: MikeNotesStore,
  dateKey: string,
  replyId: string,
  text: string,
): boolean {
  const day = getDayNote(store, dateKey);
  let changed = false;
  const entries = day.entries.map((entry) => {
    if (entry.kind === "mike" && entry.id === replyId) {
      changed = true;
      return { ...entry, text };
    }
    return entry;
  });
  if (changed) withDay(store, dateKey, entries);
  return changed;
}

/** Diary entry ids still logged from this line (used for "remove logged food too?"). */
export function linkedLoggedEntryIds(day: NoteDayDocument | undefined, lineId: string): string[] {
  if (!day) return [];
  const ids = new Set<string>();
  for (const entry of day.entries) {
    if (entry.kind !== "log" || entry.log.undone || entry.sourceLineId !== lineId) continue;
    for (const id of entry.log.entryIds) ids.add(id);
  }
  return [...ids];
}

/** Removes a line; with `alsoRemoveLogs`, removes every log linked to it. */
export function removeNoteEntry(
  store: MikeNotesStore,
  dateKey: string,
  entryId: string,
  alsoRemoveLogs = false,
): boolean {
  const day = getDayNote(store, dateKey);
  const entries = day.entries.filter((entry) => {
    if (entry.id === entryId) return false;
    if (alsoRemoveLogs && entry.kind === "log" && entry.sourceLineId === entryId) return false;
    return true;
  });
  if (entries.length === day.entries.length) return false;
  withDay(store, dateKey, entries);
  return true;
}

export function attachLogToLine(
  store: MikeNotesStore,
  dateKey: string,
  lineId: string,
  log: NoteLogRef,
  options: AttachLogOptions = {},
): NoteLogEntry {
  const entry: NoteLogEntry = {
    id: options.id ?? newId("note-log"),
    kind: "log",
    createdAt: options.createdAt ?? Date.now(),
    sourceLineId: lineId,
    log,
  };
  withDay(store, dateKey, [...getDayNote(store, dateKey).entries, entry]);
  return entry;
}

export function markLogUndone(store: MikeNotesStore, dateKey: string, logEntryId: string): boolean {
  const day = getDayNote(store, dateKey);
  let changed = false;
  const entries = day.entries.map((entry) => {
    if (entry.kind === "log" && entry.id === logEntryId && !entry.log.undone) {
      changed = true;
      return { ...entry, log: { ...entry.log, undone: true } };
    }
    return entry;
  });
  if (changed) withDay(store, dateKey, entries);
  return changed;
}

/**
 * One-time, non-destructive migration of legacy chat sessions into day notes.
 * The chat-history key is only ever read; the `migratedChatHistory` flag makes
 * a second call a no-op.
 */
export function migrateChatSessionsToNotes(store: MikeNotesStore = emptyStore()): MikeNotesStore {
  if (store.migratedChatHistory) return store;
  const result: MikeNotesStore = {
    version: 1,
    migratedChatHistory: true,
    days: { ...store.days },
  };
  const cutoff = getDayCutoffHour();
  const stamp = (session: { createdAt: number; updatedAt: number }) =>
    session.createdAt > 0 ? session.createdAt : session.updatedAt;
  // loadSessions() is newest-first; notes read oldest-first within a day.
  const sessions = [...loadSessions()].sort((a, b) => stamp(a) - stamp(b));
  for (const session of sessions) {
    const timestamp = stamp(session);
    const dateKey = timestamp > 0 ? localDateKey(new Date(timestamp), cutoff) : todayKey();
    const existing = result.days[dateKey] ?? { date: dateKey, entries: [], updatedAt: 0 };
    const entries = [...existing.entries];
    const createdAt = timestamp > 0 ? timestamp : Date.now();
    let lastUserEntryId: string | null = null;

    for (const message of session.messages) {
      const id = `migrated-${message.id}`;
      if (message.role === "user") {
        entries.push({ id, kind: "user", text: message.text, createdAt });
        lastUserEntryId = id;
        continue;
      }
      entries.push({ id, kind: "mike", text: message.text, createdAt });
      const voiceLog = message.voiceLog;
      const entryIds = voiceLog?.loggedEntryIds ?? [];
      if (voiceLog && entryIds.length > 0) {
        entries.push({
          id: `${id}-log`,
          kind: "log",
          createdAt,
          sourceLineId: lastUserEntryId ?? id,
          log: {
            meal: voiceLog.loggedMeal ?? voiceLog.mealSlot,
            // Legacy voice-log items never stored a calorie total, so do not
            // invent one here — the diary remains the source of truth.
            totalKcal: null,
            entryIds: [...entryIds],
            items: voiceLog.items.map((item, index) => ({
              entryId: entryIds[index] ?? item.id,
              foodId: item.foodId ?? "",
              name: item.foodName ?? item.query ?? item.spoken,
              portion: `${item.quantity} ${item.unit}`.trim(),
              kcal: null,
            })),
          },
        });
      }
    }
    result.days[dateKey] = { date: dateKey, entries, updatedAt: Date.now() };
  }
  return result;
}

const QUESTION_START =
  /^(?:what|why|how|when|where|who|which|can|could|should|would|is|are|do|does|did|am\s+i|tell\s+me|explain|describe|rate|compare|check)\b/i;
const BARE_MEAL =
  /^(?:(?:please\s+)?(?:log|record|add|track)\s+)?(?:my\s+|our\s+)?(breakfast|brunch|lunch|dinner|supper|snacks?)\s*[.!]?$/i;
const LOG_LEAD =
  /^(?:(?:please\s+)?(?:can\s+you\s+)?(?:log|record|add|track)\b|(?:i|we)\s+(?:just\s+)?(?:had|ate|drank)\b|just\s+(?:had|ate|drank)\b|had\b|ate\b|drank\b)/i;
const QUANTITY =
  /\b(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|couple|some)\b/i;
/** A real amount: a number or a unit. "a" and "some" are too common in chat. */
const STRICT_QUANTITY =
  /\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|couple|cups?|grams?|g|oz|ounces?|slices?|pieces?|bowls?|servings?|tbsp|tsp|handful)\b/i;
const COMPOUND = /\b(?:and|with|plus|,)\b/i;
const CORE_FOOD_WORDS =
  /\b(?:eggs?|banana|apple|orange|oatmeal|oats?|coffee|tea|latte|toast|bread|sourdough|bagel|muffin|yogurt|milk|cheese|butter|chicken|turkey|beef|pork|bacon|salmon|tuna|fish|shrimp|prawn|tofu|rice|quinoa|pasta|noodles?|salad|caesar|broccoli|spinach|kale|greens|carrots?|potatoes?|avocado|almonds?|peanuts?|strawberr\w*|blueberr\w*|berries|beans?|lentils?|chickpeas?|soup|curry|stew|sandwich|wrap|burrito|pizza|granola|honey|oil)\b/gi;
const GENERIC_NAME_WORDS = new Set([
  "with", "cooked", "raw", "dry", "frozen", "fresh", "large", "medium", "small", "plain",
  "sweet", "whole", "low", "fat", "skin", "food", "serving", "pieces", "piece", "water",
  "dried", "boiled", "baked", "roasted", "prepared", "without", "salt", "hard", "soft",
  "fluid", "canned", "drained", "commercially", "skinless", "boneless", "in", "the",
]);

function addFoodTokens(target: Set<string>, name: string): void {
  for (const token of name.toLowerCase().split(/[^a-z]+/)) {
    if (token.length >= 4 && !GENERIC_NAME_WORDS.has(token)) target.add(token);
  }
}

function knownFoodTokens(options: ClassifyNoteLineOptions): Set<string> {
  const tokens = new Set<string>();
  for (const food of options.catalogFoods ?? FOODS) addFoodTokens(tokens, food.name);
  for (const food of options.customFoods ?? []) addFoodTokens(tokens, food.name);
  return tokens;
}

function foodTokenCount(text: string, known: Set<string>): number {
  const found = new Set<string>();
  for (const match of text.toLowerCase().match(CORE_FOOD_WORDS) ?? []) found.add(match);
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    if (known.has(word)) found.add(word);
  }
  return found.size;
}

/** Everyday words that also appear inside long USDA food names. */
const NOT_FOOD_WORDS = new Set([
  "that", "this", "with", "such", "type", "than", "then", "they", "them", "what", "when", "were", "wasn",
  "question", "answer", "about", "just", "like", "really", "thanks", "okay", "sure", "know", "think",
  "though", "your", "yours", "have", "from", "into", "only", "also", "more", "most", "some", "much",
]);

function contentWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => word.length >= 3 && !NOT_FOOD_WORDS.has(word));
}

function stem(word: string): string {
  // "donut" is the USDA "doughnut".
  return word.replace(/(?:ies)$/, "y").replace(/(?:es|s)$/, "").replace(/^donut$/, "doughnut");
}

/** Whether a typed line and a food name share a real word: a whole word, a
 *  plural, or a typed stem of four letters or more ("strawb" → strawberries). */
export function sharesFoodWord(typed: string, foodName: string): boolean {
  const nameWords = contentWords(foodName).map(stem);
  return contentWords(typed).some((raw) => {
    const word = stem(raw);
    return nameWords.some((name) => name === word || (word.length >= 4 && name.startsWith(word)));
  });
}

/** Talk about the conversation itself ("that wasn't a question tho", "you
 *  misunderstood", "lol no") — chat for Mike, never a food log. */
const CONVERSATIONAL =
  /\b(?:was\s*n['’]?t|is\s*n['’]?t|did\s*n['’]?t|does\s*n['’]?t|do\s*n['’]?t|are\s*n['’]?t|were\s*n['’]?t|tho|though|lol|lmao|haha|you|your|you['’]?re|that['’]?s|it['’]?s|question|answer|meant|mean|misunderstood|joking|kidding|wrong|nope|yeah)\b/i;

function mealLabel(word: string): string {
  const lower = word.toLowerCase();
  if (lower === "brunch") return t("breakfast");
  if (lower === "supper") return t("dinner");
  if (lower === "snack") return t("snacks");
  if (lower === "breakfast") return t("breakfast");
  if (lower === "lunch") return t("lunch");
  if (lower === "dinner") return t("dinner");
  if (lower === "snacks") return t("snacks");
  return lower;
}

const VAGUE_LINE =
  /^(?:something|anything|stuff|food|nothing|idk|i\s+don'?t\s+know|not\s+sure|hm+|um+|uh+|maybe(?:\s+later)?|later|ok(?:ay)?|nvm|never\s*mind|test)\s*[.!?…]*$/i;
/** Conversational openers that are never a food log on their own. */
const NON_FOOD_CHAT =
  /^(?:help\b|please\s+help\b|(?:i\s*['’]?\s*m|i\s+am|i\s+feel|i\s+don['’]?t|i\s+do\s+not|i\s+can['’]?t|i\s+have\s+no|i\s+need\s+help|i\s+think|i\s+wish|i\s+hate|i\s+keep|i\s+never|i\s+always|im)\b|my\s+\w+|write\b|code\b|tell\s+me\b|can\s+you\b|could\s+you\b|do\s+you\b|are\s+you\b|should\s+i\b|where\s+do\s+i\b|how\s+(?:do|can|to)\b|why\b|what\b|who\b|when\b|where\b|which\b|is\s+\w+|are\s+\w+|does\b|did\b|will\b|would\b)/i;
const GREETING_LEAD =
  /^(?:hi|hello|hey|yo|thanks|thank\s+you|thx|good\s+(?:morning|afternoon|evening))\b[\s,.!:-]*/i;

/* ---- "How many …?" follow-up wording ---- */

/** Foods nobody counts one by one: "How much rice?", not "How many rice?". */
const MASS_FOODS = new Set([
  "milk", "rice", "bread", "butter", "cheese", "yogurt", "yoghurt", "oatmeal", "porridge", "pasta",
  "quinoa", "couscous", "hummus", "honey", "oil", "tofu", "chicken", "beef", "pork", "turkey",
  "bacon", "salmon", "tuna", "spinach", "kale", "broccoli", "asparagus", "granola", "cereal",
  "toast", "soup", "curry", "stew", "jam", "water", "juice", "wine", "beer", "cream", "flour",
  "sugar", "salt", "lettuce", "corn", "fruit", "meat", "ham", "steak", "lamb", "venison",
]);
/** Count nouns that do not change in the plural. */
const INVARIANT_FOODS = new Set(["fish", "shrimp", "sheep", "deer"]);
const IRREGULAR_PLURALS: Record<string, string> = {
  loaf: "loaves", leaf: "leaves", half: "halves", knife: "knives", wolf: "wolves",
};
const ES_AFTER_O = new Set(["potato", "tomato", "mango", "hero", "echo"]);

/** The plural of a single food noun ("banana" → "bananas"). Already-plural
 *  words ("eggs", "oats", "berries") come back unchanged. */
export function pluralizeFoodNoun(word: string): string {
  const lower = word.toLowerCase();
  if (!lower || INVARIANT_FOODS.has(lower)) return word;
  if (lower in IRREGULAR_PLURALS) return matchCase(word, IRREGULAR_PLURALS[lower]);
  // "eggs", "oats", "noodles": a trailing s that is not part of -ss / -us / -is.
  if (/s$/.test(lower) && !/(?:ss|us|is)$/.test(lower)) return word;
  if (/(?:s|x|z|ch|sh)$/.test(lower)) return `${word}es`;
  if (/[^aeiou]y$/.test(lower)) return `${word.slice(0, -1)}ies`;
  if (ES_AFTER_O.has(lower)) return `${word}es`;
  return `${word}s`;
}

function matchCase(original: string, plural: string): string {
  return original[0] === original[0].toUpperCase() && original[0] !== original[0].toLowerCase()
    ? plural[0].toUpperCase() + plural.slice(1)
    : plural;
}

/** The portion question for a bare food: "How many bananas?", "How many eggs?",
 *  "How much rice?". Only the last word is pluralised ("sweet potato" →
 *  "sweet potatoes"), and a mass food switches to "How much". */
export function howManyQuestion(query: string): string {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return t("How many?");
  const last = words[words.length - 1];
  const lower = last.toLowerCase();
  if (MASS_FOODS.has(lower) || /us$/.test(lower)) return t("How much {food}?", { food: words.join(" ") });
  return t("How many {food}?", { food: [...words.slice(0, -1), pluralizeFoodNoun(last)].join(" ") });
}

/** A line that starts with an explicit log command is always a log. */
const EXPLICIT_LOG_COMMAND =
  /^(?:(?:please|pls)\s+)?(?:(?:can|could)\s+you\s+)?(?:log|record|add|track)\b|^(?:(?:ok(?:ay)?|hey|so|now)[, ]+)?(?:let['’]?s|i['’]?ll|i\s+(?:want|need|would\s+like|['’]d\s+like)\s+to|i['’]?m\s+going\s+to|going\s+to|i\s+(?:am\s+)?gonna|i\s+wanna)\s+(?:log|record|add|track)\b/i;
/** Eating TALK, not an eating report: a negation ("I didn't eat two eggs",
 *  "haven't had lunch", "I skipped breakfast"), a hypothetical or future
 *  ("I could pack two eggs", "I'll have eggs later"), an intention or habit
 *  ("trying to eat more eggs and toast", "I usually have toast"), or a wish
 *  ("I love eggs", "I want two eggs"). */
const NEGATED_EATING =
  /\b(?:didn['’]?t|did\s+not|haven['’]?t|have\s+not|hadn['’]?t|had\s+not|never|won['’]?t|will\s+not|wasn['’]?t|weren['’]?t|can['’]?t|couldn['’]?t|don['’]?t|do\s+not|not|no)\b(?:\s+\w+){0,3}?\s+(?:eat|ate|eaten|eating|have|had|having|drink|drank|drunk|finish|finished|touch|touched)\b|\b(?:skipp?(?:ed|ing)|skip|missed|forgot(?:\s+to\s+eat)?)\b/i;
const HYPOTHETICAL_EATING =
  /\b(?:could|can|should|would|might|may|will|shall|gonna|going\s+to|about\s+to|plan(?:ning)?\s+to|want(?:ed|s|ing)?\s+to|wanna|need(?:ed|s)?\s+to|have\s+to|has\s+to|must|ought\s+to|supposed\s+to|trying\s+to|try(?:ing)?\s+to|tried\s+to|hop(?:e|ing)\s+to|thinking\s+(?:of|about)|let['’]?s|what\s+if|if\s+i|i['’]?ll|i['’]?d|we['’]?ll|we['’]?d|tomorrow|usual|usually|always|often|sometimes|every\s+(?:day|morning|night|evening)|tend\s+to|used\s+to|keep|kept|pack(?:ing)?|prep(?:ping)?|cook(?:ing)?\s+(?:up\s+)?(?:some\s+)?for|buy(?:ing)?|bought|shopping|craving|crave|love|like|enjoy|prefer|miss|hate|avoid|want|wish|need)\b/i;

/** "I had two eggs", "just ate toast": a plain report of a meal. */
const PAST_REPORT_LEAD = /^(?:(?:i|we)\s+(?:just\s+)?|just\s+)?(?:had(?!\s+to\b)|ate|drank|eaten)\b/i;

/** A meal report inside a longer line ("I avoid dairy but I had two eggs"). */
const MEAL_REPORT_ANYWHERE = /\b(?:i|we)\s+(?:just\s+|also\s+)?(?:had(?!\s+to\b)|ate|drank|eaten)\b/i;

/** Whether the line talks ABOUT eating instead of reporting a meal. */
export function isEatingTalk(line: string): boolean {
  const clean = line.trim();
  if (!clean || EXPLICIT_LOG_COMMAND.test(clean)) return false;
  if (PAST_REPORT_LEAD.test(clean)) return false;
  // Judge the clause that names the food: a real report with a trailing
  // remark ("2 eggs, trying to eat more protein", "for lunch I had a salad, I
  // love it") is still a report.
  const first = clean.split(/[,.;(]|\s+(?:and|but|so)\s+(?=(?:i|we)\b)/i)[0]?.trim() ?? clean;
  if (/^(?:i|we)\s+(?:only\s+)?eat\b/i.test(first)) return true;
  return NEGATED_EATING.test(first) || HYPOTHETICAL_EATING.test(first);
}

/** Mike asked what the person ate or drank. */
const ASKED_ABOUT_FOOD =
  /\b(?:what|which|anything)\b[^?]*\b(?:eat|ate|eaten|eating|have|had|drink|drank|breakfast|lunch|dinner|snack|meal)\b/i;

/** A reply with no food in it: "Mornings.", "Yes", "after lunch mostly". */
function isShortAnswerToCoaching(rest: string, known: Set<string>, previous: PrecedingMikeTurn | null | undefined): boolean {
  if (!previous || previous.isClarification || !/\?\s*["”’]?\s*$/.test(previous.text.trim())) return false;
  if (rest.split(/\s+/).filter(Boolean).length > 8 || LOG_LEAD.test(rest)) return false;
  const tokens = foodTokenCount(rest, known);
  if (tokens >= 2 || (tokens >= 1 && (STRICT_QUANTITY.test(rest) || QUANTITY.test(rest)))) return false;
  // "What did you have for lunch?" asks for food: "coffee" is the answer.
  if (tokens >= 1 && ASKED_ABOUT_FOOD.test(previous.text)) return false;
  return true;
}

/** Decide whether a typed note line is a food log, a question, or unclear. */
export function classifyNoteLine(
  line: string,
  options: ClassifyNoteLineOptions = {},
): NoteLineClassification {
  // Pasted essays and code are never a food log (and the heuristics are quadratic on huge text).
  if (line.length > 4000) return { kind: "question" };
  const result = classifyNoteLineCore(line, options);
  // In a general conversation a terse follow-up ("ok and 5 more", "hmm nice")
  // is a chat line, not a "did you eat that?" dead end. The comparison reads
  // the same translated text classifyNoteLineCore produced a moment ago.
  if ((options.conversation || options.generalThread) && result.kind === "unclear" &&
      (result.followUp === t("What would you like to log or ask?") || result.followUp === t("Did you eat that, or are you asking a question?"))) {
    return { kind: "question" };
  }
  // Inside a general conversation only an explicit log command or a plain meal
  // report writes to the diary: "ok and 5 more", "no I meant the other one" and
  // "that's wrong, it should be 392" are chat, never "which food did you mean?".
  if (options.generalThread && result.kind !== "question" && !EXPLICIT_DIARY_LOG.test(line.trim()) &&
      !PAST_REPORT_LEAD.test(line.trim()) && !MEAL_REPORT_ANYWHERE.test(line)) {
    return { kind: "question" };
  }
  return result;
}

/** In a general thread only a clear diary command counts: "add a PS about eggs" is writing. */
const EXPLICIT_DIARY_LOG =
  /^(?:(?:please|pls)\s+)?(?:(?:can|could)\s+you\s+)?(?:log|record|track)\b|^(?:please\s+)?add\b[^.?!]*\b(?:to\s+(?:my\s+)?(?:diary|log|food\s+log|breakfast|lunch|dinner|snacks?)|for\s+(?:breakfast|lunch|dinner|a\s+snack))\b/i;
/** "add 5 and 7" is arithmetic. */
const ARITHMETIC_ADD_LINE = /^add\s+[\d.,]+\s*(?:and|to|plus|\+)\s*[\d.,]+/i;
/** A meal mention with a social or advice question after it: "ate lunch with my boss, what do I say". */
const MEAL_THEN_ADVICE = /,\s*(?:what|how)\s+(?:do|should|can|would)\s+i\s+(?:say|tell|respond|reply|ask|handle|deal|answer|bring\s+up)\b/i;
/** "log in", "track my package", "add comments to this function", "add milk to my shopping list": not the food diary. */
const NON_FOOD_LOG_VERB =
  /^(?:(?:please|pls)\s+)?(?:log\s+(?:in|into|on|out|off)\b|log\s+(?:my\s+)?(?:workouts?|weight|sleep|mood|runs?|steps|symptoms?|expenses?)\b|track\s+(?:my\s+)?(?:package|parcel|order|delivery|shipment|flight|expenses?|budget|spending|time|habits?|workouts?|steps|run|sleep)\b|record\s+(?:a\s+|an\s+|my\s+)?(?:voice|video|audio|call|meeting|podcast|song|memo|screen|lecture)\b|add\s+(?:a\s+|an\s+|some\s+)?(?:ps|p\.s\.|comments?|notes?|tasks?|events?|reminders?|contacts?|items?|lines?|paragraphs?|sections?|functions?|buttons?|tests?)\b|add\s+[^.?!]{1,40}\s+to\s+(?:my\s+|the\s+)?(?:shopping|grocery|to-?do|todo|packing|wish|gift|reading)\s*list\b)/i;
/** Money amounts are not a meal: "I have 5 dollars left, what can I buy". */
const NON_FOOD_MONEY = /\b\d[\d,.]*\s*(?:dollars?|bucks|euros?|usd)\b|[$€£]\s*\d/i;
/** "cook me something with eggs": a request, not a meal report. */
const COOK_ME = /^(?:(?:can|could)\s+you\s+)?(?:(?:cook|make|bake|fix|whip\s+up)\s+(?:me|us)\b|(?:cook|make|bake)\s+something\b)/i;
const NON_LOG_TALK = /\bi\s+ate\s+(?:way\s+)?too\s+(?:much|many)\b|\bi\s+(?:feel|felt)\s+(?:so\s+)?(?:guilty|bad|ashamed|sick|stuffed|full)\b/i;
/** "I had a dream about eggs", "I had 2 meetings and a headache": had/have + something that is not food. */
const NON_FOOD_HAD =
  /^(?:(?:i|we)\s+)?(?:just\s+)?(?:had|have|got)\s+(?:a|an|the|my|some|\d+|two|three|four|five|six)?\s*(?:(?:terrible|horrible|awful|rough|long|bad|great|good|nice|busy|stressful|weird|crazy)\s+)?(?:dreams?|ideas?|meetings?|calls?|headaches?(?!\s+(?:pill|tablet|medicine|medication|tea|remedy|powder))|cold(?!\s+(?:brew|coffee|pizza|cuts?|pasta|soup|cereal|drink|beer|one|tea))|migraines?|fever|cough|day|week|night|morning|problems?|questions?|feelings?|thoughts?|talks?|chats?|naps?|showers?|arguments?|fights?|accidents?|appointments?|interviews?|exams?|tests?|class(?:es)?|lessons?|shifts?|flights?|surgery|workouts?|runs?|rides?|walks?|swims?|sessions?|moments?|time|trouble|issues?|conversations?|breakdowns?|panic|flu|babys?|baby|puppy|kitten|haircut|flat\s+tire|tire|puncture|visitors?|guests?|vacation|holiday|weekend|birthday|wedding|break|rest|lie-?in|operation|injury|stitches|surgery|sunburn|rash)\b(?=\s*$|\s*[,.;:!?)]|\s+(?:at|with|in|on|today|yesterday|tonight|last|this|and|but|so|then|again|before|after|since|for|from|about|because|too|now|earlier|recently|when|while|during|that|which|where|of|all|every|throughout|until|till|to|by|as|if|was|is|it)\b)|^(?:(?:i|we)\s+)?(?:had|got)\s+my\s+(?:car|bike|phone|laptop|hair|teeth|eyes|nails|bag|house|dog|cat)\b/i;
/** "I have 3 eggs worth of complaints". */
const WORTH_OF = /\b\w+\s+worth\s+of\b/i;
/** "swap butter for oil in cookies": a question about food, never a log. */
const SWAP_LINE = /^(?:can\s+i\s+|how\s+do\s+i\s+)?(?:swap|substitute|replace)\b/i;
/** "I have 5 apples and 3 oranges, how many fruits": arithmetic about food, not a log. */
const COUNT_TOTAL_QUESTION = /\d[^?]*\bhow\s+(?:many|long)\b[^?]*\b(?:fruits?|items?|things?|pieces?|in\s+total|altogether|in\s+all|total|weeks?|days?|months?|hours?|years?|times|people)\b/i;
/** "1. eggs\n2. toast\nwhich is healthier": a list followed by a question. */
function LIST_THEN_QUESTION(text: string): boolean {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const last = lines[lines.length - 1] ?? "";
  const listed = lines.slice(0, -1).filter((line) => /^(?:\d+[.)]|[-*•])\s/.test(line)).length;
  return listed >= 2 && /^(?:which|what|how|why|is|are|should|can|compare)\b/i.test(last);
}
/** A leading log command always wins over the talk patterns above. */
const NON_LOG_HAD_EXEMPT = /^(?:(?:please|pls)\s+)?(?:log|record|add|track)\b/i;
const TIME_OR_WORK_LEFT =
  /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a\s+few|several)\s+(?:days?|weeks?|hours?|minutes?|months?|years?|meetings?|deadlines?|tasks?|exams?)\s+(?:left|to\s+go|remaining|to\s+(?:finish|submit|prepare|study))\b/i;
/** "I had a $5 budget, how should I split it": money with a budget word is not a meal. */
const NON_FOOD_BUDGET =
  /(?:[$€£]\s*\d[\d,.]*|\b\d[\d,.]*\s*(?:dollars?|bucks|euros?|usd))\s+(?:budget|allowance|limit|bill|tab|fine|fee|gift\s+card|voucher)\b|\b(?:budget|allowance|limit)\s+of\s+(?:[$€£]\s*\d|\d[\d,.]*\s*(?:dollars?|bucks|euros?|usd))/i;
/** A meal reported with no food in it: "I had a holiday dinner", "had a big
 *  lunch with my team". Returns the meal word, or null when a food is named. */
const OCCASION_MEAL_LINE =
  /^(?:(?:i|we)\s+(?:just\s+|also\s+)?|just\s+)?(?:had|ate)\s+(?:(?:a|an|the|my|our|some)\s+)?((?:[a-z'’]+[\s-]+){0,4}?)(breakfast|brunch|lunch|dinner|supper|snacks?|meal)((?:\s+(?:today|tonight|yesterday|earlier|last\s+night|with\s+(?:my|our|the)\s+[a-z'’ -]{2,30}|at\s+(?:work|home|school|church|the\s+office|a\s+(?:restaurant|party|wedding|friend'?s(?:\s+place)?))))*)\s*[.!]*$/i;
function occasionMealWord(line: string): string | null {
  const match = OCCASION_MEAL_LINE.exec(line.trim());
  if (!match) return null;
  // "with my family" is company; "with rice" would be food.
  const company = /\bwith\s+(?:my|our|the)\s+([a-z'’ -]+)/i.exec(match[3] ?? "")?.[1];
  if (company && company.toLowerCase().split(/[\s-]+/).some((word) => word && !MEAL_COMPANY_WORDS.has(word))) return null;
  const modifiers = (match[1] ?? "").toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (!modifiers.every((word) => MEAL_OCCASION_WORDS.has(word.replace(/['’]s$/, "")))) return null;
  return match[2].toLowerCase().replace(/s$/, "");
}

function classifyNoteLineCore(
  line: string,
  options: ClassifyNoteLineOptions = {},
): NoteLineClassification {
  const clean = line.trim();
  const generic: NoteLineClassification = {
    kind: "unclear",
    followUp: t("What would you like to log or ask?"),
  };
  if (!clean) return generic;
  if (isRedFlagPrompt(clean)) return { kind: "question" };

  // A bare meal word ("breakfast", "log my lunch") must be checked before the
  // recipe router, which reads it as a request for meal ideas.
  const bareMeal = BARE_MEAL.exec(clean);
  if (bareMeal) {
    return { kind: "unclear", followUp: t("What did you have for {meal}?", { meal: mealLabel(bareMeal[1]) }) };
  }
  // "I had a holiday dinner", "we had a rest day brunch": a meal with no food
  // named. Ask what it was instead of searching for "holiday" (fruitcake).
  const occasionMeal = occasionMealWord(clean);
  if (occasionMeal) {
    const followUp = occasionMeal === "meal" ? t("What did you eat?")
      : occasionMeal === "snack" ? t("What did you have for a snack?")
        : t("What did you have for {meal}?", { meal: mealLabel(occasionMeal) });
    return { kind: "unclear", followUp };
  }
  if (VAGUE_LINE.test(clean)) return generic;
  if (/^(?:not\s+a\s+clue|no\s+clue)[.!?]*$/i.test(clean)) return { kind: "question" };

  const foodPath = EXPLICIT_LOG_COMMAND.test(clean) || PAST_REPORT_LEAD.test(clean) || MEAL_REPORT_ANYWHERE.test(clean);
  if (PAST_REPORT_LEAD.test(clean) || EXPLICIT_DIARY_LOG.test(clean)) {
    const task = /[,;]\s*(.+)$/s.exec(clean);
    if (task && leadsWithTaskVerb(task[1]) && isGeneralTask(task[1])) {
      const report = clean.slice(0, task.index).trim();
      const first = classifyNoteLine(report, options);
      if (first.kind === "food") return { ...first, foodText: first.foodText ?? report, question: task[1] };
    }
  }
  // Feelings about eating are coaching talk even when phrased as a past meal:
  // "I ate too much, I feel guilty".
  if (NON_LOG_TALK.test(clean) || COOK_ME.test(clean) || MEAL_THEN_ADVICE.test(clean) || ARITHMETIC_ADD_LINE.test(clean)) return { kind: "question" };
  if (!NON_LOG_HAD_EXEMPT.test(clean)) {
    if (NON_FOOD_HAD.test(clean) || NON_FOOD_BUDGET.test(clean) || WORTH_OF.test(clean) || SWAP_LINE.test(clean) || LIST_THEN_QUESTION(clean) ||
        (!foodPath && COUNT_TOTAL_QUESTION.test(clean))) {
      return { kind: "question" };
    }
  }
  // Digits and symbols alone ("5", "3.5") are not a food, unless Mike just asked "how many?".
  if (!/[a-z]/i.test(clean) && /\d/.test(clean) && !options.previousMike?.isClarification) return { kind: "question" };
  // A clear general task ("write a short email", "If 12 people left a room of
  // 40, how many stayed?", "17*23") is a conversation line. This runs BEFORE the
  // trailing-question split, which would read the word problem as food. A line
  // with an explicit log command or a meal report is never handled here.
  if (NON_FOOD_LOG_VERB.test(clean) || (!PAST_REPORT_LEAD.test(clean) && NON_FOOD_MONEY.test(clean))) {
    return { kind: "question" };
  }
  if (isGeneralTask(clean) && (leadsWithTaskVerb(clean) || (!EXPLICIT_LOG_COMMAND.test(clean) && !PAST_REPORT_LEAD.test(clean) &&
      !MEAL_REPORT_ANYWHERE.test(clean)))) {
    return { kind: "question" };
  }
  // "I have 3 days left to finish this": a count of time or work, not a food.
  if (TIME_OR_WORK_LEFT.test(clean) && !EXPLICIT_LOG_COMMAND.test(clean) && !PAST_REPORT_LEAD.test(clean) &&
      !MEAL_REPORT_ANYWHERE.test(clean)) {
    return { kind: "question" };
  }

  // "2 protein bars, then a question: how much protein is that?" — log the
  // foods and answer the question on the next line.
  const mixed = splitTrailingQuestion(clean);
  if (mixed.question) {
    const foodPart = classifyNoteLine(mixed.food, options);
    return foodPart.kind === "food"
      ? { kind: "food", foodText: mixed.food, question: mixed.question }
      : foodPart;
  }

  // When a restriction accompanies a meal report, resolve only the food
  // actually eaten. The complete user message stays in conversation history.
  if (isStatedRestriction(clean)) {
    const clauses = clean.split(/\s*[,;]\s*|\s+(?:but|and)\s+(?=(?:i|we)\b)/i);
    if (clauses.length === 2) {
      const report = clauses.find((clause) => PAST_REPORT_LEAD.test(clause));
      if (report && clauses.some((clause) => clause !== report && isStatedRestriction(clause))) {
        return { kind: "food", foodText: report };
      }
    }
  }
  if (/^(?:please\s+log|can\s+you\s+log)\b/i.test(clean)) return { kind: "food" };
  // "I didn't eat two eggs", "I could pack two eggs", "trying to eat more
  // eggs": talk about food is a conversation, never a diary write.
  if (isEatingTalk(clean)) return { kind: "question" };
  // "I'm allergic to eggs", "I avoid dairy": a statement about the person,
  // not a food to log. Mike carries it into later suggestions.
  if (!EXPLICIT_LOG_COMMAND.test(clean) && !PAST_REPORT_LEAD.test(clean) && !MEAL_REPORT_ANYWHERE.test(clean) &&
      isStatedRestriction(clean)) {
    return { kind: "question" };
  }

  if (clean.endsWith("?") || isFoodScaleQuestion(clean) || QUESTION_START.test(clean)) {
    return { kind: "question" };
  }

  // A greeting or thanks is a chat line unless food follows it ("hey, 2 eggs").
  const greeting = GREETING_LEAD.exec(clean);
  const rest = greeting ? clean.slice(greeting[0].length).trim() : clean;
  const known = knownFoodTokens(options);
  // A short answer to Mike's own coaching question ("Mornings.", "Yes").
  if (isShortAnswerToCoaching(rest, known, options.previousMike)) return { kind: "question" };
  if (greeting && !QUANTITY.test(rest) && foodTokenCount(rest, known) === 0) {
    return { kind: "question" };
  }

  // Vague, conversational, silly or off-topic lines ("I don't know what I'm
  // doing", "help me", "write a python script", "my dog ate my shoe") are for
  // Mike to answer — never a "did you eat that?" dead end. A line that names
  // a food or opens with a log verb still goes the food route below.
  if (NON_FOOD_CHAT.test(rest) && !LOG_LEAD.test(rest) && foodTokenCount(rest, known) === 0) {
    return { kind: "question" };
  }

  const coreFoodWords = rest.toLowerCase().match(CORE_FOOD_WORDS)?.length ?? 0;
  if (CONVERSATIONAL.test(rest) && !STRICT_QUANTITY.test(rest) && !LOG_LEAD.test(rest) && coreFoodWords === 0) {
    return { kind: "question" };
  }

  // `voiceFoodLog` owns "does this read as a food log". Only when it does not
  // may the (deliberately loose) recipe router claim the line.
  if (!isLikelyFoodLogUtterance(rest) && isMikeRecipeRequest(rest)) return { kind: "question" };

  const parsed = parseFoodLogLocally(rest);
  const quantity = QUANTITY.test(normalizeFractions(rest));
  const compound = COMPOUND.test(rest);
  const lead = LOG_LEAD.test(rest.replace(/^(?:today|tonight|this\s+(?:morning|afternoon|evening))[,\s]+/i, ""));
  const tokens = foodTokenCount(rest, known);

  // Explicit quantity, a lead-in, a compound line or two recognisable foods
  // are all enough to log without another question.
  if (
    parsed.items.length > 0 &&
    (quantity || lead || compound || parsed.items.length > 1 || (tokens >= 2 && isLikelyFoodLogUtterance(rest)))
  ) {
    return { kind: "food" };
  }
  if (parsed.items.length > 0 && tokens >= 2) return { kind: "food" };

  // A lone known food word is still ambiguous: ask for the portion instead of
  // quietly inventing one. Anything else ("idk", "hmm") gets the generic ask.
  if (parsed.items.length === 1 && tokens === 1 && !quantity && !lead && !compound) {
    const query = parsed.items[0].query.trim();
    if (query) return { kind: "unclear", followUp: genericDishFollowUp(query) ?? howManyQuestion(query) };
  }
  // Several words, no food, no log verb: a remark or a random question for
  // Mike. Lone gibberish tokens ("xyzzy") stay unclear.
  if (tokens === 0 && !lead && rest.split(/\s+/).filter(Boolean).length >= 2) {
    return { kind: "question" };
  }
  return { kind: "unclear", followUp: t("Did you eat that, or are you asking a question?") };
}

/** Resolve a classified food line, keeping unmatched items as a follow-up. */
/** Everyday framing around a meal report that is not food: "to my breakfast"
 *  becomes the meal it names, and where, after what or for how much is dropped,
 *  so "add a banana to my breakfast" resolves like "add a banana for breakfast". */
export function tidyFoodReport(line: string): string {
  return line
    .replace(/\b(?:to|into|in|on)\s+(?:my|the|today'?s)\s+(breakfast|brunch|lunch|dinner|supper|snacks?)\b/gi, "for $1")
    .replace(/\s+(?:to|into|in|on)\s+(?:my|the)\s+(?:food\s+)?(?:diary|log|journal|tracker)\b/gi, "")
    .replace(/\s+(?:at|on)\s+(?:my\s+desk|work|the\s+office|the\s+gym|school|home)\b/gi, "")
    .replace(/\s+(?:after|before)\s+(?:my|the|a)\s+(?:workout|run|gym\s+session|training|practice|game|class|shift|swim|ride)\b/gi, "")
    .replace(/\s+for\s+(?:\$\s?\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:dollars?|bucks|pounds|quid|euros?))\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export async function resolveNoteFoodLine(
  rawLine: string,
  options: ParseAndResolveOptions = {},
): Promise<NoteFoodResolution> {
  const line = tidyFoodReport(rawLine) || rawLine;
  const plan = await parseAndResolveVoiceLog(line, options);
  if (plan.intent !== "log_food") {
    return { kind: "unclear", followUp: plan.reply?.trim() || t("Which food did you mean?") };
  }
  const items = plan.items.filter(
    (item): item is VoiceLogResolvedItem => item.checked && item.food != null,
  );
  if (items.length === 0) {
    const parsed = parseFoodLogLocally(line, options.now ?? new Date(), options.customFoods?.map((food) => food.name));
    const query = parsed.items[0]?.query?.trim();
    const isFoodWord = query
      ? foodTokenCount(query, knownFoodTokens({
          catalogFoods: options.catalogFoods,
          customFoods: options.customFoods,
        })) > 0
      : false;
    // Nothing in the list and nothing that says it was food: talk for Mike.
    if (!isFoodWord && !STRICT_QUANTITY.test(line) && !LOG_LEAD.test(line) && CONVERSATIONAL.test(line)) return { kind: "not_food" };
    return {
      kind: "unclear",
      followUp: parsed.items.map((item) => genericDishFollowUp(item.query)).find(Boolean) ??
        (isFoodWord && query ? howManyQuestion(query) : t("Which food did you mean?")),
    };
  }
  // A match must share a real word with what was typed. A loose search can
  // turn "tho" into "Thompson seedless grapes"; that is never logged.
  const lineHasFoodSignal = STRICT_QUANTITY.test(line) || (line.toLowerCase().match(CORE_FOOD_WORDS)?.length ?? 0) > 0;
  const grounded = lineHasFoodSignal ? items : items.filter((item) => sharesFoodWord(item.query || line, item.food!.name) || hasListedName(item.query));
  if (grounded.length === 0) return { kind: "not_food" };
  const unmatched = plan.items.filter((item) => !item.checked || !item.food || !grounded.includes(item as VoiceLogResolvedItem));
  return { kind: "logged", mealSlot: plan.mealSlot, items: grounded, ...(unmatched.length ? { unmatched } : {}) };
}
