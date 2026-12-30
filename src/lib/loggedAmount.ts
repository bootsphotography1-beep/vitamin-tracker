import { repairOffServing } from "./servingParsing";
import { servingDisplayLabel } from "./servingReader";
import { t } from "../i18n";
import type { Serving } from "../data/foodTypes";
import { findUniversalUnit, GRAMS_UNIT_VALUE, resolveServingUnit, UNIVERSAL_UNITS } from "./portionUnits";

/**
 * The amount a food was logged in, exactly as the person typed it: 5.5 oz stays 5.5 oz, ½ cup stays ½ cup.
 *
 * Fin's rule (Dec 14 2026): every logged food keeps the unit it was logged in. Nothing converts a logged
 * amount to grams for display, anywhere (Today, history, edit, saved meals, widgets). Grams describe nutrients
 * only (16.1 g protein). `grams` stays on every row as the nutrition basis, computed once at log time from
 * `amount × grams per unit`; it is never shown as the food's amount unless the food was logged in grams.
 *
 * `unit` is the display unit itself:
 *  - "g" for grams,
 *  - a universal short label ("oz", "lb", "ml", "fl oz", "tsp", "tbsp", "cup"),
 *  - or a food's own household serving label ("container (5.3 oz)", "1 medium").
 */
export interface LoggedAmount {
  amount: number;
  unit: string;
}

/** The unit stored for a food logged in grams. */
export const GRAMS_UNIT = "g";

/** Short labels of the universal units, in picker order. */
export const UNIVERSAL_SHORT_LABELS: readonly string[] = UNIVERSAL_UNITS.map((u) => u.shortLabel);

function finitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** True when `value` carries a usable amount and unit. */
export function isLoggedAmount(value: { amount?: unknown; unit?: unknown } | null | undefined): value is LoggedAmount {
  return !!value && finitePositive(value.amount) && typeof value.unit === "string" && value.unit.trim().length > 0;
}

/** The logged amount of a stored row. A row written before units were stored (only `grams`) was logged in
 *  grams, so its amount IS its grams: nothing is lost or invented. */
export function loggedAmountOf(row: { foodId?: string; grams: number; amount?: unknown; unit?: unknown }): LoggedAmount {
  if (isLoggedAmount(row)) return { amount: row.amount, unit: repairOffServing(row.unit.trim(), row.foodId?.replace(/^off-/, "")) };
  return { amount: roundTo(row.grams, 2), unit: GRAMS_UNIT };
}

/**
 * Migration of one stored row (diary entry, saved portion, recipe ingredient) to the amount + unit model.
 * Idempotent and lossless: a row that already has a valid amount and unit is returned unchanged; a legacy
 * row gets `{ amount: grams, unit: "g" }`, which is exactly what it showed before. `grams` is never touched.
 */
export function migrateRowUnits<T extends { grams: number; amount?: unknown; unit?: unknown }>(row: T): T & LoggedAmount {
  if (isLoggedAmount(row)) return row as T & LoggedAmount;
  const { amount: _amount, unit: _unit, ...rest } = row;
  return { ...(rest as T), ...loggedAmountOf({ grams: row.grams }) };
}

/** The grams one unit of a logged amount stands for (the row's own ratio, so it needs no food lookup). */
export function gramsPerUnitOf(row: { grams: number; amount?: unknown; unit?: unknown }): number {
  const logged = loggedAmountOf(row);
  return logged.amount > 0 ? row.grams / logged.amount : 1;
}

/** A row's grams changed elsewhere (another device edited it, only grams sync): keep its unit and scale its amount
 *  by the row's own grams-per-unit. Never switches the unit to grams. */
export function rescaleLoggedAmount(
  previous: { grams: number; amount?: unknown; unit?: unknown },
  nextGrams: number,
): LoggedAmount {
  const logged = loggedAmountOf(previous);
  if (!finitePositive(nextGrams)) return logged;
  if (logged.unit === GRAMS_UNIT) return { amount: roundTo(nextGrams, 2), unit: GRAMS_UNIT };
  const perUnit = gramsPerUnitOf(previous);
  if (!finitePositive(perUnit) || Math.abs(nextGrams - previous.grams) < 1e-6) return logged;
  return { amount: roundTo(nextGrams / perUnit, 3), unit: logged.unit };
}

