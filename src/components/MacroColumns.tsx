import type { ReactNode } from "react";
import type { NutrientId } from "../data/nutrients";
import { msg, useT } from "../i18n";
import "../styles/food-columns.css";

/** Food logging, "Columns": calories, protein, carbs and fat are named once above a list of foods, and every food
 *  lines its figures up under those names. Shared by food search and Today's meals, so both read the same way. */
const COLUMNS = [
  { id: "protein", slug: "protein", label: msg("Protein"), word: msg("protein") },
  { id: "carbohydrates", slug: "carbohydrates", label: msg("Carbs"), word: msg("carbs") },
  { id: "totalFat", slug: "total-fat", label: msg("Fat"), word: msg("fat") },
] as const;

/** Whole grams, number and unit kept together: "37 g". An unknown amount is a dash, never a zero. */
export function wholeGrams(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? "—" : `${Math.round(value)}\u00A0g`;
}

/** The names of the columns. Decorative for VoiceOver: each food's own label carries its amounts. */
export function MacroColumnHead({ closing = false, entering = false }: { closing?: boolean; entering?: boolean }) {
  const t = useT();
  return (
    <div className="food-cols-head" aria-hidden="true" data-closing={closing ? "true" : undefined} data-entering={entering ? "true" : undefined}>
      <div className="food-cols-head-clip">
        <div className="food-cols">
          <span className="food-col">kcal</span>
          {COLUMNS.map((c) => <span key={c.id} className={`food-col is-${c.slug}`}>{t(c.label)}</span>)}
        </div>
      </div>
    </div>
  );
}

/** One food's figures. `energy` is the calories cell, so each list keeps its own wording for VoiceOver. */
export function MacroColumns({
  energy,
  per100g,
  grams,
}: {
  energy: ReactNode;
  per100g: Partial<Record<NutrientId, number | null>> | null | undefined;
  grams: number;
}) {
  const t = useT();
  return (
    <span className="food-cols food-cols-row">
      <span className="food-col is-energy">{energy}</span>
      {COLUMNS.map((c) => {
        const per = per100g?.[c.id];
        return (
          <span key={c.id} className={`food-col is-${c.slug}`}>
            <span className="food-col-val">{wholeGrams(typeof per === "number" ? (per * grams) / 100 : null)}</span>
            <span className="sr-only"> {t(c.word)}</span>
          </span>
        );
      })}
    </span>
  );
}

/** A food's whole name: what it is in bold, then what sets it apart ("Chicken, broilers or fryers, breast, …"). */
export function FoodNameText({ head, rest }: { head: string; rest: string }) {
  return (
    <>
      <span className="food-name-head">{head}</span>
      {rest ? <span className="food-name-rest">, {rest}</span> : null}
    </>
  );
}
