import { isValidKey } from "./dates";

/**
 * Daily check-in: one private "how do you feel today?" entry per local day.
 *
 * Pure model only (no storage, no React). `storage.ts` persists the list inside
 * bloom:v1 as `dailyCheckIns`; the sync helper below is what a signed-in sync
 * payload includes.
 */

/** 1 = Awful … 5 = Great. */
export type DailyCheckInMood = 1 | 2 | 3 | 4 | 5;

export const DAILY_CHECKIN_MOODS: readonly DailyCheckInMood[] = [1, 2, 3, 4, 5];

export const DAILY_CHECKIN_MOOD_LABELS: Record<DailyCheckInMood, string> = {
  1: "Awful",
  2: "Low",
  3: "Okay",
  4: "Good",
  5: "Great",
};

/** Optional feeling / context tags. Stored as their label text. */
export const DAILY_CHECKIN_TAGS = ["Energized", "Tired", "Bloated", "Focused", "Cravings", "Calm"] as const;
export type DailyCheckInTag = (typeof DAILY_CHECKIN_TAGS)[number];

export const DAILY_CHECKIN_NOTE_MAX = 280;
const TAG_MAX_COUNT = 12;
const TAG_MAX_LENGTH = 40;

/** Event fired on `window` after a check-in is written, so other surfaces
 *  (the Today band, the reminder scheduler) re-read the list. */
export const DAILY_CHECKIN_CHANGED_EVENT = "mike:daily-checkin-changed";

export interface DailyCheckInEntry {
  /** Local date key YYYY-MM-DD. At most one entry per date. */
  date: string;
  mood: DailyCheckInMood;
  tags: string[];
  note?: string;
  /** Unix ms of the last save. Same-day edits overwrite the entry and bump this. */
  updatedAt: number;
}

export interface DailyCheckInInput {
  date: string;
  mood: DailyCheckInMood;
  tags?: readonly string[];
  note?: string;
}

export function isDailyCheckInMood(value: unknown): value is DailyCheckInMood {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

/** Local calendar date (device zone) as YYYY-MM-DD. */
export function localDayKey(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** The Today band's midday window: 12:00 up to, not including, 17:00 local. */
export function isMiddayCheckInWindow(now: Date): boolean {
  const hour = now.getHours();
  return hour >= 12 && hour < 17;
}

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().slice(0, TAG_MAX_LENGTH);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= TAG_MAX_COUNT) break;
  }
  return out;
}

function cleanNote(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const note = value.trim().slice(0, DAILY_CHECKIN_NOTE_MAX);
  return note || undefined;
}

/** Validate a stored or synced list. Bad rows are dropped one by one; a
 *  missing or non-array value is an empty list (legacy payloads load unchanged).
 *  If two rows share a date, the most recently updated one wins. */
export function sanitizeDailyCheckIns(value: unknown): DailyCheckInEntry[] {
  if (!Array.isArray(value)) return [];
  const byDate = new Map<string, DailyCheckInEntry>();
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const candidate = row as Partial<DailyCheckInEntry>;
    if (typeof candidate.date !== "string" || !isValidKey(candidate.date)) continue;
    if (!isDailyCheckInMood(candidate.mood)) continue;
    if (typeof candidate.updatedAt !== "number" || !Number.isFinite(candidate.updatedAt)) continue;
    const entry: DailyCheckInEntry = {
      date: candidate.date,
      mood: candidate.mood,
      tags: cleanTags(candidate.tags),
      updatedAt: candidate.updatedAt,
    };
    const note = cleanNote(candidate.note);
    if (note) entry.note = note;
    const existing = byDate.get(entry.date);
    if (!existing || existing.updatedAt <= entry.updatedAt) byDate.set(entry.date, entry);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function findDailyCheckIn(entries: readonly DailyCheckInEntry[], date: string): DailyCheckInEntry | undefined {
  return entries.find((entry) => entry.date === date);
}

/** Write (or overwrite, for a same-day edit) the entry for `input.date`.
 *  Returns a new sorted list; the input list is not mutated. */
export function upsertDailyCheckIn(
  entries: readonly DailyCheckInEntry[],
  input: DailyCheckInInput,
  nowMs: number,
): DailyCheckInEntry[] {
  if (!isValidKey(input.date)) throw new Error(`Invalid check-in date: ${input.date}`);
  if (!isDailyCheckInMood(input.mood)) throw new Error(`Invalid check-in mood: ${String(input.mood)}`);
  const next: DailyCheckInEntry = {
    date: input.date,
    mood: input.mood,
    tags: cleanTags(input.tags ?? []),
    updatedAt: nowMs,
  };
  const note = cleanNote(input.note);
  if (note) next.note = note;
  return sanitizeDailyCheckIns([...entries.filter((entry) => entry.date !== input.date), next]);
}

/** The payload a signed-in sync sends for check-ins. Always sanitized, so a
 *  corrupt local list never leaves the device. */
export function buildDailyCheckInSyncPayload(state: { dailyCheckIns?: readonly DailyCheckInEntry[] | null }): {
  dailyCheckIns: DailyCheckInEntry[];
} {
  return { dailyCheckIns: sanitizeDailyCheckIns(state.dailyCheckIns ?? []) };
}

/** One-line summary: "Good · Energized, Focused". */
export function summarizeDailyCheckIn(entry: Pick<DailyCheckInEntry, "mood" | "tags">): string {
  const mood = DAILY_CHECKIN_MOOD_LABELS[entry.mood];
  return entry.tags.length ? `${mood} · ${entry.tags.join(", ")}` : mood;
}
