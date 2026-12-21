/**
 * Supplements as diary rows.
 *
 * A logged supplement is an ordinary DiaryEntry whose `foodId` is `supp-<catalog id>` (or `supp-n-<nutrient>` /
 * `supp-other` for a manual entry). The food behind that id is built from the catalog, so every total, ring,
 * trend, low-nutrient check, export and sync that resolves foods through `getFoodResolver` counts it, and a
 * synced row arrives on another device with its nutrients (the per-100 g snapshot travels with it).
 *
 * The row lives in the "snacks" slot: the server accepts only the four default meals or a uuid, and snacks is
 * the slot nothing else reads as a meal milestone (dinner closes the day, breakfast/lunch/dinner feed streaks).
 * The phone's Today screen lifts supplement rows out of the meals into their own Supplements group.
 */

import { NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../../data/nutrients";
import { formatNumber, lowerInSentence, t } from "../../i18n";
import type { Food } from "../../data/foodTypes";
import type { DiaryEntry } from "../storage";
import type { MealId } from "../diaryMeals";
import { supplementDef, type Strength, type SupplementDef } from "./catalog";
import {
  basisToStrength,
  canonicalUnitOf,
  countLabel,
  countWord,
  doseToBasis,
  isCountUnit,
  isFreeform,
  manualNutrientDef,
  MANUAL_NUTRIENTS,
  ML_UNIT,
  OTHER_SUPPLEMENT_DEF,
  OTHER_SUPPLEMENT_ID,
  strengthUnitsFor,
  unitFor,
  type DoseFailure,
} from "./units";

export const SUPPLEMENT_FOOD_PREFIX = "supp-";
/** The meal slot supplement rows are stored in (see the file comment). */
export const SUPPLEMENT_MEAL: MealId = "snacks";
const MANUAL_NUTRIENT_PREFIX = "n-";

export function supplementFoodId(def: SupplementDef): string {
  return `${SUPPLEMENT_FOOD_PREFIX}${def.id}`;
}

export function isSupplementFoodId(foodId: string | null | undefined): boolean {
  return typeof foodId === "string" && foodId.startsWith(SUPPLEMENT_FOOD_PREFIX);
}

/** Is this diary row a logged supplement? */
export function isSupplementEntry(entry: { foodId?: string | null } | null | undefined): boolean {
  return isSupplementFoodId(entry?.foodId);
}

/** The catalog (or manual) supplement behind a `supp-…` food id. */
export function supplementDefForFoodId(foodId: string): SupplementDef | undefined {
  if (!isSupplementFoodId(foodId)) return undefined;
  const id = foodId.slice(SUPPLEMENT_FOOD_PREFIX.length);
  if (id === OTHER_SUPPLEMENT_ID) return OTHER_SUPPLEMENT_DEF;
  if (id.startsWith(MANUAL_NUTRIENT_PREFIX)) {
    const nutrient = id.slice(MANUAL_NUTRIENT_PREFIX.length) as NutrientId;
    return MANUAL_NUTRIENTS.includes(nutrient) ? manualNutrientDef(nutrient) : undefined;
  }
  return supplementDef(id);
}

const FOOD_CACHE = new Map<string, Food>();

/** Per 100 basis units, every nutrient explicit: what a Supplement Facts panel does not list is 0, so a logged
 *  supplement never makes the day's other nutrients read as "partial data". */
function per100Of(def: SupplementDef): Food["per100g"] {
  const per100: Food["per100g"] = {};
  for (const n of NUTRIENTS) per100[n.id] = 0;
  if (def.kind === "nutrient") {
    per100[def.nutrient] = 100;
  } else {
    for (const [id, value] of Object.entries(def.perServing) as Array<[NutrientId, number]>) {
      if (typeof value === "number" && Number.isFinite(value)) per100[id] = Math.round(value * 100 * 1e6) / 1e6;
    }
  }
  return per100;
}

/** The Food a `supp-…` id resolves to: name, explicit per-basis nutrients, and one serving for screens that
 *  list servings. `description` says "Dietary supplement" so the buddy's earning rule (food counts fully,
 *  supplements at most half of a target) recognises it. */
export function getSupplementFood(foodId: string): Food | undefined {
  const cached = FOOD_CACHE.get(foodId);
  if (cached) return cached;
  const def = supplementDefForFoodId(foodId);
  if (!def) return undefined;
  const serving = def.kind === "nutrient"
    ? (() => {
        const result = doseToBasis(def, { amount: 1, unit: def.form, strength: def.strength });
        return result.ok ? [{ label: `1 ${countWord(def.form, 1)}`, grams: result.basis }] : [];
      })()
    : [{ label: `1 ${isCountUnit(def.form) ? countWord(def.form, 1) : def.form}`, grams: 1 }];
  const food: Food = {
    id: foodId,
    name: def.name,
    source: "label",
    description: `Dietary supplement${def.detail ? ` · ${def.detail}` : ""}`,
    ...(def.detail ? { qualifier: def.detail } : {}),
    per100g: per100Of(def),
    servings: serving,
  };
  FOOD_CACHE.set(foodId, food);
  return food;
}

/* ------------------------------------------------------------------ drafts and rows */

/** What the Log Supplement sheet edits. */
export interface SupplementDraft {
  def: SupplementDef;
  /** The row's name: the catalog name, or what the person typed for a manual entry. */
  name: string;
  amount: number;
  unit: string;
  /** For a count or mL dose of a nutrient supplement: what one unit holds. */
  strength: Strength | null;
}

export interface BuildEntryOptions {
  id?: string;
  date: string;
  addedAt: number;
  /** When the dose cannot convert (mL without a strength), log the row anyway as a supplement that adds no
   *  nutrients instead of failing. */
  withoutNutrients?: boolean;
}

export type BuildEntryResult = { ok: true; entry: DiaryEntry; countsNutrients: boolean } | { ok: false; reason: DoseFailure | "name" };

function newEntryId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `supp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A diary row for a draft. The unit is kept exactly as chosen; `grams` carries the nutrition basis. */
export function buildSupplementEntry(draft: SupplementDraft, options: BuildEntryOptions): BuildEntryResult {
  const name = draft.name.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) return { ok: false, reason: "name" };
  const result = doseToBasis(draft.def, { amount: draft.amount, unit: draft.unit, strength: draft.strength });
  let foodId = supplementFoodId(draft.def);
  let grams: number;
  let countsNutrients = true;
  if (result.ok) {
    grams = result.basis;
    countsNutrients = !isFreeform(draft.def);
  } else if (result.reason === "strength" && options.withoutNutrients && draft.amount > 0 && Number.isFinite(draft.amount)) {
    foodId = supplementFoodId(OTHER_SUPPLEMENT_DEF);
    grams = draft.amount;
    countsNutrients = false;
  } else {
    return { ok: false, reason: result.reason };
  }
  return {
    ok: true,
    countsNutrients,
    entry: {
      id: options.id ?? newEntryId(),
      date: options.date,
      foodId,
      grams,
      amount: draft.amount,
      unit: draft.unit,
      name,
      meal: SUPPLEMENT_MEAL,
      addedAt: options.addedAt,
    },
  };
}

/** The draft a logged row opens with: its supplement, amount, unit, and (for a counted dose) the strength of one
 *  unit read back from the row's own basis, in the unit the catalog writes it in. */
export function draftFromEntry(entry: Pick<DiaryEntry, "foodId" | "name" | "grams" | "amount" | "unit">): SupplementDraft | null {
  const def = supplementDefForFoodId(entry.foodId);
  if (!def) return null;
  const amount = typeof entry.amount === "number" && entry.amount > 0 ? entry.amount : entry.grams;
  const unit = typeof entry.unit === "string" && unitFor(def, entry.unit) ? entry.unit : defaultUnitForBasis(def);
  let strength: Strength | null = null;
  const unitDef = unitFor(def, unit);
  if (def.kind === "nutrient" && unitDef && unitDef.factor === null && amount > 0) {
    const preferred = def.strength.unit;
    const units = strengthUnitsFor(def);
    const strengthUnit = units.some((u) => u.id === preferred) ? preferred : units[0]?.id;
    strength = strengthUnit ? basisToStrength(def, entry.grams / amount, strengthUnit) : null;
  }
  return { def, name: entry.name, amount: unit === entry.unit ? amount : entry.grams, unit, strength };
}

/** A row synced from another device arrives with only its basis (units do not sync): read it in the basis unit. */
function defaultUnitForBasis(def: SupplementDef): string {
  if (def.kind === "nutrient") {
    const canonical = canonicalUnitOf(def.nutrient);
    return canonical === "mcg RAE" || canonical === "mcg DFE" ? canonical : canonical === "mg" ? "mg" : "mcg";
  }
  return def.form;
}

/* ------------------------------------------------------------------ display */

function tidy(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3;
  const f = 10 ** digits;
  const rounded = Math.round(value * f) / f;
  return formatNumber(rounded, { maximumFractionDigits: digits });
}

/** "5,000 IU", "2 softgels", "1 capsule", "5 mL", "400 mg magnesium glycinate". The logged unit, never converted. */
export function formatSupplementDose(amount: number, unit: string): string {
  const number = tidy(amount);
  if (isCountUnit(unit)) return `${number} ${countLabel(unit, amount)}`;
  if (unit === ML_UNIT) return `${number} mL`;
  if (unit === "IU natural" || unit === "IU synthetic") return `${number} IU`;
  return `${number} ${unit}`;
}

/** The logged dose of a supplement row. A row from another device (synced as `grams` only, unit "g") reads in
 *  the supplement's basis unit instead of pretending to be grams. */
export function supplementRowDose(entry: Pick<DiaryEntry, "foodId" | "grams" | "amount" | "unit">): string {
  const def = supplementDefForFoodId(entry.foodId);
  const hasUnit = typeof entry.unit === "string" && entry.unit.length > 0 && typeof entry.amount === "number" && entry.amount > 0;
  if (def && hasUnit && unitFor(def, entry.unit as string)) return formatSupplementDose(entry.amount as number, entry.unit as string);
  if (def) return formatSupplementDose(entry.grams, defaultUnitForBasis(def));
  return hasUnit ? formatSupplementDose(entry.amount as number, entry.unit as string) : formatSupplementDose(entry.grams, "g");
}

export interface NutrientAdded {
  id: NutrientId;
  label: string;
  amount: number;
  unit: string;
  /** Percent of the general FDA Daily Value, when there is one. */
  dvPct: number | null;
}

/** What a basis adds to the day's totals, largest share of the Daily Value first. Energy and macros are
 *  listed after the micronutrients. */
export function nutrientsAdded(def: SupplementDef, basis: number): NutrientAdded[] {
  if (!(basis > 0) || isFreeform(def)) return [];
  const amounts: Array<[NutrientId, number]> = def.kind === "nutrient"
    ? [[def.nutrient, basis]]
    : (Object.entries(def.perServing) as Array<[NutrientId, number]>).map(([id, value]) => [id, value * basis]);
  const out = amounts
    .filter(([, amount]) => amount > 0)
    .map(([id, amount]) => {
      const n = NUTRIENT_MAP[id];
      const dvPct = n.dailyValue ? Math.round((amount / n.dailyValue) * 100) : null;
      return { id, label: n.label, amount, unit: n.unit, dvPct };
    });
  const micro = (n: NutrientAdded) => NUTRIENT_MAP[n.id].category === "vitamins" || NUTRIENT_MAP[n.id].category === "minerals" || n.id === "choline";
  return out.sort((a, b) => Number(micro(b)) - Number(micro(a)) || (b.dvPct ?? -1) - (a.dvPct ?? -1));
}

/** "50 mcg vitamin D", "1,350 mcg RAE vitamin A + 3 more". */
export function formatNutrientsAdded(added: readonly NutrientAdded[], max = 1): string | null {
  if (added.length === 0) return null;
  const shown = added.slice(0, max).map((n) =>
    t("{amount} {unit} {label}", { amount: tidy(n.amount), unit: n.unit, label: lowerInSentence(t(n.label)) }));
  const rest = added.length - shown.length;
  return rest > 0 ? t("{list} + {count} more", { list: shown.join(", "), count: rest }) : shown.join(", ");
}

/** The line under a logged supplement row: what it added, or that it adds nothing tracked. */
export function supplementRowDetail(entry: Pick<DiaryEntry, "foodId" | "grams">): string {
  const def = supplementDefForFoodId(entry.foodId);
  if (!def || isFreeform(def)) return t("Not counted in nutrients");
  const added = nutrientsAdded(def, entry.grams);
  return formatNutrientsAdded(added, 1) ?? t("No tracked nutrients");
}
