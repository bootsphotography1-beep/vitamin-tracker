import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import type { NutrientId } from "../data/nutrients";
import { hashString } from "./hash";
import { addDaysToKey, isValidTimeZone, localDateInZone, localTimeInZone, resolveLocalTime } from "./localTime";
import {
  ALL_NUDGE_NUTRIENTS,
  type LowNutrientItem,
  type SevenDayLowNutrientsResult,
} from "./lowNutrients";

/**
 * Nutrient nudges: the pure planner (docs/notifications/nutrient-push-proposal.md).
 *
 * `planNutrientNudge` returns zero or one local notification request. It never
 * reads the clock, the device zone or storage: everything comes in through its
 * arguments, so it is deterministic and fully unit-tested.
 *
 * Privacy: nothing in this file, and nothing that reads it, goes to analytics,
 * Superwall, the AI services or the account. The native payload carries only
 * the copy, the fire time and an opaque note id; the note id maps to the named
 * nutrients in on-device storage only.
 */

/* ------------------------------------------------------------------ */
/* settings                                                            */
/* ------------------------------------------------------------------ */

export type NudgeFrequency = "few-weekly" | "daily" | "weekly";

export interface NutrientNudgeSettings {
  /** Master switch "Nutrient nudges". Off until the person turns it on. */
  enabled: boolean;
  frequency: NudgeFrequency;
  /** Local wall-clock send time, "HH:mm", 07:00 to 21:00 in 15-minute steps. */
  sendTime: string;
  /** Nutrients the person picked. All 15 are selected by default. */
  nutrients: NutrientId[];
  /** Lock Screen shows the nutrient name (default on, Fin's decision 1). Off = private copy. */
  showNutrientNames: boolean;
}

export const DEFAULT_SEND_TIME = "17:30";
export const SEND_TIME_EARLIEST = "07:00";
export const SEND_TIME_LATEST = "21:00";
export const SEND_TIME_STEP_MINUTES = 15;
export const DEFAULT_QUIET_FROM = "21:30";
export const DEFAULT_QUIET_UNTIL = "07:00";

export function defaultNudgeSettings(): NutrientNudgeSettings {
  return {
    enabled: false,
    frequency: "few-weekly",
    sendTime: DEFAULT_SEND_TIME,
    nutrients: [...ALL_NUDGE_NUTRIENTS],
    showNutrientNames: true,
  };
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function isValidSendTime(value: unknown): value is string {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(value)) return false;
  const minutes = minutesOf(value);
  return minutes >= minutesOf(SEND_TIME_EARLIEST)
    && minutes <= minutesOf(SEND_TIME_LATEST)
    && minutes % SEND_TIME_STEP_MINUTES === 0;
}

/** Every choosable send time, "07:00" .. "21:00". */
export function sendTimeOptions(): string[] {
  const out: string[] = [];
  for (let m = minutesOf(SEND_TIME_EARLIEST); m <= minutesOf(SEND_TIME_LATEST); m += SEND_TIME_STEP_MINUTES) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  return out;
}

export interface QuietHours {
  quietFrom: string;
  quietUntil: string;
}

/** Is a local wall-clock time inside quiet hours? The window may cross midnight. */
export function isClockInQuietHours(hhmm: string, quiet: QuietHours): boolean {
  const { quietFrom: from, quietUntil: to } = quiet;
  if (!from || !to || from === to) return false;
  if (from < to) return hhmm >= from && hhmm < to;
  return hhmm >= from || hhmm < to;
}

/* ------------------------------------------------------------------ */
/* history (on-device only)                                            */
/* ------------------------------------------------------------------ */

export type NudgeKind = "single" | "summary" | "weekly" | "log";

export interface NudgeNote {
  /** Opaque id: in the notification identifier and the deep link, never readable. */
  id: string;
  kind: NudgeKind;
  /** Named nutrients, ranked. Stays on the device; never in the payload. */
  nutrients: NutrientId[];
  /** Average % of target per named nutrient when planned, to judge improvement. */
  pcts: Partial<Record<NutrientId, number>>;
  /** Local date of the fire time. */
  date: string;
  fireAt: number;
  /** Tap, or any app open within 24 hours of delivery. Null = not opened. */
  openedAt: number | null;
}

