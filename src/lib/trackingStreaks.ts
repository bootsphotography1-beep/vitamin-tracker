/* Tracking streaks for the Diary home.
 *
 *  Two live counters, both a PURE projection of the saved diary:
 *
 *   - Days in a row: contiguous local calendar days that hold at least one
 *     real saved food in ANY slot (Snacks included).
 *   - Meals in a row: contiguous Breakfast -> Lunch -> Dinner slots, by local
 *     calendar day, crossing midnight into the next Breakfast.
 *
 *  Rules (docs/design/mike-motion/README.md §Counter behavior):
 *
 *   - The clock is INJECTED, so the result never depends on when this module
 *     was loaded and every case is reproducible.
 *   - Every boundary is a LOCAL CALENDAR key. No elapsed-millisecond day
 *     arithmetic is used anywhere, so a DST change (a 23 h or a 25 h day)
 *     can never shift, duplicate or drop a day.
 *   - The sample diary (ids prefixed "demo-") never counts.
 *   - A planned meal, a future diary date, a slot that has yet to open and a
 *     partial draft never count: only SAVED entries do.
 *   - Several foods in the same day and slot count once.
 *
 *  Nothing here mutates the diary and nothing is persisted: there is no
 *  separate streak database, only the entries that are already stored. */

import { addDays, getDayCutoffHour, isValidKey, localDateKey, normalizeCutoffHour } from "./dates";
import type { MealId } from "./diaryMeals";
import { formatDate, isEnglish } from "../i18n";

/** The part of a diary entry the streaks need. A full DiaryEntry satisfies
 *  this structurally, so the caller passes its entries straight in. */
export interface StreakEntry {
  /** Unique entry id. The sample diary is recognised by its "demo-" prefix. */
  id: string;
  /** Local calendar day key, YYYY-MM-DD. */
  date: string;
  meal: MealId;
}

export interface TrackingStreaks {
  /** Contiguous days with at least one real saved food. */
  days: number;
  /** Contiguous Breakfast -> Lunch -> Dinner slots with a real saved food. */
  meals: number;
}

/** One cell of the seven-day streak strip on the Diary home. */
export interface StreakWeekDay {
  /** Local calendar day key, YYYY-MM-DD. */
  dateKey: string;
  /** Stable two-letter weekday label: Su Mo Tu We Th Fr Sa. */
  weekday: string;
  /** Whether the day holds at least one real saved food. */
  logged: boolean;
  /** Whether this cell is today. */
  isToday: boolean;
}

/** Which counters went UP because of one save. A counter that fell (Undo,
 *  an edit, a removal) is never reported as changed. */
export interface StreakChange {
  days: boolean;
  meals: boolean;
}

/** The three slots that form the meal chain, in order. Snacks are not part
 *  of it: they count toward days only. */
export const MEAL_CHAIN = ["breakfast", "lunch", "dinner"] as const;
export type MealChainSlot = (typeof MEAL_CHAIN)[number];

/** Fixed slot windows for this phase, in local minutes since midnight.
 *  Independent of any reminder plan. Dinner closes at local midnight. */
export const SLOT_WINDOWS: Record<MealChainSlot, { open: number; close: number }> = {
  breakfast: { open: 5 * 60, close: 11 * 60 },
  lunch: { open: 11 * 60, close: 16 * 60 },
  dinner: { open: 16 * 60, close: 24 * 60 },
};

/** A slot occurrence: one slot of one local calendar day. */
interface SlotOccurrence {
  date: string;
  slot: MealChainSlot;
}

/* ------------------------------------------------------------------ */
/* public API                                                          */
/* ------------------------------------------------------------------ */

/** The two live counters.
 *
 *  `now` is the injected local clock. Everything else is derived from the
 *  saved entries alone. */
