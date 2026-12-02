import { NUTRIENT_MAP, type NutrientId, type Unit } from "../data/nutrients";
import { percentOfDailyValue, type NutrientTotal } from "./nutrition";

export function formatNumber(v: number, unit: Unit): string {
  switch (unit) {
    case "kcal":
      return String(Math.round(v));
    case "g":
      return v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
    case "mg":
      return v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
    case "mcg":
    case "mcg DFE":
    case "mcg RAE":
      return String(Math.round(v * 10) / 10);
  }
}

export function formatNutrient(total: NutrientTotal): string {
  if (total.sum == null) return "—";
  return formatNumber(total.sum, total.unit);
}

export function withUnit(total: NutrientTotal): string {
  return total.sum == null ? "—" : `${formatNumber(total.sum, total.unit)} ${total.unit}`;
}

/** Rounding-safe thousands separator like the design ("1,300 mg"). */
export function groupThousands(n: number): string {
  return n.toLocaleString("en-US");
}

/** "234 / 1,300 mg" style heading value. */
export function headValue(total: NutrientTotal): string {
  const dv = NUTRIENT_MAP[total.id].dailyValue;
  if (total.sum == null) return "Incomplete data";
  const base = dv == null
    ? `${formatNumber(total.sum, total.unit)} ${total.unit}`
    : `${formatNumber(total.sum, total.unit)} / ${groupThousands(dv)} ${total.unit}`;
  if (!total.complete) return `${base} · Partial data`;
  return base;
}

/** Coverage label for a nutrient total: unknown vs partial vs complete. */
export function coverageLabel(total: NutrientTotal): string | null {
  if (total.sum == null) return "Incomplete data";
  if (!total.complete) return "Partial data";
  return null;
}

export function pctLabel(total: NutrientTotal): string | null {
  const pct = percentOfDailyValue(total);
  return pct == null ? null : `${Math.round(pct)}%`;
}

export function foodSourceLine(f: { source: string; fdcId?: number }): string {
  return f.source === "usda" ? "USDA" : "Nutrition label";
}

export function sourceUrl(f: { source: string; fdcId?: number }): string | null {
  return f.source === "usda" && f.fdcId
    ? `https://fdc.nal.usda.gov/food-details/${f.fdcId}/nutrients`
    : null;
}

export function nutrientLabel(id: NutrientId): string {
  return NUTRIENT_MAP[id].label;
}
