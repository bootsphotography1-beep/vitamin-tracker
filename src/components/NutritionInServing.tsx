import { useId } from "react";
import type { NutrientId } from "../data/nutrients";
import { NUTRIENT_MAP } from "../data/nutrients";
import { formatAmount, formatAmountWithUnit, EM_DASH } from "./macroTotalsModel";
import {
  deviceLabelRegion,
  kcalToKj,
  sodiumMgToSaltG,
  availableCarbsG,
  type LabelRegion,
} from "../lib/labelRegion";
import "../styles/nutrition-in-serving.css";

type Row = { id: NutrientId; label: string; unit: "g" | "mg"; child?: boolean; dot?: "carbs" | "fat" };

/** Order and indentation follow the approved food-detail design (frame 07). */
export const NUTRITION_IN_SERVING_ROWS: ReadonlyArray<Row> = [
  { id: "totalFat", label: "Total fat", unit: "g", dot: "fat" },
  { id: "saturatedFat", label: "Saturated", unit: "g", child: true },
  { id: "monounsaturatedFat", label: "Monounsaturated", unit: "g", child: true },
  { id: "polyunsaturatedFat", label: "Polyunsaturated", unit: "g", child: true },
  { id: "transFat", label: "Trans", unit: "g", child: true },
  { id: "carbohydrates", label: "Total carbs", unit: "g", dot: "carbs" },
  { id: "fiber", label: "Fiber", unit: "g", child: true },
  { id: "sugar", label: "Sugar", unit: "g", child: true },
  { id: "netCarbs", label: "Net carbs", unit: "g", child: true },
  { id: "cholesterol", label: "Cholesterol", unit: "mg" },
  { id: "sodium", label: "Sodium", unit: "mg" },
];

type Scaled = Partial<Record<NutrientId, number | null>>;

export interface NutritionInServingProps {
  /** Per-serving amounts (already scaled from per-100 g by the caller). */
  scaled: Scaled;
  /** Per-100 g amounts. When provided, the full regional label renders;
   *  without it the compact serving-only card renders (legacy behaviour). */
  per100g?: Scaled;
  /** Label region. Defaults to the device locale. */
  region?: LabelRegion;
  supplement?: boolean;
}

/** %DV for a nutrient against its FDA Daily Value. null when no DV exists. */
function percentDV(id: NutrientId, value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const dv = NUTRIENT_MAP[id]?.dailyValue;
  if (dv == null || dv <= 0) return null;
  return Math.round((value / dv) * 100);
}

function dvText(pct: number | null): string {
  return pct == null ? "" : `${pct}%`;
}

/* ------------------------------------------------------------------ *
 * Regional label row builders. Each returns the rows for one region's
 * label format. Values are [per100g, perServing] where the region
 * uses a dual column; single-column regions ignore the first.
 * ------------------------------------------------------------------ */

interface LabelCell {
  /** Formatted amount with unit, or em dash. */
  text: string;
  /** %DV text like "15%", or null. */
  dv?: string | null;
}

interface LabelRow {
  key: string;
  label: string;
  labelFr?: string;
  child?: boolean;
  dot?: "carbs" | "fat";
  per100g: LabelCell;
  serving: LabelCell;
}

function cell(value: number | null | undefined, unit: string, dvId?: NutrientId): LabelCell {
  const v = value ?? null;
  return {
    text: formatAmountWithUnit(v, unit),
    dv: dvId ? dvText(percentDV(dvId, v)) : null,
  };
}

function energyCell(kcal: number | null | undefined, showKj: boolean): LabelCell {
  if (kcal == null || !Number.isFinite(kcal)) return { text: EM_DASH };
  if (!showKj) return { text: `${formatAmount(kcal, "kcal")} kcal` };
  const kj = kcalToKj(kcal);
  return { text: `${formatAmount(kj, "kJ")} kJ / ${formatAmount(kcal, "kcal")} kcal` };
}

