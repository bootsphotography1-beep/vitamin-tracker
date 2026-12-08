/**
 * Per-day Mike notes: the line-based note document behind the notes page.
 *
 * The document is deliberately tiny and local-only (like the diary): an
 * ordered list of user lines, Mike replies and references to food that was
 * logged from a line. Nothing here talks to the network; the line router only
 * classifies text and delegates the real food work to `voiceFoodLog`.
 */
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { addDays, formatLong, getDayCutoffHour, isValidKey, localDateKey, todayKey } from "./dates";
import { isFoodScaleQuestion, isMikeRecipeRequest, isRedFlagPrompt } from "./mikeChat";
import { loadSessions } from "./mikeChatHistory";
import type { MealSlot } from "./nutrition";
import type { CustomFood } from "./storage";
import {
  isLikelyFoodLogUtterance,
  splitTrailingQuestion,
  parseAndResolveVoiceLog,
  parseFoodLogLocally,
  type ParseAndResolveOptions,
  type VoiceLogResolvedItem,
} from "./voiceFoodLog";

export const MIKE_NOTES_STORAGE_KEY = "mike:notes:v1";

export interface NoteLoggedItem {
  entryId: string;
  foodId: string;
  name: string;
  portion: string;
  kcal: number | null;
}

export interface NoteLogRef {
  meal: MealSlot;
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
}

export type NoteFoodResolution =
  | { kind: "logged"; mealSlot: MealSlot; items: VoiceLogResolvedItem[]; unmatched?: VoiceLogResolvedItem[] }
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

function isMealSlot(value: unknown): value is MealSlot {
  return value === "breakfast" || value === "lunch" || value === "dinner" || value === "snacks";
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
  if (!isRecord(value) || !isMealSlot(value.meal)) return null;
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
  return {
    date: typeof value.date === "string" && isValidKey(value.date) ? value.date : key,
    entries: value.entries.map(readEntry).filter((entry): entry is NoteEntry => entry !== null),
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

function withDay(store: MikeNotesStore, dateKey: string, entries: NoteEntry[]): NoteDayDocument {
  const day: NoteDayDocument = { date: dateKey, entries, updatedAt: Date.now() };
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
  return formatLong(dateKey).replace(/, \d{4}$/, "");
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
  withDay(store, dateKey, [...getDayNote(store, dateKey).entries, entry]);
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
  return word.replace(/(?:ies)$/, "y").replace(/(?:es|s)$/, "");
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
  if (lower === "brunch") return "breakfast";
  if (lower === "supper") return "dinner";
  if (lower === "snack") return "snacks";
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
  if (words.length === 0) return "How many?";
  const last = words[words.length - 1];
  const lower = last.toLowerCase();
  if (MASS_FOODS.has(lower) || /us$/.test(lower)) return `How much ${words.join(" ")}?`;
  return `How many ${[...words.slice(0, -1), pluralizeFoodNoun(last)].join(" ")}?`;
}

/** Decide whether a typed note line is a food log, a question, or unclear. */
export function classifyNoteLine(
  line: string,
  options: ClassifyNoteLineOptions = {},
): NoteLineClassification {
  const clean = line.trim();
  const generic: NoteLineClassification = {
    kind: "unclear",
    followUp: "What would you like to log or ask?",
  };
  if (!clean) return generic;

  // A bare meal word ("breakfast", "log my lunch") must be checked before the
  // recipe router, which reads it as a request for meal ideas.
  const bareMeal = BARE_MEAL.exec(clean);
  if (bareMeal) {
    return { kind: "unclear", followUp: `What did you have for ${mealLabel(bareMeal[1])}?` };
  }
  if (VAGUE_LINE.test(clean)) return generic;

  // "2 protein bars, then a question: how much protein is that?" — log the
  // foods and answer the question on the next line.
  const mixed = splitTrailingQuestion(clean);
  if (mixed.question) {
    const foodPart = classifyNoteLine(mixed.food, options);
    return foodPart.kind === "food"
      ? { kind: "food", foodText: mixed.food, question: mixed.question }
      : foodPart;
  }

  if (/^(?:please\s+log|can\s+you\s+log)\b/i.test(clean)) return { kind: "food" };

  if (clean.endsWith("?") || isFoodScaleQuestion(clean) || QUESTION_START.test(clean)) {
    return { kind: "question" };
  }

  // A greeting or thanks is a chat line unless food follows it ("hey, 2 eggs").
  const greeting = GREETING_LEAD.exec(clean);
  const rest = greeting ? clean.slice(greeting[0].length).trim() : clean;
  const known = knownFoodTokens(options);
  if (greeting && !QUANTITY.test(rest) && foodTokenCount(rest, known) === 0) {
    return { kind: "question" };
  }

  // Vague, conversational, silly or off-topic lines ("I don't know what I'm
  // doing", "help me", "write a python script", "my dog ate my shoe") are for
  // Mike to answer — never a "did you eat that?" dead end. A line that names
  // a food or opens with a log verb still goes the food route below.
  if (isRedFlagPrompt(rest)) return { kind: "question" };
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
  const quantity = QUANTITY.test(rest);
  const compound = COMPOUND.test(rest);
  const lead = LOG_LEAD.test(rest);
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
    if (query) return { kind: "unclear", followUp: howManyQuestion(query) };
  }
  // Several words, no food, no log verb: a remark or a random question for
  // Mike. Lone gibberish tokens ("xyzzy") stay unclear.
  if (tokens === 0 && !lead && rest.split(/\s+/).filter(Boolean).length >= 2) {
    return { kind: "question" };
  }
  return { kind: "unclear", followUp: "Did you eat that, or are you asking a question?" };
}

/** Resolve a classified food line, keeping unmatched items as a follow-up. */
export async function resolveNoteFoodLine(
  line: string,
  options: ParseAndResolveOptions = {},
): Promise<NoteFoodResolution> {
  const plan = await parseAndResolveVoiceLog(line, options);
  if (plan.intent !== "log_food") {
    return { kind: "unclear", followUp: plan.reply?.trim() || "Which food did you mean?" };
  }
  const items = plan.items.filter(
    (item): item is VoiceLogResolvedItem => item.checked && item.food != null,
  );
  if (items.length === 0) {
    const parsed = parseFoodLogLocally(line, options.now ?? new Date());
    const query = parsed.items[0]?.query?.trim();
    const isFoodWord = query
      ? foodTokenCount(query, knownFoodTokens({
          catalogFoods: options.catalogFoods,
          customFoods: options.customFoods,
        })) > 0
      : false;
    return {
      kind: "unclear",
      followUp: isFoodWord && query ? howManyQuestion(query) : "Which food did you mean?",
    };
  }
  // A match must share a real word with what was typed. A loose search can
  // turn "tho" into "Thompson seedless grapes"; that is never logged.
  const lineHasFoodSignal = STRICT_QUANTITY.test(line) || (line.toLowerCase().match(CORE_FOOD_WORDS)?.length ?? 0) > 0;
  const grounded = lineHasFoodSignal ? items : items.filter((item) => sharesFoodWord(item.query || line, item.food!.name));
  if (grounded.length === 0) return { kind: "not_food" };
  const unmatched = plan.items.filter((item) => !item.checked || !item.food || !grounded.includes(item as VoiceLogResolvedItem));
  return { kind: "logged", mealSlot: plan.mealSlot, items: grounded, ...(unmatched.length ? { unmatched } : {}) };
}
