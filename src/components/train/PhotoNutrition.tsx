import { validGrams } from "../../lib/localMeal";
import { scaleFood } from "../../lib/nutrition";
import { NutrientDetails } from "../MealDetail";
import { FoodGroupGlyph } from "../ui/FoodRowIcon";
import { Icon } from "../ui/Icon";
import type { Ingredient, summarize } from "./mealReviewModel";
import { msg, useT } from "../../i18n";

export function PhotoLabels({ rows, onEdit }: { rows: Ingredient[]; onEdit: (index: number) => void }) {
  // The image analysis supplies foods, not bounding boxes. Keep the centre clear.
  const labels = rows.filter(row => row.selected && validGrams(row.grams)).slice(0, 3);
  return <div className="photo-labels">
    {labels.map(row => {
      const kcal = scaleFood(row.food, Number(row.grams)).energy;
      return <button key={row.key} className="photo-label" onClick={() => onEdit(rows.indexOf(row))}>
        <span>{row.food.name.split(",")[0]}</span>
        {kcal != null && <b>{Math.round(kcal)} kcal</b>}
      </button>;
    })}
  </div>;
}

const stats = [
  ["calories", msg("Calories"), "flame"], ["carbs", msg("Carbs"), "grain"],
  ["protein", msg("Protein"), "meat"], ["fat", msg("Fat"), "oil"],
] as const;

export function PhotoNutrition({ nutrition, onEdit }: {
  nutrition: ReturnType<typeof summarize>["nutrition"]; onEdit: () => void;
}) {
  const t = useT();
  const { coverage } = nutrition;
  const known = coverage.percents.some(value => value != null);
  return <>
    <div className="photo-stats">
      {stats.map(([key, label, glyph]) => <button key={key} data-stat={key} onClick={onEdit}
        aria-description={t("Edit ingredients and portions")}>
        {glyph === "flame" ? <span className="food-row-icon"><Icon name="flame" size={20}/></span>
          : <FoodGroupGlyph category={glyph} size={40}/>}
        <span>{t(label)}<b>{nutrition[key] == null ? "—" : nutrition[key] + (key === "calories" ? " kcal" : " g")}</b></span>
        <Icon name="edit" size={16}/>
      </button>)}
    </div>
    <div className="photo-coverage">
      <NutrientDetails coverage={coverage} summary={<span className="mc-coverage">
        <Icon name="heart" size={20}/>
        {known ? <span>{t.rich("Nutrient coverage <b>{lit}/{total}</b>", { b: (s) => <b>{s}</b> }, { lit: coverage.lit, total: coverage.percents.length })}
          <progress aria-label={t("Nutrients reaching 10% of daily needs")} max={coverage.percents.length} value={coverage.lit}/>
        </span> : t("Nutrient coverage unavailable")}
      </span>}/>
    </div>
  </>;
}