export interface NutrientNudgeHistory {
  /** Nudges whose fire time has passed (delivered or shown in-app). Newest last. */
  sent: NudgeNote[];
  /** The single pending nudge, if any. */
  planned: NudgeNote | null;
  /** Local date the person last opened Gaps, Charts or a nutrient detail. */
  lastInsightViewDate: string | null;
  /** Set when 3 unopened nudges in a row dropped the cadence to weekly. */
  backedOffAt: number | null;
  /** Unopened nudges before this instant never count toward a back-off. */
  backoffResetAt: number | null;
  /** When the pre-permission explainer was shown automatically. */
  explainerShownAt: number[];
  /** Per-install random salt for opaque note ids. */
  salt: string;
}

export function defaultNudgeHistory(salt: string): NutrientNudgeHistory {
  return {
    sent: [],
    planned: null,
    lastInsightViewDate: null,
    backedOffAt: null,
    backoffResetAt: null,
    explainerShownAt: [],
    salt,
  };
}

/** Sent notes older than this are pruned. Covers every rule's look-back (21 days). */
export const HISTORY_KEEP_DAYS = 60;
const DAY_MS = 86_400_000;
const OPEN_WINDOW_MS = DAY_MS;
export const BACKOFF_UNOPENED_IN_A_ROW = 3;

/** Move a planned note whose time has passed into `sent`, prune old notes and
 *  apply the back-off rule. Pure: returns the same object when nothing changed. */
export function reconcileNudgeHistory(history: NutrientNudgeHistory, nowMs: number): NutrientNudgeHistory {
  let next = history;
  if (history.planned && history.planned.fireAt <= nowMs) {
    next = { ...history, sent: [...history.sent, history.planned], planned: null };
  }
  const cutoff = nowMs - HISTORY_KEEP_DAYS * DAY_MS;
  if (next.sent.some((n) => n.fireAt < cutoff)) {
    next = { ...next, sent: next.sent.filter((n) => n.fireAt >= cutoff) };
  }
  if (next.backedOffAt == null && shouldBackOff(next, nowMs)) {
    next = { ...next, backedOffAt: nowMs };
  }
  return next;
}

function shouldBackOff(history: NutrientNudgeHistory, nowMs: number): boolean {
  const counted = history.sent.filter((n) => history.backoffResetAt == null || n.fireAt >= history.backoffResetAt);
  if (counted.length < BACKOFF_UNOPENED_IN_A_ROW) return false;
  const lastThree = counted.slice(-BACKOFF_UNOPENED_IN_A_ROW);
  return lastThree.every((n) => n.openedAt == null && nowMs - n.fireAt >= OPEN_WINDOW_MS);
}

/** An app open (or a tap) within 24 hours of a delivered nudge marks it opened. */
export function recordNudgeAppOpen(history: NutrientNudgeHistory, nowMs: number, noteId?: string | null): NutrientNudgeHistory {
  const reconciled = reconcileNudgeHistory(history, nowMs);
  let changed = false;
  const sent = reconciled.sent.map((note) => {
    if (note.openedAt != null) return note;
    const tapped = noteId != null && note.id === noteId;
    const withinWindow = note.fireAt <= nowMs && nowMs - note.fireAt < OPEN_WINDOW_MS;
    if (!tapped && !withinWindow) return note;
    changed = true;
    return { ...note, openedAt: nowMs };
  });
  return changed ? { ...reconciled, sent } : reconciled;
}

/** Opening Gaps, Charts or a nutrient detail skips today's nudge. */
export function recordInsightView(history: NutrientNudgeHistory, localDate: string): NutrientNudgeHistory {
  return history.lastInsightViewDate === localDate ? history : { ...history, lastInsightViewDate: localDate };
}

/** Picking a cadence again clears the back-off; older unopened nudges stop counting. */
export function clearNudgeBackoff(history: NutrientNudgeHistory, nowMs: number): NutrientNudgeHistory {
  return { ...history, backedOffAt: null, backoffResetAt: nowMs };
}

/** The note a `mike://gaps?note=<id>` link points at, if it is still on the device. */
export function findNudgeNote(history: NutrientNudgeHistory, noteId: string | null | undefined): NudgeNote | null {
  if (!noteId) return null;
  if (history.planned?.id === noteId) return history.planned;
  return history.sent.find((n) => n.id === noteId) ?? null;
}