function buildUsRows(scaled: Scaled, per100g: Scaled): LabelRow[] {
  const s = (id: NutrientId) => scaled[id] ?? null;
  const rows: LabelRow[] = [
    { key: "energy", label: "Calories", per100g: energyCell(per100g.energy, false), serving: energyCell(s("energy"), false) },
    { key: "protein", label: "Protein", per100g: cell(per100g.protein, "g", "protein"), serving: cell(s("protein"), "g", "protein") },
    { key: "totalFat", label: "Total fat", dot: "fat", per100g: cell(per100g.totalFat, "g", "totalFat"), serving: cell(s("totalFat"), "g", "totalFat") },
    { key: "saturatedFat", label: "Saturated fat", child: true, per100g: cell(per100g.saturatedFat, "g", "saturatedFat"), serving: cell(s("saturatedFat"), "g", "saturatedFat") },
    { key: "transFat", label: "Trans fat", child: true, per100g: cell(per100g.transFat, "g"), serving: cell(s("transFat"), "g") },
    { key: "cholesterol", label: "Cholesterol", per100g: cell(per100g.cholesterol, "mg", "cholesterol"), serving: cell(s("cholesterol"), "mg", "cholesterol") },
    { key: "sodium", label: "Sodium", per100g: cell(per100g.sodium, "mg", "sodium"), serving: cell(s("sodium"), "mg", "sodium") },
    { key: "carbohydrates", label: "Total carbohydrate", dot: "carbs", per100g: cell(per100g.carbohydrates, "g", "carbohydrates"), serving: cell(s("carbohydrates"), "g", "carbohydrates") },
    { key: "fiber", label: "Dietary fiber", child: true, per100g: cell(per100g.fiber, "g", "fiber"), serving: cell(s("fiber"), "g", "fiber") },
    { key: "sugar", label: "Total sugars", child: true, per100g: cell(per100g.sugar, "g"), serving: cell(s("sugar"), "g") },
  ];
  return rows;
}

function buildCaRows(scaled: Scaled, per100g: Scaled): LabelRow[] {
  const s = (id: NutrientId) => scaled[id] ?? null;
  return [
    { key: "energy", label: "Calories", labelFr: "Calories", per100g: energyCell(per100g.energy, false), serving: energyCell(s("energy"), false) },
    { key: "protein", label: "Protein", labelFr: "Protéines", per100g: cell(per100g.protein, "g", "protein"), serving: cell(s("protein"), "g", "protein") },
    { key: "totalFat", label: "Fat", labelFr: "Lipides", dot: "fat", per100g: cell(per100g.totalFat, "g", "totalFat"), serving: cell(s("totalFat"), "g", "totalFat") },
    { key: "saturatedFat", label: "Saturated", labelFr: "Saturés", child: true, per100g: cell(per100g.saturatedFat, "g", "saturatedFat"), serving: cell(s("saturatedFat"), "g", "saturatedFat") },
    { key: "transFat", label: "Trans", labelFr: "Trans", child: true, per100g: cell(per100g.transFat, "g"), serving: cell(s("transFat"), "g") },
    { key: "cholesterol", label: "Cholesterol", labelFr: "Cholestérol", per100g: cell(per100g.cholesterol, "mg", "cholesterol"), serving: cell(s("cholesterol"), "mg", "cholesterol") },
    { key: "sodium", label: "Sodium", labelFr: "Sodium", per100g: cell(per100g.sodium, "mg", "sodium"), serving: cell(s("sodium"), "mg", "sodium") },
    { key: "carbohydrates", label: "Carbohydrate", labelFr: "Glucides", dot: "carbs", per100g: cell(per100g.carbohydrates, "g", "carbohydrates"), serving: cell(s("carbohydrates"), "g", "carbohydrates") },
    { key: "fiber", label: "Fibre", labelFr: "Fibres", child: true, per100g: cell(per100g.fiber, "g", "fiber"), serving: cell(s("fiber"), "g", "fiber") },
    { key: "sugar", label: "Sugars", labelFr: "Sucres", child: true, per100g: cell(per100g.sugar, "g", "sugar"), serving: cell(s("sugar"), "g", "sugar") },
  ];
}