function roundTo(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Units that read naturally as kitchen fractions ("½ cup", "1½ tbsp", "¼ tsp"). */
const FRACTION_UNITS = new Set(["cup", "tbsp", "tsp"]);

const FRACTIONS: ReadonlyArray<readonly [number, string]> = [
  [1 / 8, "⅛"],
  [1 / 4, "¼"],
  [1 / 3, "⅓"],
  [1 / 2, "½"],
  [2 / 3, "⅔"],
  [3 / 4, "¾"],
];

/** A fraction glyph for the decimal part of `value`, or null when it is not a common kitchen fraction. */
function asKitchenFraction(value: number): string | null {
  const whole = Math.floor(value + 1e-9);
  const frac = value - whole;
  if (frac < 0.005) return String(whole);
  for (const [num, glyph] of FRACTIONS) {
    if (Math.abs(frac - num) < 0.01) return whole > 0 ? `${whole}${glyph}` : glyph;
  }
  return null;
}

function plainNumber(value: number): string {
  if (value >= 100) return String(Math.round(value));
  if (value >= 10) return String(roundTo(value, 1));
  return String(roundTo(value, 2));
}

/** Is this unit a food's own household serving ("container (5.3 oz)", "1 medium")? */
export function isServingLabelUnit(unit: string): boolean {
  return unit !== GRAMS_UNIT && !UNIVERSAL_SHORT_LABELS.includes(unit);
}

/** The number part of a logged amount for display: kitchen fractions for cups and spoons and for counts of a
 *  food's own serving, tidy decimals otherwise. */
export function formatLoggedNumber(amount: number, unit: string): string {
  if (!Number.isFinite(amount) || amount <= 0) return "—";
  if (FRACTION_UNITS.has(unit) || isServingLabelUnit(unit)) {
    const fraction = asKitchenFraction(amount);
    if (fraction) return fraction;
  }
  return plainNumber(amount);
}

/** A serving label that already starts with a count ("1 medium", "1/2 cup (40 g)") is shown as a multiple
 *  of itself ("2 × 1 medium") so a label is never mangled. */
function labelHasLeadingCount(label: string): boolean {
  return /^\s*(\d|[¼½¾⅓⅔⅛])/.test(label);
}

/** How a stored unit is written: millilitres are stored as "ml" and shown as "mL". */
export function unitSymbol(unit: string): string {
  return unit === "ml" ? "mL" : unit;
}

/** "5.5 oz", "½ cup", "2 cups", "1 container (5.3 oz)", "150 g". The unit is always the logged unit. */
export function formatLoggedAmount(logged: LoggedAmount): string {
  const { amount } = logged;
  // A food's own serving is stored as its label printed it and read here, so a damaged label is never shown.
  const unit = isServingLabelUnit(logged.unit) && /[\d|]/.test(logged.unit) ? servingDisplayLabel(logged.unit) : logged.unit;
  const number = formatLoggedNumber(amount, unit);
  if (unit === "cup" && amount > 1 + 1e-9) return t("{number} cups", { number });
  if (isServingLabelUnit(unit) && labelHasLeadingCount(unit)) {
    return Math.abs(amount - 1) < 1e-9 ? unit : t("{number} × {unit}", { number, unit });
  }
  return t("{number} {unit}", { number, unit: unitSymbol(unit) });
}

/** Shorthand: the display amount of a stored row (legacy rows read as grams). */
export function formatRowAmount(row: { grams: number; amount?: unknown; unit?: unknown }): string {
  return formatLoggedAmount(loggedAmountOf(row));
}

/* ------------------------------------------------------------------ picker mapping */

/** Food detail's unit picker uses ids (`__grams__`, `__unit:oz__`, or a serving label). Map a stored unit to it. */
export function pickerValueForUnit(unit: string): string {
  if (unit === GRAMS_UNIT) return GRAMS_UNIT_VALUE;
  const universal = UNIVERSAL_UNITS.find((u) => u.shortLabel === unit);
  return universal ? universal.id : unit;
}

/** The stored unit for a picker id. */
export function unitForPickerValue(value: string): string {
  if (value === GRAMS_UNIT_VALUE) return GRAMS_UNIT;
  const universal = findUniversalUnit(value);
  return universal ? universal.shortLabel : value;
}

/** Grams in one unit for this food: exact for weight, density-calibrated for volume, the food's own serving
 *  weight for a serving label. Null when the food no longer lists that serving. */
export function gramsPerUnitForFood(unit: string, servings: readonly Serving[]): number | null {
  if (unit === GRAMS_UNIT) return 1;
  const resolved = resolveServingUnit(pickerValueForUnit(unit), servings);
  return resolved && resolved.grams > 0 ? resolved.grams : null;
}

/** Grams for a typed amount in a unit, for this food. Null when the unit cannot be resolved. */
export function gramsForLoggedAmount(logged: LoggedAmount, servings: readonly Serving[]): number | null {
  const perUnit = gramsPerUnitForFood(logged.unit, servings);
  return perUnit == null ? null : logged.amount * perUnit;
}

/* ------------------------------------------------------------------ spoken / chat units */

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  g: "g", gram: "g", grams: "g", gr: "g",
  oz: "oz", ounce: "oz", ounces: "oz",
  lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
  ml: "ml", milliliter: "ml", milliliters: "ml", millilitre: "ml", millilitres: "ml",
  "fl oz": "fl oz", "fluid ounce": "fl oz", "fluid ounces": "fl oz",
  tsp: "tsp", teaspoon: "tsp", teaspoons: "tsp",
  tbsp: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp",
  cup: "cup", cups: "cup",
};

/** The stored unit for a unit word from chat, voice or a model ("ounces" -> "oz", "cups" -> "cup", "grams" -> "g").
 *  A food's own serving word ("1 large egg", "slice") is kept as written. */
export function shortUnitFor(unit: string | null | undefined): string {
  const clean = (unit ?? "").trim();
  if (!clean) return "serving";
  return UNIT_ALIASES[clean.toLowerCase().replace(/\.$/, "")] ?? clean;
}

/** `{ amount, unit }` for an item that has a spoken `quantity` and `unit`, ready to spread onto a row. */
export function loggedAmountFromQuantity(quantity: number, unit: string | null | undefined): LoggedAmount | null {
  if (!finitePositive(quantity)) return null;
  return { amount: roundTo(quantity, 3), unit: shortUnitFor(unit) };
}