/* ------------------------------------------------------------------ */
/* copy (proposal §5)                                                  */
/* ------------------------------------------------------------------ */

export const PRIVATE_NUDGE_TITLE = "Mike";
export const PRIVATE_NUDGE_BODY = "You have a gentle nutrient note. Open Mike when you're ready.";
export const LOG_NUDGE_TITLE = "Want a clearer picture?";
export const LOG_NUDGE_BODY = "Log a couple of meals over the next few days and I'll point out anything worth a look.";
export const SUMMARY_TITLE = "A few nutrients to look at";
export const WEEKLY_TITLE = "Your week in nutrients";

/** How a nutrient reads inside a sentence. */
const NAME_IN_SENTENCE: Partial<Record<NutrientId, string>> = {
  protein: "protein",
  fiber: "fiber",
  vitaminD: "vitamin D",
  calcium: "calcium",
  potassium: "potassium",
  magnesium: "magnesium",
  iron: "iron",
  folateDfe: "folate",
  vitaminB12: "B12",
  vitaminC: "vitamin C",
  zinc: "zinc",
  vitaminA: "vitamin A",
  vitaminE: "vitamin E",
  vitaminK: "vitamin K",
  choline: "choline",
};

/** A display label for a nudge nutrient ("Vitamin B12", "Folate"). */
export const NUDGE_LABELS: Partial<Record<NutrientId, string>> = {
  protein: "Protein",
  fiber: "Fiber",
  vitaminD: "Vitamin D",
  calcium: "Calcium",
  potassium: "Potassium",
  magnesium: "Magnesium",
  iron: "Iron",
  folateDfe: "Folate",
  vitaminB12: "Vitamin B12",
  vitaminC: "Vitamin C",
  zinc: "Zinc",
  vitaminA: "Vitamin A",
  vitaminE: "Vitamin E",
  vitaminK: "Vitamin K",
  choline: "Choline",
};

type FoodTag = ExclusionTag | "animal";

interface BodyVariant {
  body: string;
  /** What the food ideas in this body contain. "animal" = not vegan. */
  tags: FoodTag[];
  /** Meat or fish: not vegetarian. */
  meatOrFish?: boolean;
}

interface NutrientCopy {
  title: string;
  /** Ordered from the copy table's omnivore line to the plant-friendly fallback.
   *  The last variant contains none of the exclusion tags and no animal foods. */
  variants: BodyVariant[];
}

/** Proposal §5 copy table (1–10) plus zinc, vitamin A, vitamin E, vitamin K and choline in the same voice.
 *  The first variant of 1–10 is the table's line word for word. */
