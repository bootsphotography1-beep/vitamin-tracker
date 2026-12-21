import { useId } from "react";
import { t, useT } from "../i18n";
import type { NutrientId } from "../data/nutrients";
import { formatAmountWithUnit } from "./macroTotalsModel";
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

/** The fat breakdown, sugar, net carbs, cholesterol and sodium for the scaled
 *  serving. An unknown amount reads "—"; only a known 0 reads "0 g". */
export function NutritionInServing({ scaled }: { scaled: Partial<Record<NutrientId, number | null>> }) {
  const t = useT();
  const headingId = useId();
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
