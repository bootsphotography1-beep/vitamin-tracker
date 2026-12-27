import { servingQuantity } from "./servingQuantity";
import { NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { CUSTOM_FOOD_UNITS } from "./portionUnits";
import { cookedWeightInvalid, isCookedUnit, parseCookedWeight, type CookedUnit } from "./cookedWeight";
import { netCarbsOf } from "./netCarbs";
import type { CustomFood } from "./storage";
import { msg, t } from "../i18n";

/** Pure model of the custom food form: which rows exist, how they group, how typed text becomes a per-serving record,
 *  validation, and the live total. No React in here so every rule is unit-testable. */

export type MacroDot = "protein" | "carbs" | "fat";

export interface FormRow {
  id: NutrientId;
  label: string;
  /** Display unit ("µg", never "mcg"). */
  unit: string;
  /** Indented under a parent macro row. */
  indent?: boolean;
  dot?: MacroDot;
  /** Computed, shown as read-only text (net carbs). */
  derived?: boolean;
}

/** Micrograms read "µg" on screen. Display only: stored data and nutrients.ts keep "mcg". */
export function displayUnit(unit: string): string {
  return unit.replace(/^mcg/, "µg");
}

function row(id: NutrientId, extra: Partial<FormRow> = {}): FormRow {
  const def = NUTRIENT_MAP[id];
  return { id, label: def.label, unit: displayUnit(def.unit), ...extra };
}

/** Energy and macros card, top to bottom. Override labels are msg()-marked so the extractor
 *  collects them; screens show every row label through t(row.label). */
export const MACRO_ROWS: FormRow[] = [
  row("energy"),
  row("protein", { dot: "protein" }),
  row("carbohydrates", { label: msg("Total carbs"), dot: "carbs" }),
  row("fiber", { indent: true }),
  row("sugar", { indent: true }),
  row("netCarbs", { indent: true, derived: true }),
  row("totalFat", { label: msg("Total fat"), dot: "fat" }),
  row("saturatedFat", { label: msg("Saturated"), indent: true }),
  row("monounsaturatedFat", { label: msg("Monounsaturated"), indent: true }),
  row("polyunsaturatedFat", { label: msg("Polyunsaturated"), indent: true }),
  row("transFat", { label: msg("Trans"), indent: true }),
  row("cholesterol"),
  row("sodium"),
];

const inMacros = new Set<NutrientId>(MACRO_ROWS.map((r) => r.id));

export const VITAMIN_ROWS: FormRow[] = NUTRIENTS.filter((n) => n.category === "vitamins").map((n) => row(n.id));
/** Every mineral except sodium, which lives in the macros card. */
export const MINERAL_ROWS: FormRow[] = NUTRIENTS.filter((n) => n.category === "minerals" && !inMacros.has(n.id)).map((n) => row(n.id));
export const OTHER_ROWS: FormRow[] = NUTRIENTS.filter((n) => n.category === "other").map((n) => row(n.id));

/** Every row with an editable value (net carbs is derived and never typed or stored from input). */
export const EDITABLE_IDS: NutrientId[] = [...MACRO_ROWS, ...VITAMIN_ROWS, ...MINERAL_ROWS, ...OTHER_ROWS]
  .filter((r) => !r.derived)
  .map((r) => r.id);

/** Typed text to a number. Blank, non-numeric and negative are all "not entered" (null). */
export function parseAmount(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === "") return null;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0) return null;
  return v;
}

/** How many of these rows hold a usable value. */
export function countFilled(rows: FormRow[], values: Record<string, string | undefined>): number {
  return rows.filter((r) => parseAmount(values[r.id]) !== null).length;
}

/** Net carbs for display: null (shown as an em dash) when total carbs is blank. */
export function liveNetCarbs(values: Record<string, string | undefined>): number | null {
  return netCarbsOf(parseAmount(values.carbohydrates), parseAmount(values.fiber));
}