export const NUTRIENT_COPY: Partial<Record<NutrientId, NutrientCopy>> = {
  magnesium: {
    title: "Magnesium has been on the low side",
    variants: [
      { body: "A handful of nuts or seeds, or some beans with dinner, would add a little.", tags: ["treeNuts", "peanuts"] },
      { body: "Some pumpkin seeds, or beans with dinner, would add a little.", tags: [] },
    ],
  },
  vitaminD: {
    title: "Vitamin D could use a little help",
    variants: [
      { body: "It's been low most days this week. Eggs, salmon or a fortified milk are easy ways to add some.", tags: ["eggs", "fish", "dairy", "animal"], meatOrFish: true },
      { body: "It's been low most days this week. Eggs, mushrooms or a fortified milk are easy ways to add some.", tags: ["eggs", "dairy", "animal"] },
      { body: "It's been low most days this week. UV-grown mushrooms or a fortified plant milk are easy ways to add some.", tags: [] },
    ],
  },
  fiber: {
    title: "A little more fiber this week?",
    variants: [
      { body: "Berries, oats or beans add fiber without needing a big plate.", tags: ["gluten"] },
      { body: "Berries, lentils or beans add fiber without needing a big plate.", tags: [] },
    ],
  },
  protein: {
    title: "Protein has been a bit light",
    variants: [
      { body: "Small meals count. Greek yogurt, eggs or tofu fit a lot of protein into a few bites.", tags: ["dairy", "eggs", "animal"] },
      { body: "Small meals count. Tofu, lentils or edamame fit a lot of protein into a few bites.", tags: [] },
    ],
  },
  calcium: {
    title: "Calcium has been running low",
    variants: [
      { body: "Yogurt, cheese, tofu or leafy greens at your next meal would all help.", tags: ["dairy", "animal"] },
      { body: "Calcium-set tofu, a fortified plant milk or leafy greens at your next meal would all help.", tags: [] },
    ],
  },
  iron: {
    title: "Iron has been on the low side",
    variants: [
      { body: "Beans, lentils, spinach or lean red meat are simple ways to add some this week.", tags: ["meat", "animal"], meatOrFish: true },
      { body: "Beans, lentils, spinach or pumpkin seeds are simple ways to add some this week.", tags: [] },
    ],
  },
  vitaminB12: {
    title: "B12 has been low this week",
    variants: [
      { body: "Eggs, dairy, fish or a fortified cereal are easy places to find it.", tags: ["eggs", "dairy", "fish", "gluten", "animal"], meatOrFish: true },
      { body: "Eggs, dairy or a fortified cereal are easy places to find it.", tags: ["eggs", "dairy", "gluten", "animal"] },
      { body: "A fortified plant milk or nutritional yeast are easy places to find it.", tags: [] },
    ],
  },
  potassium: {
    title: "Potassium could use a top-up",
    variants: [
      { body: "Potatoes, beans, bananas or yogurt are easy adds. Just an idea for your next meal.", tags: ["dairy", "animal"] },
      { body: "Potatoes, beans, bananas or avocado are easy adds. Just an idea for your next meal.", tags: [] },
    ],
  },
  folateDfe: {
    title: "A little more folate?",
    variants: [
      { body: "Leafy greens, beans or avocado are gentle ways to add some this week.", tags: [] },
    ],
  },
  vitaminC: {
    title: "Vitamin C has dipped this week",
    variants: [
      { body: "Citrus, berries, peppers or kiwi add some in just a few bites.", tags: [] },
    ],
  },
  zinc: {
    title: "Zinc has been on the low side",
    variants: [
      { body: "Beans, pumpkin seeds, yogurt or chicken are simple ways to add some.", tags: ["dairy", "meat", "animal"], meatOrFish: true },
      { body: "Beans, pumpkin seeds, lentils or tofu are simple ways to add some.", tags: [] },
    ],
  },
  vitaminA: {
    title: "Vitamin A could use a little help",
    variants: [
      { body: "Sweet potato, carrots or leafy greens add some in just a few bites.", tags: [] },
    ],
  },
  vitaminE: {
    title: "A little more vitamin E?",
    variants: [
      { body: "Sunflower seeds, almonds or avocado are easy ways to add some.", tags: ["treeNuts"] },
      { body: "Sunflower seeds, avocado or olive oil are easy ways to add some.", tags: [] },
    ],
  },
  vitaminK: {
    title: "Vitamin K has been low this week",
    variants: [
      { body: "Leafy greens, broccoli or kiwi are gentle ways to add some this week.", tags: [] },
    ],
  },
  choline: {
    title: "Choline has been on the low side",
    variants: [
      { body: "Eggs, soybeans, chicken or broccoli are easy places to find it.", tags: ["eggs", "meat", "animal"], meatOrFish: true },
      { body: "Soybeans, tofu, quinoa or broccoli are easy places to find it.", tags: [] },
    ],
  },
};

export interface DietInput {
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
}

/** The first body whose food ideas fit the diet; the plant-friendly line when unsure. */
export function nutrientBody(id: NutrientId, diet: DietInput): string {
  const copy = NUTRIENT_COPY[id];
  if (!copy) return "";
  const known = diet.diet === "none" || diet.diet === "vegetarian" || diet.diet === "vegan";
  const fallback = copy.variants[copy.variants.length - 1];
  if (!known) return fallback.body;
  const excluded = new Set<FoodTag>(diet.exclusions);
  if (diet.diet === "vegan") excluded.add("animal");
  const fits = copy.variants.find((variant) => {
    if (diet.diet !== "none" && variant.meatOrFish) return false;
    return !variant.tags.some((tag) => excluded.has(tag));
  });
  return (fits ?? fallback).body;
}

