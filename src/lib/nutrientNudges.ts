import { formatNumber, t } from "../i18n";
import type { NutrientId } from "../data/nutrients";
import { hashString } from "./hash";
import { isValidTimeZone, localDateInZone, resolveLocalTime } from "./localTime";
import {
  DAILY_NUDGE_NUTRIENTS,
  type DailyDeficit,
  type DailyNutrients,
} from "./lowNutrients";

/**
 * Nutrient nudges: the daily planner (docs/notifications/README.md).
 *
 * `planNutrientNudge` returns zero or one local notification request. It never
 * reads the clock, the device zone or storage: everything comes in through its
 * arguments, so it is deterministic and fully unit-tested.
 *
 * Privacy: nothing in this file, and nothing that reads it, goes to analytics,
 * RevenueCat, the AI services or the account. The native payload carries only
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
  /** Nutrients the person picked. All are selected by default. */
  nutrients: NutrientId[];
  /** Lock Screen shows the nutrient name (default on, Fin's decision 1). Off = private copy. */
  showNutrientNames: boolean;
}

export const DEFAULT_SEND_TIME = "17:30";
/** Older installs may have a morning time. Preserve it until the user
 * chooses a new one, but never queue a deficit alert before late afternoon. */
export const FIRST_CHECK_IN = "16:00";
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
    nutrients: [...DAILY_NUDGE_NUTRIENTS],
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