export function getTrackingStreaks(entries: StreakEntry[], now: Date): TrackingStreaks {
  const cutoff = getDayCutoffHour();
  const today = localDateKey(now, cutoff);
  const rawMinutes = minutesOfDay(now);
  const minutes = cutoff > 0 && now.getHours() < cutoff ? rawMinutes + 24 * 60 : rawMinutes;

  const daysWithFood = new Set<string>();
  const filledSlots = new Set<string>();

  for (const entry of entries) {
    if (isSampleEntry(entry.id)) continue;
    if (!isValidKey(entry.date)) continue;
    if (entry.date > today) continue; // a future diary date never counts
    daysWithFood.add(entry.date);
    // Snacks and any meal the person added count toward days only; the streak's slots are breakfast, lunch and dinner.
    if (entry.meal !== "breakfast" && entry.meal !== "lunch" && entry.meal !== "dinner") continue;
    if (entry.date === today && !slotHasOpened(entry.meal, minutes)) continue;
    filledSlots.add(slotKey(entry.date, entry.meal));
  }

  const anchor = anchorSlots(today, minutes);
  // While the open slot is still empty the count ends at the latest CLOSED
  // slot. Once the open slot holds a real log it can extend or start the run.
  const start =
    anchor.open && filledSlots.has(slotKey(anchor.open.date, anchor.open.slot))
      ? anchor.open
      : anchor.closed;

  return {
    days: daysInARow(daysWithFood, today),
    meals: mealsInARow(filledSlots, start),
  };
}

const WEEKDAY_LABELS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

/** Sunday-first index → the strip's day label: the English two letters, otherwise
 *  the language's own short weekday ("dom", "So", "日") without a trailing period. */
function weekdayLabel(index: number): string {
  if (isEnglish()) return WEEKDAY_LABELS[index];
  // 2023-01-01 was a Sunday.
  return formatDate(new Date(2023, 0, 1 + index), { weekday: "short" }).replace(/\.$/, "");
}

/** Seven-day strip of the active day streak.
 *
 *  The strip always contains today. An empty streak starts today and runs
 *  six days forward. A streak that started today keeps today in slot zero
 *  with six future days after it. A longer streak shows its contiguous
 *  completed days left to right, capped at seven, while keeping today
 *  visible (today may replace the oldest completed day when it is empty). */
export function getStreakWeekStrip(entries: StreakEntry[], now: Date): StreakWeekDay[] {
  const today = localDateKey(now);

  const loggedDays = new Set<string>();
  for (const entry of entries) {
    if (isSampleEntry(entry.id)) continue;
    if (!isValidKey(entry.date)) continue;
    if (entry.date > today) continue;
    loggedDays.add(entry.date);
  }

  const daysBeforeToday = WEEKDAY_LABELS.length - 1;
  let firstDay = today;
  let offset = 0;
  for (let day = 1; day <= daysBeforeToday; day++) {
    const previous = addDays(firstDay, -1);
    if (!loggedDays.has(previous)) break;
    firstDay = previous;
    offset = day;
  }

  return WEEKDAY_LABELS.map((_, index) => {
    const dateKey = addDays(firstDay, index);
    const weekdayIndex = (now.getDay() + index - offset + WEEKDAY_LABELS.length) % WEEKDAY_LABELS.length;
    return {
      dateKey,
      weekday: weekdayLabel(weekdayIndex),
      logged: loggedDays.has(dateKey),
      isToday: dateKey === today,
    };
  });
}

/** Which counters went UP because of the entries a save created.
 *
 *  The current entries are compared with the SAME entries minus the reward's
 *  ids, so only the save itself can be responsible for the difference. A
 *  counter that did not grow is never reported. */
export function changedCounters(
  entries: StreakEntry[],
  rewardEntryIds: string[],
  now: Date,
): StreakChange {
  const after = getTrackingStreaks(entries, now);
  const ids = new Set(rewardEntryIds);
  const before = getTrackingStreaks(
    entries.filter((entry) => !ids.has(entry.id)),
    now,
  );
  return { days: after.days > before.days, meals: after.meals > before.meals };
}

/** The next local moment at which a counter can change: day reset boundary
 *  (midnight by default, or `cutoffHour`:00), or a slot cutoff (05:00, 11:00,
 *  16:00). The view schedules exactly this one timer instead of polling. */