/** "Magnesium", "Magnesium and fiber", "Magnesium, fiber and vitamin D". */
export function joinNutrientNames(ids: readonly NutrientId[]): string {
  const names = ids.map((id) => NAME_IN_SENTENCE[id] ?? id);
  const sentence = names.length <= 1
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export interface NudgeCopy {
  title: string;
  body: string;
}

export function nudgeCopy(kind: NudgeKind, nutrients: readonly NutrientId[], diet: DietInput, showNames: boolean): NudgeCopy {
  if (kind === "log") return { title: LOG_NUDGE_TITLE, body: LOG_NUDGE_BODY };
  if (!showNames) return { title: PRIVATE_NUDGE_TITLE, body: PRIVATE_NUDGE_BODY };
  if (kind === "single") {
    const id = nutrients[0];
    return { title: NUTRIENT_COPY[id]?.title ?? SUMMARY_TITLE, body: nutrientBody(id, diet) };
  }
  const named = joinNutrientNames(nutrients);
  if (kind === "summary") {
    const verb = nutrients.length === 1 ? "has" : "have";
    return { title: SUMMARY_TITLE, body: `${named} ${verb} been on the low side this week. Tap for easy food ideas.` };
  }
  return { title: WEEKLY_TITLE, body: `Most things looked steady. ${named} ran a little low. Tap to see ideas.` };
}

/* ------------------------------------------------------------------ */
/* planner                                                             */
/* ------------------------------------------------------------------ */

export const MAX_SUMMARY_NUTRIENTS = 3;
export const SUMMARY_WHEN_QUALIFYING = 3;
export const SAME_NUTRIENT_WAIT_DAYS = 5;
export const REST_MENTIONS = 3;
export const REST_LOOKBACK_DAYS = 21;
export const REST_DAYS = 14;
export const FEW_WEEKLY_MAX_IN_7_DAYS = 3;
export const LOG_NUDGE_EVERY_DAYS = 7;
export const LOG_NUDGE_RECENT_LOG_DAYS = 14;
export const GLP1_CHECK_IN_GAP_MINUTES = 90;
export const MAX_OTHER_NOTIFICATIONS_PER_DAY = 2;
/** Look far enough ahead to reach the next Sunday plus one. */
export const PLAN_HORIZON_DAYS = 8;
const SUNDAY = 0;

/** Another Mike notification due soon (meal check-in or GLP-1 weekly check-in). */
export interface OtherMikeNotification {
  fireAt: number;
  kind: "meal" | "weekly" | "other";
}

export interface NudgeContext {
  /** IANA zone the send time is read in (the device zone). */
  timeZone: string;
  /** Shared quiet hours (lib/reminderSchedule.ts quietFrom/quietUntil). */
  quietHours: QuietHours;
  diet: DietInput;
  /** GLP-1 meal check-ins are on (they already prompt logging). */
  glp1MealCheckInsOn: boolean;
  /** The GLP-1 weekly check-in is on (it carries the weekly summary). */
  glp1WeeklyCheckInOn: boolean;
  /** Other Mike notifications already due. */
  otherNotifications: readonly OtherMikeNotification[];
  /** Local date of the most recent diary entry, if any. */
  lastLoggedDate: string | null;
}

export interface NutrientNudgeRequest {
  /** Opaque note id. Native id: `mike-nutrient-<id>`; link: `mike://gaps?note=<id>`. */
  id: string;
  fireAt: string;
  title: string;
  body: string;
}

export type NudgeSkipReason =
  | "off"
  | "no-nutrients"
  | "bad-zone"
  | "nothing-low"
  | "not-enough-data"
  | "no-slot";

export interface NudgePlan {
  /** The one request to schedule, or null for none. */
  request: NutrientNudgeRequest | null;
  /** The on-device note behind the request (named nutrients, kind). */
  note: NudgeNote | null;
  reason: NudgeSkipReason | "planned";
}

export const NUDGE_ID_PREFIX = "mike-nutrient-";
export const NUDGE_THREAD_ID = "mike-nutrients";
export const NUDGE_DEEP_LINK = "mike://gaps";

export function nudgeDeepLink(noteId: string): string {
  return `${NUDGE_DEEP_LINK}?note=${noteId}`;
}

function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY_MS);
}

