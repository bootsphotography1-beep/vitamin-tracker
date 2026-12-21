import { useId } from "react";
import { t, useLocale, useT } from "../i18n";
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
  { id: "totalFat", get label() { return t("Total fat"); }, unit: "g", dot: "fat" },
  { id: "saturatedFat", get label() { return t("Saturated"); }, unit: "g", child: true },
  { id: "monounsaturatedFat", get label() { return t("Monounsaturated"); }, unit: "g", child: true },
  { id: "polyunsaturatedFat", get label() { return t("Polyunsaturated"); }, unit: "g", child: true },
  { id: "transFat", get label() { return t("Trans"); }, unit: "g", child: true },
  { id: "carbohydrates", get label() { return t("Total carbs"); }, unit: "g", dot: "carbs" },
  { id: "fiber", get label() { return t("Fiber"); }, unit: "g", child: true },
  { id: "sugar", get label() { return t("Sugar"); }, unit: "g", child: true },
  { id: "netCarbs", get label() { return t("Net carbs"); }, unit: "g", child: true },
  { id: "cholesterol", get label() { return t("Cholesterol"); }, unit: "mg" },
  { id: "sodium", get label() { return t("Sodium"); }, unit: "mg" },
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
    { key: "energy", label: t("Calories"), per100g: energyCell(per100g.energy, false), serving: energyCell(s("energy"), false) },
    { key: "protein", label: t("Protein"), per100g: cell(per100g.protein, "g", "protein"), serving: cell(s("protein"), "g", "protein") },
    { key: "totalFat", label: t("Total fat"), dot: "fat", per100g: cell(per100g.totalFat, "g", "totalFat"), serving: cell(s("totalFat"), "g", "totalFat") },
    { key: "saturatedFat", label: t("Saturated fat"), child: true, per100g: cell(per100g.saturatedFat, "g", "saturatedFat"), serving: cell(s("saturatedFat"), "g", "saturatedFat") },
    { key: "transFat", label: t("Trans fat"), child: true, per100g: cell(per100g.transFat, "g"), serving: cell(s("transFat"), "g") },
    { key: "cholesterol", label: t("Cholesterol"), per100g: cell(per100g.cholesterol, "mg", "cholesterol"), serving: cell(s("cholesterol"), "mg", "cholesterol") },
    { key: "sodium", label: t("Sodium"), per100g: cell(per100g.sodium, "mg", "sodium"), serving: cell(s("sodium"), "mg", "sodium") },
    { key: "carbohydrates", label: t("Total carbohydrate"), dot: "carbs", per100g: cell(per100g.carbohydrates, "g", "carbohydrates"), serving: cell(s("carbohydrates"), "g", "carbohydrates") },
    { key: "fiber", label: t("Dietary fiber"), child: true, per100g: cell(per100g.fiber, "g", "fiber"), serving: cell(s("fiber"), "g", "fiber") },
    { key: "sugar", label: t("Total sugars"), child: true, per100g: cell(per100g.sugar, "g"), serving: cell(s("sugar"), "g") },
  ];
  return rows;
}

function buildCaRows(scaled: Scaled, per100g: Scaled): LabelRow[] {
  const s = (id: NutrientId) => scaled[id] ?? null;
  return [
    { key: "energy", label: t("Calories"), labelFr: "Calories", per100g: energyCell(per100g.energy, false), serving: energyCell(s("energy"), false) },
    { key: "protein", label: t("Protein"), labelFr: "Protéines", per100g: cell(per100g.protein, "g", "protein"), serving: cell(s("protein"), "g", "protein") },
    { key: "totalFat", label: t("Fat"), labelFr: "Lipides", dot: "fat", per100g: cell(per100g.totalFat, "g", "totalFat"), serving: cell(s("totalFat"), "g", "totalFat") },
    { key: "saturatedFat", label: t("Saturated"), labelFr: "Saturés", child: true, per100g: cell(per100g.saturatedFat, "g", "saturatedFat"), serving: cell(s("saturatedFat"), "g", "saturatedFat") },
    { key: "transFat", label: t("Trans"), labelFr: "Trans", child: true, per100g: cell(per100g.transFat, "g"), serving: cell(s("transFat"), "g") },
    { key: "cholesterol", label: t("Cholesterol"), labelFr: "Cholestérol", per100g: cell(per100g.cholesterol, "mg", "cholesterol"), serving: cell(s("cholesterol"), "mg", "cholesterol") },
    { key: "sodium", label: t("Sodium"), labelFr: "Sodium", per100g: cell(per100g.sodium, "mg", "sodium"), serving: cell(s("sodium"), "mg", "sodium") },
    { key: "carbohydrates", label: t("Carbohydrate"), labelFr: "Glucides", dot: "carbs", per100g: cell(per100g.carbohydrates, "g", "carbohydrates"), serving: cell(s("carbohydrates"), "g", "carbohydrates") },
    { key: "fiber", label: t("Fibre"), labelFr: "Fibres", child: true, per100g: cell(per100g.fiber, "g", "fiber"), serving: cell(s("fiber"), "g", "fiber") },
    { key: "sugar", label: t("Sugars"), labelFr: "Sucres", child: true, per100g: cell(per100g.sugar, "g", "sugar"), serving: cell(s("sugar"), "g", "sugar") },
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
    { key: "energy", label: t("Energy"), per100g: energyCell(p("energy"), true), serving: energyCell(s("energy"), true) },
    { key: "totalFat", label: t("Fat"), dot: "fat", per100g: cell(p("totalFat"), "g"), serving: cell(s("totalFat"), "g") },
    { key: "saturatedFat", label: t("of which saturates"), child: true, per100g: cell(p("saturatedFat"), "g"), serving: cell(s("saturatedFat"), "g") },
    { key: "carbohydrates", label: t("Carbohydrate"), dot: "carbs", per100g: cell(availPer100, "g"), serving: cell(availServing, "g") },
    { key: "sugar", label: t("of which sugars"), child: true, per100g: cell(p("sugar"), "g"), serving: cell(s("sugar"), "g") },
    { key: "fiber", label: t("Fibre"), per100g: cell(p("fiber"), "g"), serving: cell(s("fiber"), "g") },
    { key: "protein", label: t("Protein"), per100g: cell(p("protein"), "g"), serving: cell(s("protein"), "g") },
    { key: "salt", label: t("Salt"), per100g: cell(saltPer100, "g"), serving: cell(saltServing, "g") },
  ];
}

