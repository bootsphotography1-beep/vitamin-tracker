import { addDays, isValidKey, localDateKey } from "./dates";
import { formatDate, isEnglish, t } from "../i18n";

import type { Food } from "../data/foodTypes";
import type { DiaryEntry } from "./storage";
import { computeTotals, type DiaryEntryLike } from "./nutrition";

export interface DashboardHabitDay {
  dateKey: string;
  dayNumber: number;
  status: "logged" | "unlogged" | "future";
  isToday: boolean;
}

export interface DashboardHabits {
  days: DashboardHabitDay[];
  thisWeek: number;
  allTime: number;
  rangeLabel: string;
}

export interface DashboardInsightDay {
  dateKey: string;
  energy: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  hasEntries: boolean;
  energyComplete: boolean;
  proteinComplete: boolean;
  carbsComplete: boolean;
  fatComplete: boolean;
}

export interface DashboardInsights {
  days: DashboardInsightDay[];
  selectedDay: DashboardInsightDay;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type HabitEntry = Pick<DiaryEntry, "id" | "date">;
type InsightEntry = Pick<DiaryEntry, "id" | "date" | "foodId" | "grams" | "meal">;

function isSampleEntry(id: string): boolean {
  return id.startsWith("demo-");
}

/** The sample diary ("demo-" ids) never counts toward a habit or a streak,
 *  but it IS a real diary entry: the Hero Card totals every entry logged on
 *  the selected day, so the Insights card has to total exactly the same
 *  entries or the two disagree on the same screen. */
function isRealEntry(entry: HabitEntry | InsightEntry, today: string): boolean {
  const date = entry.date;
  if (!isValidKey(date)) return false;
  if (date > today) return false;
  if (isSampleEntry(entry.id)) return false;
  return true;
}

function distinctLoggedDates(entries: readonly HabitEntry[], today: string): Set<string> {
  const out = new Set<string>();
  for (const e of entries) {
    if (!isRealEntry(e, today)) continue;
    out.add(e.date);
  }
  return out;
}

function mondayOfWeek(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const day = date.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(y, m - 1, d + mondayOffset);
  return localDateKey(monday);
}

function sundayOfWeek(dateKey: string): string {
  const monday = mondayOfWeek(dateKey);
  return addDays(monday, 6);
}

export function buildDashboardHabits(
  entries: readonly HabitEntry[],
  now: Date,
): DashboardHabits {
  const today = localDateKey(now);
  const endSunday = sundayOfWeek(today);
  const startKey = addDays(endSunday, -20);

  const loggedDates = distinctLoggedDates(entries, today);

  const days: DashboardHabitDay[] = [];
  for (let i = 0; i < 21; i++) {
    const dateKey = addDays(startKey, i);
    const isToday = dateKey === today;
    let status: "logged" | "unlogged" | "future";
    if (dateKey > today) status = "future";
    else if (loggedDates.has(dateKey)) status = "logged";
    else status = "unlogged";
    const dayNumber = Number(dateKey.split("-")[2]);
    days.push({ dateKey, dayNumber, status, isToday });
  }

  const weekStart = mondayOfWeek(today);
  const weekEnd = addDays(weekStart, 6);
  let thisWeek = 0;
  for (const d of loggedDates) {
    if (d >= weekStart && d <= weekEnd) thisWeek += 1;
  }

  const allTime = loggedDates.size;

  const [sy, sm, sd] = startKey.split("-").map(Number);
  const startLabel = isEnglish()
    ? `${sd} ${MONTHS_SHORT[sm - 1]}`
    : formatDate(new Date(sy, sm - 1, sd), { day: "numeric", month: "short" });
  const rangeLabel = t("{start} – Now", { start: startLabel });

  return { days, thisWeek, allTime, rangeLabel };
}

export function buildDashboardInsights(
  entries: readonly InsightEntry[],
  getFood: (id: string) => Food | undefined,
  selectedDate: string,
): DashboardInsights {
  if (!isValidKey(selectedDate)) {
    throw new RangeError("selectedDate must be a valid local date key (YYYY-MM-DD)");
  }
  const sel = selectedDate;

  const windowDates = new Set<string>();
  for (let i = 0; i < 7; i++) windowDates.add(addDays(sel, -i));

  const grouped = new Map<string, InsightEntry[]>();
  for (const e of entries) {
    const date = e.date;
    if (!isValidKey(date)) continue;
    if (date > sel) continue;
    if (!windowDates.has(date)) continue;
    const bucket = grouped.get(date);
    if (bucket) bucket.push(e);
    else grouped.set(date, [e]);
  }

  const days: DashboardInsightDay[] = [];
  for (let i = 6; i >= 0; i--) {
    const dateKey = addDays(sel, -i);
    const dayEntries = grouped.get(dateKey) ?? [];
    const likeEntries: DiaryEntryLike[] = dayEntries.map((e) => ({
      foodId: e.foodId,
      grams: e.grams,
      meal: e.meal,
    }));
    const totals = computeTotals(likeEntries, getFood);
    const energy = totals.kcal;
    const protein = totals.totals.protein.sum;
    const carbs = totals.totals.carbohydrates.sum;
    const fat = totals.totals.totalFat.sum;
    const hasEntries = dayEntries.length > 0;
    days.push({
      dateKey,
      energy,
      protein,
      carbs,
      fat,
      hasEntries,
      energyComplete: totals.totals.energy.complete,
      proteinComplete: totals.totals.protein.complete,
      carbsComplete: totals.totals.carbohydrates.complete,
      fatComplete: totals.totals.totalFat.complete,
    });
  }

  const selectedDay = days[days.length - 1];
  return { days, selectedDay };
}
