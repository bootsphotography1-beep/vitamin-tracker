import { ACTIVITY_OPTIONS, WEIGHT_GOALS, type NutritionTargets } from "../../lib/nutritionTargets";
import type { NutritionProfile } from "../../lib/nutrientReference";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import { cmToFeetInches, kgToLb, type UnitSystem } from "../nutrition-setup/units";
import { round } from "../../lib/nutrition";

/** Whole numbers with thousands separators ("2,000"). */
export function formatCount(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/** More's identity card subtitle: plan first, founding status after a dot. */
export function planLabel({ premium, founding }: { premium: boolean; founding: boolean }): string {
  if (founding) return "Mike Premium · founding member";
  if (premium) return "Mike Premium";
  return "Free plan";
}

/** Short plan name for You ("Member since Nov 2026 · Mike Premium"). */
export function shortPlanLabel({ premium, founding }: { premium: boolean; founding: boolean }): string {
  return premium || founding ? "Mike Premium" : "Free plan";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Member since Nov 2026" from the earliest real day key (YYYY-MM-DD), or null when unknown. */
export function memberSinceLabel(firstDayKey: string | null | undefined): string | null {
  if (!firstDayKey) return null;
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(firstDayKey);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return `Member since ${MONTHS[month - 1]} ${match[1]}`;
}

/** The earliest day the person logged real food (sample entries start "demo-"). */
export function firstLoggedDay(entries: ReadonlyArray<{ id: string; date: string }>): string | null {
  let first: string | null = null;
  for (const entry of entries) {
    if (entry.id.startsWith("demo-")) continue;
    if (first == null || entry.date < first) first = entry.date;
  }
  return first;
}

export interface IdentityStat {
  id: "streak" | "kcal" | "weight";
  value: string;
  label: string;
}

/** The three numbers under the name: streak, calorie goal, weight. A missing value shows an em dash. */
export function identityStats({ streakDays, kcalGoal, weightKg, units, trackOnly }: {
  streakDays: number;
  kcalGoal: number | null;
  weightKg: number | null | undefined;
  units: UnitSystem;
  trackOnly?: boolean;
}): IdentityStat[] {
  return [
    { id: "streak", value: `${formatCount(streakDays)} ${streakDays === 1 ? "day" : "days"}`, label: "Streak" },
    { id: "kcal", value: trackOnly || kcalGoal == null ? "—" : formatCount(kcalGoal), label: "kcal goal" },
    { id: "weight", value: weightKg == null ? "—" : formatShortWeight(weightKg, units), label: "Weight" },
  ];
}

/** "172 lb" / "78 kg": whole numbers for the identity card. */
export function formatShortWeight(kg: number, units: UnitSystem): string {
  return units === "imperial" ? `${Math.round(kgToLb(kg))} lb` : `${Math.round(kg)} kg`;
}

/** "172.4 lb" / "78.2 kg": one decimal for You and the weight sheet. */
export function formatPreciseWeight(kg: number, units: UnitSystem): string {
  return units === "imperial" ? `${kgToLb(kg).toFixed(1)} lb` : `${round(kg, 1).toFixed(1)} kg`;
}

/** "5 ft 10 in" / "178 cm". */
export function formatYouHeight(cm: number, units: UnitSystem): string {
  if (units === "metric") return `${Math.round(cm)} cm`;
  const { feet, inches } = cmToFeetInches(cm);
  const whole = Math.round(inches);
  return whole >= 12 ? `${feet + 1} ft 0 in` : `${feet} ft ${whole} in`;
}

export interface TargetsLine {
  protein: number;
  carbs: number;
  fat: number;
  kcal: number | null;
}

/** Daily targets row: "● 100 g ● 250 g ● 67 g · 2,000 kcal" parts. */
export function targetsLine(targets: Pick<NutritionTargets, "energy" | "protein" | "carbohydrates" | "totalFat">, trackOnly: boolean): TargetsLine {
  return {
    protein: Math.round(targets.protein),
    carbs: Math.round(targets.carbohydrates),
    fat: Math.round(targets.totalFat),
    kcal: trackOnly ? null : Math.round(targets.energy),
  };
}

/** Apple Health row detail on More. */
export function appleHealthDetail({ available, connected, readsSummary, writesMeals }: {
  available: boolean;
  connected: boolean;
  readsSummary: string | null;
  writesMeals: boolean;
}): string {
  if (!available) return "Available in the iPhone app";
  if (!connected) return writesMeals ? "Saving meals · not reading" : "Not connected";
  if (readsSummary) return `Connected · ${readsSummary}`;
  return writesMeals ? "Connected · saving meals" : "Connected";
}

const HOURS: Record<number, string> = { 0: "Midnight", 1: "1 AM", 2: "2 AM", 3: "3 AM", 4: "4 AM", 5: "5 AM" };

export function dayCutoffLabel(hour: number): string {
  return HOURS[hour] ?? `${hour} AM`;
}

export function clockLabel(hour: number, minute: number): string {
  const period = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 || 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${period}`;
}

/** Streak reminder detail: "Every day at 8:00 PM" when on, a short invitation when off. */
export function reminderDetail(enabled: boolean, hour: number, minute: number): string {
  return enabled ? `Every day at ${clockLabel(hour, minute)}` : "One gentle nudge a day";
}

export function sexLabel(sex: NutritionProfile["sex"]): string | null {
  if (sex === "male") return "Male";
  if (sex === "female") return "Female";
  return null;
}

export function goalLabel(goal: NutritionProfile["goal"]): string {
  switch (goal ?? "maintain") {
    case "cut":
      return "Lose weight";
    case "gain":
      return "Gain weight";
    case "track-only":
      return "Track only";
    default:
      return "Maintain weight";
  }
}

export const GOAL_CHOICES = WEIGHT_GOALS.map((goal) => ({ id: goal.id, label: goalLabel(goal.id), detail: goal.hint }));

export function activityLabel(activity: NutritionProfile["activity"]): string | null {
  return ACTIVITY_OPTIONS.find((option) => option.id === activity)?.label ?? null;
}

export const DIET_LABELS: Record<DietPattern, string> = {
  none: "No restrictions",
  vegetarian: "Vegetarian",
  vegan: "Vegan",
};

export const EXCLUSION_LABELS: Record<ExclusionTag, string> = {
  dairy: "Dairy",
  eggs: "Eggs",
  fish: "Fish",
  peanuts: "Peanuts",
  treeNuts: "Tree nuts",
  gluten: "Gluten",
  meat: "Meat",
};

/** "Peanuts, shellfish" in sentence case, or "None". */
export function exclusionsLabel(exclusions: readonly ExclusionTag[]): string {
  if (exclusions.length === 0) return "None";
  const names = exclusions.map((tag) => EXCLUSION_LABELS[tag] ?? String(tag));
  return names.map((name, index) => (index === 0 ? name : name.charAt(0).toLowerCase() + name.slice(1))).join(", ");
}

/** "From Apple Health · Dec 12" for a weight that came from Health, otherwise null. */
export function weightSourceDetail(sample: { date: string } | null | undefined): string | null {
  if (!sample) return null;
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(sample.date);
  if (!match) return "From Apple Health";
  return `From Apple Health · ${MONTHS[Number(match[1]) - 1]} ${Number(match[2])}`;
}

/** Parses a typed decimal ("172.4", "172,4"). Null when it is not a positive number. */
export function parseTypedNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value > 0 ? value : null;
}