function effectiveFrequency(settings: NutrientNudgeSettings, history: NutrientNudgeHistory): NudgeFrequency {
  return history.backedOffAt != null ? "weekly" : settings.frequency;
}

/** Caps for a nudge on `date`, against nudges already sent. */
function capsAllow(date: string, frequency: NudgeFrequency, sent: readonly NudgeNote[]): boolean {
  const ago = (n: NudgeNote) => daysBetween(n.date, date);
  // At most one nudge a day, in every mode.
  if (sent.some((n) => ago(n) === 0)) return false;
  if (frequency === "few-weekly") {
    if (sent.some((n) => ago(n) === 1)) return false; // never two days in a row
    if (sent.filter((n) => ago(n) >= 0 && ago(n) < 7).length >= FEW_WEEKLY_MAX_IN_7_DAYS) return false;
  }
  // Weekly: Sunday only (checked by the caller), which is one a week.
  return true;
}

/** Is the nutrient resting on `date`? It waits 5 days after any mention, and
 *  rests 14 days after 3 mentions within 21 days that showed no improvement
 *  (the average at the third mention was not above the first). */
export function isNutrientResting(id: NutrientId, date: string, sent: readonly NudgeNote[]): boolean {
  const mentions = sent
    .filter((n) => n.kind !== "log" && n.nutrients.includes(id))
    .sort((a, b) => a.fireAt - b.fireAt);
  if (mentions.length === 0) return false;
  if (daysBetween(mentions[mentions.length - 1].date, date) < SAME_NUTRIENT_WAIT_DAYS) return true;

  for (let i = REST_MENTIONS - 1; i < mentions.length; i++) {
    const first = mentions[i - (REST_MENTIONS - 1)];
    const third = mentions[i];
    if (daysBetween(first.date, third.date) >= REST_LOOKBACK_DAYS) continue;
    if (daysBetween(third.date, date) >= REST_DAYS) continue;
    const before = first.pcts[id];
    const after = third.pcts[id];
    const improved = before != null && after != null && after > before;
    if (!improved) return true;
  }
  return false;
}

function logNudgeAllowed(date: string, todayDate: string, context: NudgeContext, sent: readonly NudgeNote[]): boolean {
  if (context.glp1MealCheckInsOn) return false;
  if (!context.lastLoggedDate || daysBetween(context.lastLoggedDate, todayDate) > LOG_NUDGE_RECENT_LOG_DAYS) return false;
  return !sent.some((n) => n.kind === "log" && daysBetween(n.date, date) < LOG_NUDGE_EVERY_DAYS);
}

function noteId(salt: string, date: string, kind: NudgeKind, nutrients: readonly NutrientId[]): string {
  return `n${hashString(`${salt}|${date}|${kind}|${nutrients.join(",")}`)}`;
}

/** Plan the next nutrient nudge.
 *
 *  @param lows      the shared 7-day evaluation as of today (lib/lowNutrients.ts).
 *                   Today can only cancel: `activeLowNutrients` already drops
 *                   anything today has lifted to 75%.
 *  @param settings  the person's nudge settings.
 *  @param history   reconciled on-device history (see reconcileNudgeHistory).
 *  @param nowMs     the injected clock.
 *  @param context   zone, quiet hours, diet, GLP-1 state and other notifications. */