export interface LiveTotal {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

/** Display-only total card. Blank reads as 0 here; stored data keeps blank as unknown. */
export function liveTotal(values: Record<string, string | undefined>): LiveTotal {
  const n = (id: string) => parseAmount(values[id]) ?? 0;
  return { kcal: n("energy"), protein: n("protein"), carbs: n("carbohydrates"), fat: n("totalFat") };
}

export function formatAmount(v: number): string {
  return String(Math.round(v * 10) / 10);
}

/** Typed values to the stored per-serving record. Blank = not stored. netCarbs is stored when carbs was entered. */
export function parsePerServing(values: Record<string, string | undefined>): CustomFood["perServing"] {
  const perServing: CustomFood["perServing"] = {};
  for (const id of EDITABLE_IDS) {
    const v = parseAmount(values[id]);
    if (v !== null) perServing[id] = v;
  }
  const net = liveNetCarbs(values);
  if (net !== null) perServing.netCarbs = net;
  return perServing;
}

export type FormErrorKey = "name" | "serving" | "cookedWeight" | "saturatedFat";
export type FormErrors = Partial<Record<FormErrorKey, string>>;

export const ERR_NAME = msg("Give this food a name.");
export const ERR_SERVING = msg("Enter an amount greater than 0.");
export const ERR_SERVING_MIN = msg("Enter an amount of at least 0.01 g.");
export const ERR_SATURATED = msg("Saturated fat can’t be more than total fat.");

export const ERR_COOKED = msg("Enter a cooked weight greater than 0, or leave it blank.");
export const ERR_COOKED_DENSITY = msg("That cooked weight works out to {rounded} kcal per 100 g, which is not possible. Check the cooked weight.");

export interface FormInput {
  name: string;
  servingGrams: string;
  servingUnitId?: string;
  cookedWeight?: string;
  cookedUnit?: string;
  values: Record<string, string | undefined>;
}

export function servingUnitOf(unitId: string | undefined) {
  return CUSTOM_FOOD_UNITS.find((u) => u.id === (unitId ?? "g")) ?? CUSTOM_FOOD_UNITS[0];
}

/** The cooked field's unit: the one chosen, else ounces for a serving weighed in ounces or pounds. */
export function cookedUnitOfDraft(draft: Pick<FormInput, "cookedUnit" | "servingUnitId">): CookedUnit {
  if (isCookedUnit(draft.cookedUnit)) return draft.cookedUnit;
  return draft.servingUnitId === "oz" || draft.servingUnitId === "lb" ? "oz" : "g";
}

export function cookedWeightOf(draft: Pick<FormInput, "cookedWeight" | "cookedUnit" | "servingUnitId">) {
  return parseCookedWeight(draft.cookedWeight, cookedUnitOfDraft(draft));
}

/** Serving amount in grams (rounded to 2 places), 0 when the amount is unusable. */
export function servingGramsOf(draft: Pick<FormInput, "servingGrams" | "servingUnitId">): number {
  const input = servingQuantity(draft.servingGrams);
  if (!Number.isFinite(input) || input <= 0) return 0;
  return Math.round(input * servingUnitOf(draft.servingUnitId).gramsPerUnit * 100) / 100;
}

export function validateForm(draft: FormInput): FormErrors {
  const errs: FormErrors = {};
  if (!draft.name.trim()) errs.name = t(ERR_NAME);
  const servingInput = servingQuantity(draft.servingGrams);
  if (!draft.servingGrams.trim() || !Number.isFinite(servingInput) || servingInput <= 0) errs.serving = t(ERR_SERVING);
  else if (servingGramsOf(draft) <= 0) errs.serving = t(ERR_SERVING_MIN);
  if (cookedWeightInvalid(draft.cookedWeight, cookedUnitOfDraft(draft))) errs.cookedWeight = t(ERR_COOKED);
  const sat = parseAmount(draft.values.saturatedFat);
  const fat = parseAmount(draft.values.totalFat);
  if (sat !== null && fat !== null && sat > fat) errs.saturatedFat = t(ERR_SATURATED);
  return errs;
}

export function errorSummary(count: number): string | null {
  if (count <= 0) return null;
  return t("{count, plural, one {# field needs attention before you can save.} other {# fields need attention before you can save.}}", { count });
}