function buildEuRows(scaled: Scaled, per100g: Scaled): LabelRow[] {
  const s = (id: NutrientId) => scaled[id] ?? null;
  const p = (id: NutrientId) => per100g[id] ?? null;
  const availServing = availableCarbsG(s("carbohydrates"), s("fiber"));
  const availPer100 = availableCarbsG(p("carbohydrates"), p("fiber"));
  const saltServing = s("sodium") != null ? sodiumMgToSaltG(s("sodium")!) : null;
  const saltPer100 = p("sodium") != null ? sodiumMgToSaltG(p("sodium")!) : null;
  return [
    { key: "energy", label: "Energy", per100g: energyCell(p("energy"), true), serving: energyCell(s("energy"), true) },
    { key: "totalFat", label: "Fat", dot: "fat", per100g: cell(p("totalFat"), "g"), serving: cell(s("totalFat"), "g") },
    { key: "saturatedFat", label: "of which saturates", child: true, per100g: cell(p("saturatedFat"), "g"), serving: cell(s("saturatedFat"), "g") },
    { key: "carbohydrates", label: "Carbohydrate", dot: "carbs", per100g: cell(availPer100, "g"), serving: cell(availServing, "g") },
    { key: "sugar", label: "of which sugars", child: true, per100g: cell(p("sugar"), "g"), serving: cell(s("sugar"), "g") },
    { key: "fiber", label: "Fibre", per100g: cell(p("fiber"), "g"), serving: cell(s("fiber"), "g") },
    { key: "protein", label: "Protein", per100g: cell(p("protein"), "g"), serving: cell(s("protein"), "g") },
    { key: "salt", label: "Salt", per100g: cell(saltPer100, "g"), serving: cell(saltServing, "g") },
  ];
}

function buildAuRows(scaled: Scaled, per100g: Scaled): LabelRow[] {
  const s = (id: NutrientId) => scaled[id] ?? null;
  const p = (id: NutrientId) => per100g[id] ?? null;
  const availServing = availableCarbsG(s("carbohydrates"), s("fiber"));
  const availPer100 = availableCarbsG(p("carbohydrates"), p("fiber"));
  return [
    { key: "energy", label: "Energy", per100g: energyCell(p("energy"), true), serving: energyCell(s("energy"), true) },
    { key: "protein", label: "Protein", per100g: cell(p("protein"), "g"), serving: cell(s("protein"), "g") },
    { key: "totalFat", label: "Fat, total", dot: "fat", per100g: cell(p("totalFat"), "g"), serving: cell(s("totalFat"), "g") },
    { key: "saturatedFat", label: "Saturated", child: true, per100g: cell(p("saturatedFat"), "g"), serving: cell(s("saturatedFat"), "g") },
    { key: "carbohydrates", label: "Carbohydrate (available)", dot: "carbs", per100g: cell(availPer100, "g"), serving: cell(availServing, "g") },
    { key: "sugar", label: "Sugars", child: true, per100g: cell(p("sugar"), "g"), serving: cell(s("sugar"), "g") },
    { key: "fiber", label: "Dietary fibre", per100g: cell(p("fiber"), "g"), serving: cell(s("fiber"), "g") },
    { key: "sodium", label: "Sodium", per100g: cell(p("sodium"), "mg"), serving: cell(s("sodium"), "mg") },
  ];
}

const REGION_ROW_BUILDERS: Record<LabelRegion, (scaled: Scaled, per100g: Scaled) => LabelRow[]> = {
  US: buildUsRows,
  CA: buildCaRows,
  EU: buildEuRows,
  AU: buildAuRows,
};

/** The fat breakdown, sugar, net carbs, cholesterol and sodium for the scaled
 *  serving. An unknown amount reads "—"; only a known 0 reads "0 g".
 *
 *  When `per100g` is provided the full regional label renders (dual-column
 *  per-100 g / per-serving for EU and AU, %DV for US and CA). Without it the
 *  compact serving-only card renders, preserving the original behaviour. */