function buildAuRows(scaled: Scaled, per100g: Scaled): LabelRow[] {
  const s = (id: NutrientId) => scaled[id] ?? null;
  const p = (id: NutrientId) => per100g[id] ?? null;
  const availServing = availableCarbsG(s("carbohydrates"), s("fiber"));
  const availPer100 = availableCarbsG(p("carbohydrates"), p("fiber"));
  return [
    { key: "energy", label: t("Energy"), per100g: energyCell(p("energy"), true), serving: energyCell(s("energy"), true) },
    { key: "protein", label: t("Protein"), per100g: cell(p("protein"), "g"), serving: cell(s("protein"), "g") },
    { key: "totalFat", label: t("Fat, total"), dot: "fat", per100g: cell(p("totalFat"), "g"), serving: cell(s("totalFat"), "g") },
    { key: "saturatedFat", label: t("Saturated"), child: true, per100g: cell(p("saturatedFat"), "g"), serving: cell(s("saturatedFat"), "g") },
    { key: "carbohydrates", label: t("Carbohydrate (available)"), dot: "carbs", per100g: cell(availPer100, "g"), serving: cell(availServing, "g") },
    { key: "sugar", label: t("Sugars"), child: true, per100g: cell(p("sugar"), "g"), serving: cell(s("sugar"), "g") },
    { key: "fiber", label: t("Dietary fibre"), per100g: cell(p("fiber"), "g"), serving: cell(s("fiber"), "g") },
    { key: "sodium", label: t("Sodium"), per100g: cell(p("sodium"), "mg"), serving: cell(s("sodium"), "mg") },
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
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  const resolvedRegion = region ?? deviceLabelRegion();

  // Compact legacy card: no per100g means no regional label.
  if (per100g == null) {
    return (
      <section className="nis" aria-labelledby={headingId} data-testid="nutrition-in-serving">
        <p className="nis-label" id={headingId}>{t("Nutrition in this serving")}</p>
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
    ? { US: t("Supplement Facts"), CA: t("Medicinal ingredients / Ingrédients médicinaux"), EU: t("Food supplement"), AU: t("Supplement information") }[resolvedRegion]
    : { US: t("Nutrition Facts"), CA: t("Nutrition Facts / Valeur nutritive"), EU: t("Nutrition information"), AU: t("Nutrition Information Panel") }[resolvedRegion];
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
    rows.push({ key, label: t(label), serving, per100g: cell(per100g[key], unit) });
  }

  return (
    <section
      className={`nis nis-region-${resolvedRegion.toLowerCase()}${dualColumn ? " nis-dual" : ""}`}
      aria-labelledby={headingId}
      data-testid="nutrition-in-serving"
      data-region={resolvedRegion}
    >
      <p className="nis-label" id={headingId}>
        {title}{!dualColumn ? <> · {bilingual ? t("% DV / % VQ") : t("% DV")}</> : null}
      </p>
      {dualColumn ? (
        <div className="nis-dual-head" aria-hidden="true">
          <span className="nis-dual-head-label" />
          <span className="nis-dual-head-col">{t("Per {amount}", { amount: "100 g" })}</span>
          <span className="nis-dual-head-col">{t("Per serving")}</span>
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
              {bilingual && row.labelFr && locale !== "fr" ? <span className="nis-name-fr" lang="fr"> / {row.labelFr}</span> : null}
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
