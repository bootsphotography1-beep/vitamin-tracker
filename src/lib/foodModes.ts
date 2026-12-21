import type { MealSlot } from "./nutrition";
import { msg, t } from "../i18n";

export type FoodMode =
  | "anything"
  | "breakfast"
  | "lunch"
  | "dinner"
  | "snack"
  | "high protein"
  | "quick & easy"
  | "vitamin boost";

export const FOOD_MODE_OPTIONS: ReadonlyArray<{ value: FoodMode; label: string }> = [
  { value: "anything", get label() { return t("Anything"); } },
  { value: "breakfast", get label() { return t("Breakfast"); } },
  { value: "lunch", get label() { return t("Lunch"); } },
  { value: "dinner", get label() { return t("Dinner"); } },
  { value: "snack", get label() { return t("Snack"); } },
  { value: "high protein", get label() { return t("High protein"); } },
  { value: "quick & easy", get label() { return t("Quick & easy"); } },
  { value: "vitamin boost", get label() { return t("Vitamin boost"); } },
];

/* MODE_LABELS, MODE_DIRECTIVES and foodModeInstruction stay English on purpose: their output is
 * sent to the AI model (mikeChat recipe prompts), which must not receive translated text.
 * foodModeLabel is only read for display through FOOD_MODE_OPTIONS' getters. */
const MODE_LABELS: Readonly<Record<FoodMode, string>> = {
  anything: "Anything",
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snack",
  "high protein": "High protein",
  "quick & easy": "Quick & easy",
  "vitamin boost": "Vitamin boost",
};

const MODE_MEAL_SLOTS: Readonly<Partial<Record<FoodMode, MealSlot>>> = {
  breakfast: "breakfast",
  lunch: "lunch",
  dinner: "dinner",
  snack: "snacks",
};

const MODE_DIRECTIVES: Readonly<Record<FoodMode, string>> = {
  anything: "General meal mode — suggest any fitting meal type without staying locked to an earlier meal slot.",
  breakfast: "Breakfast mode — prioritize breakfast meals and morning options.",
  lunch: "Lunch mode — prioritize lunch meals and midday options.",
  dinner: "Dinner mode — prioritize dinner meals and evening options.",
  snack: "Snack mode — prioritize snacks and light bites.",
  "high protein": "High-protein mode — prioritize protein-dense meals across any fitting meal slot.",
  "quick & easy": "Quick & easy mode — prioritize fast, simple meals ready in 15 minutes or less.",
  "vitamin boost": "Vitamin boost mode — prioritize vitamin- and mineral-rich whole-food meals.",
};

const MODE_PLACEHOLDERS: Readonly<Record<FoodMode, string>> = {
  anything: msg("Ask Mike about a meal…"),
  breakfast: msg("Ask Mike for breakfast ideas…"),
  lunch: msg("Ask Mike for lunch ideas…"),
  dinner: msg("Ask Mike for dinner ideas…"),
  snack: msg("Ask Mike for snack ideas…"),
  "high protein": msg("Ask Mike for high-protein meals…"),
  "quick & easy": msg("Ask Mike for quick & easy meals…"),
  "vitamin boost": msg("Ask Mike for vitamin-rich meals…"),
};

export function normalizeFoodMode(value?: string | null): FoodMode {
  const key = (value ?? "").trim().toLowerCase();
  if (key === "snacks") return "snack";
  if (key in MODE_LABELS) return key as FoodMode;
  return "anything";
}

export function foodModeLabel(value?: string | null): string {
  return MODE_LABELS[normalizeFoodMode(value)];
}

export function foodModeMealSlot(value?: string | null): MealSlot | undefined {
  return MODE_MEAL_SLOTS[normalizeFoodMode(value)];
}

export function foodModePromptHint(value?: string | null): string {
  return t(MODE_PLACEHOLDERS[normalizeFoodMode(value)]);
}

export function didFoodModeSwitch(current?: string | null, previous?: string | null): boolean {
  if (!previous) return false;
  return normalizeFoodMode(current) !== normalizeFoodMode(previous);
}

export function foodModeInstruction(
  current?: string | null,
  previous?: string | null,
  modeSwitched = false,
): string {
  const mode = normalizeFoodMode(current);
  const label = MODE_LABELS[mode];
  const directive = MODE_DIRECTIVES[mode];
  const switched = modeSwitched || didFoodModeSwitch(current, previous);
  if (switched) {
    const fromPart = previous ? ` (switched from ${foodModeLabel(previous)})` : " (mode switched)";
    return `${label}${fromPart}. ${directive} Treat this active mode as authoritative for this turn — disregard earlier turns' meal type or focus and suggest fresh options instead of repeating earlier dishes.`;
  }
  return `${label}. ${directive}`;
}