export function planNutrientNudge(
  lows: SevenDayLowNutrientsResult,
  settings: NutrientNudgeSettings,
  history: NutrientNudgeHistory,
  nowMs: number,
  context: NudgeContext,
): NudgePlan {
  const none = (reason: NudgeSkipReason): NudgePlan => ({ request: null, note: null, reason });
  if (!settings.enabled) return none("off");
  if (!isValidTimeZone(context.timeZone)) return none("bad-zone");
  const picked = new Set(settings.nutrients.filter((id) => ALL_NUDGE_NUTRIENTS.includes(id)));
  if (picked.size === 0) return none("no-nutrients");
  if (!isValidSendTime(settings.sendTime)) return none("no-slot");

  const todayDate = localDateInZone(nowMs, context.timeZone);
  const frequency = effectiveFrequency(settings, history);
  const sent = history.sent;
  const active = lows.activeLowNutrients.filter((item) => picked.has(item.nutrientId));
  const enough = lows.enoughLoggedDays;
  if (enough && active.length === 0) return none("nothing-low");

  for (let offset = 0; offset < PLAN_HORIZON_DAYS; offset++) {
    const date = addDaysToKey(todayDate, offset);
    const resolved = resolveLocalTime(date, settings.sendTime, context.timeZone);
    // A send time that does not exist that day (a daylight-saving gap) skips the day.
    if (!resolved || resolved.epochMs <= nowMs) continue;
    const fireAt = resolved.epochMs;
    // A send time inside quiet hours (for example after a time-zone change) skips the day; it never moves.
    if (isClockInQuietHours(localTimeInZone(fireAt, context.timeZone), context.quietHours)) continue;
    if (frequency === "weekly" && weekdayOfKey(date) !== SUNDAY) continue;
    if (frequency === "weekly" && context.glp1WeeklyCheckInOn) continue;
    if (!capsAllow(date, frequency, sent)) continue;
    // Already looked at Gaps, Charts or a nutrient detail today.
    if (date === todayDate && history.lastInsightViewDate === todayDate) continue;
    // A GLP-1 meal check-in within 90 minutes, or two other Mike notifications that day.
    const sameDay = context.otherNotifications.filter((n) => localDateInZone(n.fireAt, context.timeZone) === date);
    if (sameDay.length >= MAX_OTHER_NOTIFICATIONS_PER_DAY) continue;
    if (context.otherNotifications.some((n) => n.kind === "meal" && Math.abs(n.fireAt - fireAt) < GLP1_CHECK_IN_GAP_MINUTES * 60_000)) continue;

    let kind: NudgeKind;
    let named: LowNutrientItem[] = [];
    if (!enough) {
      if (!logNudgeAllowed(date, todayDate, context, sent)) continue;
      kind = "log";
    } else {
      const eligible = active.filter((item) => !isNutrientResting(item.nutrientId, date, sent));
      if (eligible.length === 0) continue;
      if (frequency === "weekly") {
        kind = "weekly";
        named = eligible.slice(0, MAX_SUMMARY_NUTRIENTS);
      } else if (active.length >= SUMMARY_WHEN_QUALIFYING && eligible.length >= 2) {
        kind = "summary";
        named = eligible.slice(0, MAX_SUMMARY_NUTRIENTS);
      } else {
        kind = "single";
        named = eligible.slice(0, 1);
      }
    }

    const nutrients = named.map((item) => item.nutrientId);
    const pcts: Partial<Record<NutrientId, number>> = {};
    for (const item of named) pcts[item.nutrientId] = Math.round(item.averagePct * 10) / 10;
    const id = noteId(history.salt, date, kind, nutrients);
    const copy = nudgeCopy(kind, nutrients, context.diet, settings.showNutrientNames);
    const note: NudgeNote = { id, kind, nutrients, pcts, date, fireAt, openedAt: null };
    return {
      request: { id, fireAt: new Date(fireAt).toISOString(), title: copy.title, body: copy.body },
      note,
      reason: "planned",
    };
  }
  return none(enough ? "no-slot" : "not-enough-data");
}

/* ------------------------------------------------------------------ */
/* explainer gating (proposal §6.5)                                    */
/* ------------------------------------------------------------------ */

export const EXPLAINER_MAX_AUTO_SHOWS = 2;
export const EXPLAINER_MIN_GAP_DAYS = 14;

/** Offer the explainer on Today or Charts: 4+ logged days, nudges off, shown at most twice, 14+ days apart. */
export function shouldOfferNudgeExplainer(input: {
  loggedDays: number;
  enabled: boolean;
  shownAt: readonly number[];
  nowMs: number;
}): boolean {
  if (input.enabled || input.loggedDays < 4) return false;
  if (input.shownAt.length >= EXPLAINER_MAX_AUTO_SHOWS) return false;
  const last = input.shownAt.length ? Math.max(...input.shownAt) : null;
  return last == null || input.nowMs - last >= EXPLAINER_MIN_GAP_DAYS * DAY_MS;
}

/* ------------------------------------------------------------------ */
/* persistence                                                         */
/* ------------------------------------------------------------------ */

export const NUDGE_STORAGE_KEY = "mike:nutrient-nudges:v1";

