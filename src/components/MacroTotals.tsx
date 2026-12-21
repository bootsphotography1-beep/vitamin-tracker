import type { NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import { buildMacroStrip, formatGroupedInteger, type MacroTargets } from "./macroTotalsModel";
import { useT } from "../i18n";

/** The shared daily macro block.
 *
 *  Two variants, one component:
 *   - "strip" (the default) is the Diary's macro strip: energy is a 52px
 *     Inter semibold headline and protein, total carbs and total fat are
 *     three 20px columns. A dash means no logged food reported an amount
 *     — never a zero;
 *   - "headline" is the Daily nutrients energy line: the same logged
 *     energy with the suggested daily intake under it. The Macro split
 *     card carries the macros there, so the three columns are not repeated.
 *
 *  Called with only `totals` the component renders exactly what the Diary
 *  has always rendered. */
export type MacroTotalsVariant = "strip" | "headline";

export interface MacroTotalsProps {
  totals: Record<NutrientId, NutrientTotal>;
  /** "strip" (the Diary, the default) or "headline" (Daily nutrients). */
  variant?: MacroTotalsVariant;
  /** The suggested daily intake. Only the headline shows it. */
  suggested?: MacroTargets | null;
}

export function MacroTotals({ totals, variant = "strip", suggested = null }: MacroTotalsProps) {
  const t = useT();
  const strip = buildMacroStrip(totals);
  const headline = variant === "headline";
  return (
    <div className={`mike-section${headline ? " is-headline" : ""}`} data-testid="macro-totals">
      <div className="mike-energy">
        <p className="mike-energy-value" data-testid="macro-energy">
          {headline ? formatGroupedInteger(strip.energy) : strip.energyText}
        </p>
        <p className="mike-energy-unit">{headline ? t("kcal logged") : "kcal"}</p>
      </div>
      {headline && suggested ? (
        <p className="mike-suggested-energy" data-testid="macro-suggested-energy">
          {suggested.manual
            ? t("Your daily calorie goal · {energy} kcal", { energy: formatGroupedInteger(suggested.energy) })
            : t("Suggested daily intake · {energy} kcal", { energy: formatGroupedInteger(suggested.energy) })}
        </p>
      ) : null}
      {headline ? null : (
        <div className="mike-macros">
          {strip.macros.map((macro) => (
            <div key={macro.id} className="mike-macro">
              <p className="mike-macro-value" data-testid={`macro-${macro.id}`}>
                {macro.text}
              </p>
              <p className="mike-macro-label">{macro.label}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