export function NutritionInServing({ scaled, per100g, region, supplement }: NutritionInServingProps) {
  const headingId = useId();
  const resolvedRegion = region ?? deviceLabelRegion();

  // Compact legacy card: no per100g means no regional label.
  if (per100g == null) {
    return (
      <section className="nis" aria-labelledby={headingId} data-testid="nutrition-in-serving">
        <p className="nis-label" id={headingId}>Nutrition in this serving</p>
        <ul className="nis-card" role="list">
          {NUTRITION_IN_SERVING_ROWS.map((row) => {
            const value = scaled[row.id];
            return (
              <li
                key={row.id}
                className={`nis-row${row.child ? " is-child" : ""}`}
                data-testid={`nis-${row.id}`}
              >
                {row.dot ? <span className="nis-dot" data-macro={row.dot} aria-hidden="true" /> : null}
                <span className="nis-name">{row.label}</span>{" "}
                <span className="nis-value">{formatAmountWithUnit(value ?? null, row.unit)}</span>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  // Full regional label.
  const rows = REGION_ROW_BUILDERS[resolvedRegion](scaled, per100g)
    .filter(row => !supplement || row.serving.text !== EM_DASH);
  const title = supplement
    ? { US: "Supplement Facts", CA: "Medicinal ingredients / Ingrédients médicinaux", EU: "Food supplement", AU: "Supplement information" }[resolvedRegion]
    : { US: "Nutrition Facts", CA: "Nutrition Facts / Valeur nutritive", EU: "Nutrition information", AU: "Nutrition Information Panel" }[resolvedRegion];
  const dualColumn = resolvedRegion === "EU" || resolvedRegion === "AU";
  const bilingual = resolvedRegion === "CA";
  if (bilingual) {
    for (const row of rows) {
      // CFIA sugars DV is 100 g. Saturates and trans fats share one 20 g DV.
      if (row.key === "sugar") row.serving.dv = scaled.sugar == null ? null : dvText(Math.round(scaled.sugar));
      if (row.key === "saturatedFat") row.serving.dv = scaled.saturatedFat == null || scaled.transFat == null
        ? null : dvText(Math.round((scaled.saturatedFat + scaled.transFat) * 5));
      if (["protein", "cholesterol", "carbohydrates"].includes(row.key)) row.serving.dv = null;
    }
  }
  for (const key of Object.keys({ ...per100g, ...scaled }) as NutrientId[]) {
    if ((per100g[key] == null && scaled[key] == null) || !Object.hasOwn(NUTRIENT_MAP, key) || key === "netCarbs" ||
      rows.some(r => r.key === key || (key === "sodium" && r.key === "salt"))) continue;
    const { label, unit } = NUTRIENT_MAP[key];
    const serving = cell(scaled[key], unit, dualColumn ? undefined : key);
    if (supplement && key === "vitaminD" && scaled[key] != null) serving.text += ` (${formatAmount(scaled[key] * 40, "IU")} IU)`;
    rows.push({ key, label, serving, per100g: cell(per100g[key], unit) });
  }

  return (
    <section
      className={`nis nis-region-${resolvedRegion.toLowerCase()}${dualColumn ? " nis-dual" : ""}`}
      aria-labelledby={headingId}
      data-testid="nutrition-in-serving"
      data-region={resolvedRegion}
    >
      <p className="nis-label" id={headingId}>
        {title}{!dualColumn ? (bilingual ? " ? % DV / % VQ" : " ? % DV") : ""}
      </p>
      {dualColumn ? (
        <div className="nis-dual-head" aria-hidden="true">
          <span className="nis-dual-head-label" />
          <span className="nis-dual-head-col">Per 100 g</span>
          <span className="nis-dual-head-col">Per serving</span>
        </div>
      ) : null}
      <ul className="nis-card" role="list">
        {rows.map((row) => (
          <li
            key={row.key}
            className={`nis-row${row.child ? " is-child" : ""}${dualColumn ? " nis-row-dual" : ""}`}
            data-testid={`nis-${row.key}`}
          >
            {row.dot ? <span className="nis-dot" data-macro={row.dot} aria-hidden="true" /> : null}
            <span className="nis-name">
              {row.label}
              {bilingual && row.labelFr ? <span className="nis-name-fr" lang="fr"> / {row.labelFr}</span> : null}
            </span>
            {dualColumn ? (
              <>
                <span className="nis-value nis-value-per100" data-testid={`nis-${row.key}-per100`}>
                  {row.per100g.text}
                  {row.per100g.dv ? <span className="nis-dv"> {row.per100g.dv}</span> : null}
                </span>
                <span className="nis-value nis-value-serving" data-testid={`nis-${row.key}-serving`}>
                  {row.serving.text}
                  {row.serving.dv ? <span className="nis-dv"> {row.serving.dv}</span> : null}
                </span>
              </>
            ) : (
              <span className="nis-value">
                {row.serving.text}
                {row.serving.dv ? <span className="nis-dv" data-testid={`nis-${row.key}-dv`}> {row.serving.dv}</span> : null}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