export interface PersistedNudges {
  version: 2;
  settings: NutrientNudgeSettings;
  history: NutrientNudgeHistory;
}

function randomSalt(): string {
  try {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return hashString(`${Date.now()}|${Math.random()}`);
  }
}

const NUDGE_KINDS: readonly NudgeKind[] = ["single", "summary", "weekly", "log"];

function sanitiseNote(raw: unknown): NudgeNote | null {
  if (!raw || typeof raw !== "object") return null;
  const n = raw as Partial<NudgeNote>;
  if (typeof n.id !== "string" || !/^n[0-9a-f]{16}$/.test(n.id)) return null;
  if (!NUDGE_KINDS.includes(n.kind as NudgeKind)) return null;
  if (typeof n.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(n.date)) return null;
  if (typeof n.fireAt !== "number" || !Number.isFinite(n.fireAt)) return null;
  const nutrients = Array.isArray(n.nutrients)
    ? n.nutrients.filter((id): id is NutrientId => ALL_NUDGE_NUTRIENTS.includes(id as NutrientId))
    : [];
  const pcts: Partial<Record<NutrientId, number>> = {};
  if (n.pcts && typeof n.pcts === "object") {
    for (const id of nutrients) {
      const v = (n.pcts as Record<string, unknown>)[id];
      if (typeof v === "number" && Number.isFinite(v)) pcts[id] = v;
    }
  }
  return {
    id: n.id,
    kind: n.kind as NudgeKind,
    nutrients,
    pcts,
    date: n.date,
    fireAt: n.fireAt,
    openedAt: typeof n.openedAt === "number" ? n.openedAt : null,
  };
}

// Version 1 omitted these from the default selection. Enable them once on upgrade.
const VERSION_1_OPT_IN_NUTRIENTS: readonly NutrientId[] = ["zinc", "vitaminA", "vitaminE", "vitaminK", "choline"];

export function migrateNudges(raw: unknown): PersistedNudges {
  const settings = defaultNudgeSettings();
  const r = raw && typeof raw === "object" ? (raw as Partial<Omit<PersistedNudges, "version">> & { version?: unknown }) : {};
  const s = r.settings && typeof r.settings === "object" ? r.settings : ({} as Partial<NutrientNudgeSettings>);
  const h = r.history && typeof r.history === "object" ? r.history : ({} as Partial<NutrientNudgeHistory>);
  const selected = new Set(Array.isArray(s.nutrients) ? s.nutrients : settings.nutrients);
  if (r.version === 1) {
    for (const id of VERSION_1_OPT_IN_NUTRIENTS) selected.add(id);
  }
  return {
    version: 2,
    settings: {
      enabled: s.enabled === true,
      frequency: s.frequency === "daily" || s.frequency === "weekly" ? s.frequency : "few-weekly",
      sendTime: isValidSendTime(s.sendTime) ? s.sendTime : DEFAULT_SEND_TIME,
      nutrients: ALL_NUDGE_NUTRIENTS.filter((id) => selected.has(id)),
      showNutrientNames: s.showNutrientNames !== false,
    },
    history: {
      sent: Array.isArray(h.sent) ? h.sent.map(sanitiseNote).filter((n): n is NudgeNote => n !== null) : [],
      planned: sanitiseNote(h.planned),
      lastInsightViewDate: typeof h.lastInsightViewDate === "string" ? h.lastInsightViewDate : null,
      backedOffAt: typeof h.backedOffAt === "number" ? h.backedOffAt : null,
      backoffResetAt: typeof h.backoffResetAt === "number" ? h.backoffResetAt : null,
      explainerShownAt: Array.isArray(h.explainerShownAt)
        ? h.explainerShownAt.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).slice(-EXPLAINER_MAX_AUTO_SHOWS)
        : [],
      salt: typeof h.salt === "string" && /^[0-9a-f]{8,32}$/.test(h.salt) ? h.salt : randomSalt(),
    },
  };
}

export function loadNudges(): PersistedNudges {
  try {
    const raw = window.localStorage.getItem(NUDGE_STORAGE_KEY);
    return migrateNudges(raw ? JSON.parse(raw) : null);
  } catch {
    return migrateNudges(null);
  }
}

export function saveNudges(state: PersistedNudges): boolean {
  try {
    window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
