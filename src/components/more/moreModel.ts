import { formatDate, formatList, formatNumber, isEnglish, msg, t } from "../../i18n";
import { ACTIVITY_OPTIONS, WEIGHT_GOALS, type NutritionTargets } from "../../lib/nutritionTargets";
import type { NutritionProfile } from "../../lib/nutrientReference";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import { cmToFeetInches, kgToLb, type UnitSystem } from "../nutrition-setup/units";
import { round } from "../../lib/nutrition";

/** Whole numbers with thousands separators ("2,000"). */
export function formatCount(value: number): string {
  return formatNumber(Math.round(value));
}

/** More's identity card subtitle: plan first, founding status after a dot. */
export function planLabel({ premium, founding }: { premium: boolean; founding: boolean }): string {
  if (founding) return t("Mike Premium · founding member");
  if (premium) return "Mike Premium";
  return t("Free plan");
}

/** Short plan name for You ("Member since Nov 2026 · Mike Premium"). */
export function shortPlanLabel({ premium, founding }: { premium: boolean; founding: boolean }): string {
  return premium || founding ? "Mike Premium" : t("Free plan");
}

/** "Member since Nov 2026" from the earliest real day key (YYYY-MM-DD), or null when unknown. */
export function memberSinceLabel(firstDayKey: string | null | undefined): string | null {
  if (!firstDayKey) return null;
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(firstDayKey);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const date = formatDate(new Date(Number(match[1]), month - 1, 15), { month: "short", year: "numeric" });
  return t("Member since {date}", { date });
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
  if (!available) return t("Available in the iPhone app");
  if (!connected) return writesMeals ? t("Saving meals · not reading") : t("Not connected");
  if (readsSummary) return t("Connected · {summary}", { summary: readsSummary });
  return writesMeals ? t("Connected · saving meals") : t("Connected");
}

const HOURS: Record<number, string> = {
  0: msg("Midnight"),
  1: msg("1 AM"),
  2: msg("2 AM"),
  3: msg("3 AM"),
  4: msg("4 AM"),
  5: msg("5 AM"),
};

export function dayCutoffLabel(hour: number): string {
  const label = HOURS[hour];
  return label ? t(label) : t("{hour} AM", { hour });
}

export function clockLabel(hour: number, minute: number): string {
  if (!isEnglish()) {
    return formatDate(new Date(2023, 0, 1, hour, minute), { hour: "numeric", minute: "2-digit" });
  }
  const period = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 || 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${period}`;
}

/** Streak reminder detail: "Every day at 8:00 PM" when on, a short invitation when off. */
export function reminderDetail(enabled: boolean, hour: number, minute: number): string {
  return enabled ? t("Every day at {time}", { time: clockLabel(hour, minute) }) : t("One gentle nudge a day");
}

export function sexLabel(sex: NutritionProfile["sex"]): string | null {
  if (sex === "male") return t("Male");
  if (sex === "female") return t("Female");
  return null;
}

export function goalLabel(goal: NutritionProfile["goal"]): string {
  switch (goal ?? "maintain") {
    case "cut":
      return t("Lose weight");
    case "gain":
      return t("Gain weight");
    case "track-only":
      return t("Track only");
    default:
      return t("Maintain weight");
  }
}

export const GOAL_CHOICES = WEIGHT_GOALS.map((goal) => ({
  id: goal.id,
  get label() { return goalLabel(goal.id); },
  get detail() { return t(goal.hint); },
}));

export function activityLabel(activity: NutritionProfile["activity"]): string | null {
  const label = ACTIVITY_OPTIONS.find((option) => option.id === activity)?.label;
  return label ? t(label) : null;
}

export const DIET_LABELS: Record<DietPattern, string> = {
  get none() { return t("No restrictions"); },
  get vegetarian() { return t("Vegetarian"); },
  get vegan() { return t("Vegan"); },
};

export const EXCLUSION_LABELS: Record<ExclusionTag, string> = {
  get dairy() { return t("Dairy"); },
  get eggs() { return t("Eggs"); },
  get fish() { return t("Fish"); },
  get peanuts() { return t("Peanuts"); },
  get treeNuts() { return t("Tree nuts"); },
  get gluten() { return t("Gluten"); },
  get meat() { return t("Meat"); },
};

/** "Peanuts, shellfish" in sentence case, or "None". */
export function exclusionsLabel(exclusions: readonly ExclusionTag[]): string {
  if (exclusions.length === 0) return t("None");
  const names = exclusions.map((tag) => EXCLUSION_LABELS[tag] ?? String(tag));
  if (!isEnglish()) return formatList(names, { type: "unit", style: "short" });
  return names.map((name, index) => (index === 0 ? name : name.charAt(0).toLowerCase() + name.slice(1))).join(", ");
}

/** "From Apple Health · Dec 12" for a weight that came from Health, otherwise null. */
export function weightSourceDetail(sample: { date: string } | null | undefined): string | null {
  if (!sample) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sample.date);
  if (!match) return t("From Apple Health");
  const date = formatDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])), { month: "short", day: "numeric" });
  return t("From Apple Health · {date}", { date });
}

/** Parses a typed decimal ("172.4", "172,4"). Null when it is not a positive number. */
export function parseTypedNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value > 0 ? value : null;
}