/** Every choosable send time, "16:00" .. "21:00". */
export function sendTimeOptions(): string[] {
  const out: string[] = [];
  for (let m = minutesOf(FIRST_CHECK_IN); m <= minutesOf(SEND_TIME_LATEST); m += SEND_TIME_STEP_MINUTES) {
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

export type NudgeKind = "daily" | "single" | "summary" | "weekly" | "log";

export interface NudgeNote {
  /** Opaque id: in the notification identifier and the deep link, never readable. */
  id: string;
  kind: NudgeKind;
  /** Named nutrients, ranked. Stays on the device; never in the payload. */
  nutrients: NutrientId[];
  /** % of target per named nutrient when planned, to judge improvement. */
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
/* daily copy                                                          */
/* ------------------------------------------------------------------ */

export const PRIVATE_NUDGE_TITLE = "Mike";
export const PRIVATE_NUDGE_BODY = "You have a gentle nutrient note. Open Mike when you're ready.";
/** How a nutrient reads inside a sentence. */
const NAME_IN_SENTENCE: Partial<Record<NutrientId, string>> = {
  get protein() { return t("protein"); },
  get carbohydrates() { return t("carbs"); },
  get totalFat() { return t("fat"); },
  get fiber() { return t("fiber"); },
  get vitaminD() { return t("vitamin D"); },
  get calcium() { return t("calcium"); },
  get potassium() { return t("potassium"); },
  get magnesium() { return t("magnesium"); },
  get iron() { return t("iron"); },
  get folateDfe() { return t("folate"); },
  get vitaminB12() { return t("B12"); },
  get vitaminC() { return t("vitamin C"); },
  get zinc() { return t("zinc"); },
  get vitaminA() { return t("vitamin A"); },
  get vitaminE() { return t("vitamin E"); },
  get vitaminK() { return t("vitamin K"); },
  get choline() { return t("choline"); },
};

/** A display label for a nudge nutrient ("Vitamin B12", "Folate"). */
export const NUDGE_LABELS: Partial<Record<NutrientId, string>> = {
  get protein() { return t("Protein"); },
  get carbohydrates() { return t("Carbs"); },
  get totalFat() { return t("Fat"); },
  get fiber() { return t("Fiber"); },
  get vitaminD() { return t("Vitamin D"); },
  get calcium() { return t("Calcium"); },
  get potassium() { return t("Potassium"); },
  get magnesium() { return t("Magnesium"); },
  get iron() { return t("Iron"); },
  get folateDfe() { return t("Folate"); },
  get vitaminB12() { return t("Vitamin B12"); },
  get vitaminC() { return t("Vitamin C"); },
  get zinc() { return t("Zinc"); },
  get vitaminA() { return t("Vitamin A"); },
  get vitaminE() { return t("Vitamin E"); },
  get vitaminK() { return t("Vitamin K"); },
  get choline() { return t("Choline"); },
};

/** "Magnesium", "Magnesium and fiber", "Magnesium, fiber and vitamin D". */
export function joinNutrientNames(ids: readonly NutrientId[]): string {
  const names = ids.map((id) => NAME_IN_SENTENCE[id] ?? id);
  const sentence = names.length <= 1
    ? names.join("")
    : t("{rest} and {last}", { rest: names.slice(0, -1).join(", "), last: names[names.length - 1] });
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export interface NudgeCopy {
  title: string;
  body: string;
}

export function remainingAmount(item: DailyDeficit): string {
  const amount = formatNumber(item.remaining, { maximumFractionDigits: item.remaining < 1 ? 2 : 1 });
  return t("{amount} {unit}", { amount, unit: item.unit });
}

export function nudgeCopy(named: readonly DailyDeficit[], showNames: boolean): NudgeCopy {
  if (!showNames) return { title: PRIVATE_NUDGE_TITLE, body: t("You have a gentle nutrient note. Open Mike when you're ready.") };
  if (!named.length) return {
    title: t("Today's targets"),
    body: t("When a target is still open, you'll see the nutrient and amount left here."),
  };
  const amounts = named.map(item => t("{amount} of {nutrient}", {
    amount: remainingAmount(item),
    nutrient: NAME_IN_SENTENCE[item.nutrientId] ?? item.nutrientId,
  }));
  const listed = amounts.length <= 1
    ? amounts.join("")
    : t("{rest} and {last}", { rest: amounts.slice(0, -1).join(" and "), last: amounts[amounts.length - 1] });
  return {
    title: t("Today's targets"),
    body: t("Based on your log, you have {amounts} left today.", { amounts: listed }),
  };
}

/* ------------------------------------------------------------------ */
/* planner                                                             */
/* ------------------------------------------------------------------ */

export const MAX_SUMMARY_NUTRIENTS = 2;
export const SAME_NUTRIENT_WAIT_DAYS = 5;
export const REST_MENTIONS = 3;
export const REST_LOOKBACK_DAYS = 21;
export const REST_DAYS = 14;
export const FEW_WEEKLY_MAX_IN_7_DAYS = 3;
export const GLP1_CHECK_IN_GAP_MINUTES = 90;
export const MAX_OTHER_NOTIFICATIONS_PER_DAY = 2;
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
  /** GLP-1 mode uses the daily cadence. This flag stays on the device. */
  glp1On: boolean;
  /** Other Mike notifications already due. */
  otherNotifications: readonly OtherMikeNotification[];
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

function effectiveFrequency(
  settings: NutrientNudgeSettings,
  history: NutrientNudgeHistory,
  glp1On: boolean,
): NudgeFrequency {
  if (glp1On) return "daily";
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
 *  (the percentage at the third mention was not above the first). */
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

/** One future slot on the evaluated local date only. A new day needs
 * its own diary. Never carry a previous day's amounts into the next slot. */
export function planNutrientNudge(
  daily: DailyNutrients,
  settings: NutrientNudgeSettings,
  history: NutrientNudgeHistory,
  nowMs: number,
  context: NudgeContext,
): NudgePlan {
  const none = (reason: NudgeSkipReason): NudgePlan => ({ request: null, note: null, reason });
  if (!settings.enabled) return none("off");
  if (!isValidTimeZone(context.timeZone)) return none("bad-zone");
  const picked = new Set(settings.nutrients.filter((id) => DAILY_NUDGE_NUTRIENTS.includes(id)));
  if (picked.size === 0) return none("no-nutrients");
  const date = daily.todayDate;
  if (date !== localDateInZone(nowMs, context.timeZone)
      || !isValidSendTime(settings.sendTime) || settings.sendTime < FIRST_CHECK_IN
      || isClockInQuietHours(settings.sendTime, context.quietHours)) return none("no-slot");

  const active = daily.deficits.filter(item => picked.has(item.nutrientId));
  if (!active.length) return none("nothing-low");
  const frequency = effectiveFrequency(settings, history, context.glp1On);
  if ((frequency === "weekly" && weekdayOfKey(date) !== SUNDAY)
      || !capsAllow(date, frequency, history.sent)
      || history.lastInsightViewDate === date) return none("no-slot");

  const slot = resolveLocalTime(date, settings.sendTime, context.timeZone);
  if (!slot || slot.epochMs <= nowMs) return none("no-slot");
  const fireAt = slot.epochMs;
  const sameDay = context.otherNotifications.filter(n => localDateInZone(n.fireAt, context.timeZone) === date);
  if (sameDay.length >= MAX_OTHER_NOTIFICATIONS_PER_DAY
      || sameDay.some(n => n.kind === "meal" && Math.abs(n.fireAt - fireAt) < GLP1_CHECK_IN_GAP_MINUTES * 60_000)) {
    return none("no-slot");
  }

  const named = active.filter(item => !isNutrientResting(item.nutrientId, date, history.sent))
    .slice(0, MAX_SUMMARY_NUTRIENTS);
  if (!named.length) return none("no-slot");
  const nutrients = named.map(item => item.nutrientId);
  const pcts = Object.fromEntries(named.map(item => [item.nutrientId, Math.round(item.pct * 10) / 10]));
  // Keep the OS identifier stable across edits. The local note and visible
  // copy are replaced independently, even when only percentages changed.
  const id = `n${hashString(`${history.salt}|${date}|daily`)}`;
  return {
    request: { id, fireAt: slot.utc, ...nudgeCopy(named, settings.showNutrientNames) },
    note: { id, kind: "daily", nutrients, pcts, date, fireAt, openedAt: null },
    reason: "planned",
  };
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

const NUDGE_KINDS: readonly NudgeKind[] = ["daily", "single", "summary", "weekly", "log"];

function sanitiseNote(raw: unknown): NudgeNote | null {
  if (!raw || typeof raw !== "object") return null;
  const n = raw as Partial<NudgeNote>;
  if (typeof n.id !== "string" || !/^n[0-9a-f]{16}$/.test(n.id)) return null;
  if (!NUDGE_KINDS.includes(n.kind as NudgeKind)) return null;
  if (typeof n.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(n.date)) return null;
  if (typeof n.fireAt !== "number" || !Number.isFinite(n.fireAt)) return null;
  const nutrients = Array.isArray(n.nutrients)
    ? n.nutrients.filter((id): id is NutrientId => DAILY_NUDGE_NUTRIENTS.includes(id as NutrientId))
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
      nutrients: DAILY_NUDGE_NUTRIENTS.filter((id) => selected.has(id)),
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