export function nextStreakBoundary(
  now: Date,
  cutoffHour: number = getDayCutoffHour(),
): Date {
  const cutoff = normalizeCutoffHour(cutoffHour);
  const minutes = minutesOfDay(now);
  const day = now.getDate();
  const month = now.getMonth();
  const year = now.getFullYear();

  if (cutoff > 0 && minutes < cutoff * 60) {
    return new Date(year, month, day, cutoff, 0, 0, 0);
  }

  for (const boundary of [SLOT_WINDOWS.breakfast.open, SLOT_WINDOWS.lunch.open, SLOT_WINDOWS.dinner.open]) {
    if (boundary > minutes) {
      return new Date(year, month, day, Math.floor(boundary / 60), boundary % 60, 0, 0);
    }
  }
  // Next day reset boundary (midnight when cutoff === 0, else tomorrow at cutoffHour:00).
  return new Date(year, month, day + 1, cutoff, 0, 0, 0);
}

/* ------------------------------------------------------------------ */
/* internals                                                           */
/* ------------------------------------------------------------------ */

/** Local minutes since midnight. Second-level precision is irrelevant: a
 *  boundary is a wall-clock minute, never an instant on a millisecond line. */
function minutesOfDay(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

function isSampleEntry(id: string): boolean {
  return typeof id === "string" && id.startsWith("demo-");
}

function slotKey(date: string, slot: string): string {
  return `${date}|${slot}`;
}

/** A slot of TODAY counts only once its window has opened. Slots of earlier
 *  days have all opened already, and a future day never counts at all. */
function slotHasOpened(slot: MealChainSlot, minutes: number): boolean {
  return minutes >= SLOT_WINDOWS[slot].open;
}

/** The open slot at `now` and the latest CLOSED slot.
 *
 *  - 00:00-04:59  no slot is open; yesterday's Dinner closed at midnight.
 *  - 05:00-10:59  Breakfast is open; yesterday's Dinner is the last closed.
 *  - 11:00-15:59  Lunch is open; today's Breakfast closed at 11:00.
 *  - 16:00-23:59  Dinner is open; today's Lunch closed at 16:00. */
function anchorSlots(today: string, minutes: number): { open: SlotOccurrence | null; closed: SlotOccurrence } {
  const yesterday = addDays(today, -1);
  if (minutes >= SLOT_WINDOWS.dinner.open) {
    return { open: { date: today, slot: "dinner" }, closed: { date: today, slot: "lunch" } };
  }
  if (minutes >= SLOT_WINDOWS.lunch.open) {
    return { open: { date: today, slot: "lunch" }, closed: { date: today, slot: "breakfast" } };
  }
  if (minutes >= SLOT_WINDOWS.breakfast.open) {
    return { open: { date: today, slot: "breakfast" }, closed: { date: yesterday, slot: "dinner" } };
  }
  return { open: null, closed: { date: yesterday, slot: "dinner" } };
}

/** The slot before this one in the chain. Breakfast follows the PREVIOUS
 *  day's Dinner: the chain crosses midnight. */
function previousSlot(occurrence: SlotOccurrence): SlotOccurrence {
  if (occurrence.slot === "breakfast") return { date: addDays(occurrence.date, -1), slot: "dinner" };
  if (occurrence.slot === "lunch") return { date: occurrence.date, slot: "breakfast" };
  return { date: occurrence.date, slot: "lunch" };
}

/** Contiguous days with at least one real saved food.
 *
 *  An empty today does NOT break the streak: the count starts at yesterday
 *  and stands through today. A fully missed day does break it. */
function daysInARow(daysWithFood: Set<string>, today: string): number {
  let count = 0;
  let cursor = daysWithFood.has(today) ? today : addDays(today, -1);
  while (daysWithFood.has(cursor)) {
    count += 1;
    cursor = addDays(cursor, -1);
  }
  return count;
}

/** Contiguous filled slots, walking back from the anchor. The first empty
 *  slot ends the run: an elapsed empty slot breaks it. */
function mealsInARow(filledSlots: Set<string>, anchor: SlotOccurrence): number {
  let count = 0;
  let occurrence = anchor;
  while (filledSlots.has(slotKey(occurrence.date, occurrence.slot))) {
    count += 1;
    occurrence = previousSlot(occurrence);
  }
  return count;
}
