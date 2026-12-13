import "../../styles/v7/v7.css";
import "../../styles/v7/portion-v7.css";
import { MACRO_COLORS } from "../../lib/macroColors";
import { Num } from "./Num";

/** The calm macro card on the food detail and Edit entry (Figma v9.1: Logging flow E and I): a small caption, the
 *  calories large, one stacked bar for the calorie split, then protein, carbs and fat in grams. No donut, no pills. */
export function PortionSummaryCard({
  caption,
  kcal,
  protein,
  carbs,
  fat,
}: {
  /** "Per serving · 1 bowl, 240 g" on a new log, "This entry · 200 g" on an edit. */
  caption: string;
  /** Whole kilocalories, or null when the amount is not valid yet. */
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}) {
  const kcalOf = (grams: number | null, perGram: number) => (grams != null && grams > 0 ? grams * perGram : 0);
  const parts = [
    { id: "protein", label: "Protein", grams: protein, kcal: kcalOf(protein, 4), color: MACRO_COLORS.protein },
    { id: "carbs", label: "Carbs", grams: carbs, kcal: kcalOf(carbs, 4), color: MACRO_COLORS.carbohydrates },
    { id: "fat", label: "Fat", grams: fat, kcal: kcalOf(fat, 9), color: MACRO_COLORS.totalFat },
  ] as const;
  const total = parts.reduce((sum, part) => sum + part.kcal, 0);
  const gramsText = (value: number | null) => (value == null ? "—" : `${Math.round(value * 10) / 10} g`);
  return (
    <section className="v7-card v7-portion-card" aria-label="Calories and macros" data-testid="portion-summary-card">
      <p className="v7-portion-caption" data-testid="portion-summary-caption"><Num>{caption}</Num></p>
      <p className="v7-portion-kcal" data-testid="portion-summary-kcal">
        <Num className="v7-portion-kcal-num">{kcal == null ? "—" : kcal}</Num>
        <span className="v7-portion-kcal-unit"> kcal</span>
      </p>
      <div className="v7-portion-bar" role="presentation">
        {parts.map((part) => (
          <span
            key={part.id}
            className="v7-portion-bar-seg"
            style={{ flexGrow: total > 0 ? part.kcal : 1, background: total > 0 && part.kcal <= 0 ? "transparent" : part.color }}
          />
        ))}
      </div>
      <dl className="v7-portion-macros">
        {parts.map((part) => (
          <div key={part.id} className="v7-portion-macro">
            <dt><i style={{ background: part.color }} aria-hidden="true" />{part.label}</dt>
            <dd><Num>{gramsText(part.grams)}</Num></dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
