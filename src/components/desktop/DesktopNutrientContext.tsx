import { useMemo } from "react";
import { useAppState } from "../../state/AppStateContext";
import { useFoodResolver } from "../../lib/foods";
import { scaleFood } from "../../lib/nutrition";
import { formatShort, todayKey } from "../../lib/dates";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { buildDesktopTrendRows } from "./desktopTrendsModel";
import { buildNutrientContextModel } from "./nutrientContextModel";

/** Context column while a nutrient detail is open (web ≥768, tablet drawer too).
 *  Replaces the Trends filters until the detail closes. */
export function DesktopNutrientContext() {
  const { state, dispatch } = useAppState();
  const { profile, targets } = useNutritionProfile();
  const getFood = useFoodResolver(state.customFoods);
  const selectedId = state.nutrientDetail;
  const today = todayKey();
  const row = useMemo(() => selectedId ? buildDesktopTrendRows({
    diary: state.diary, getFood, profile, today, range: 7, personalizedTargets: targets,
  }).find((item) => item.id === selectedId) ?? null : null, [selectedId, state.diary, getFood, profile, targets, today]);
  const entries = useMemo(() => selectedId ? state.diary
    .filter((entry) => entry.date === state.selectedDate)
    .map((entry) => {
      const food = getFood(entry.foodId);
      return { id: entry.id, name: entry.name, value: food ? scaleFood(food, entry.grams)[selectedId] ?? null : null };
    }) : [], [state.diary, state.selectedDate, getFood, selectedId]);
  if (!selectedId || !row) return null;
  const model = buildNutrientContextModel({ entries, unit: row.unit, target: row.target });
  const isToday = state.selectedDate === today;
  const dayLabel = isToday ? "Today’s contributors" : `Contributors · ${formatShort(state.selectedDate)}`;
  return <aside className="desktop-trends-context desktop-nutrient-context" aria-label={`${row.label} context`} data-testid="desktop-nutrient-context">
    <section className="desktop-nutrient-context-section" aria-labelledby="nutrient-context-target">
      <h2 id="nutrient-context-target">About this target</h2>
      <p className="desktop-nutrient-target"><b>{model.targetText}</b>{row.target == null ? null : " / day"} <span>· {row.target == null ? row.referenceNote ?? "No published daily reference is available." : row.referenceBasis}</span></p>
      <button type="button" className="desktop-nutrient-edit" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>Edit in You <span aria-hidden="true">›</span></button>
    </section>
    <section className="desktop-nutrient-context-section desktop-nutrient-contributors" aria-labelledby="nutrient-context-contributors">
      <h2 id="nutrient-context-contributors">{dayLabel}</h2>
      {model.contributors.length ? <ul>{model.contributors.map((item) => <li key={item.id}><span>{item.name}</span><b>{item.valueText}</b></li>)}</ul> : <p>No reported food amounts for this nutrient.</p>}
      {model.zeroCount ? <p className="desktop-nutrient-zero">{model.zeroCount} {model.zeroCount === 1 ? "food reports" : "foods report"} none.</p> : null}
      {model.unreportedCount ? <p className="desktop-nutrient-unreported">{model.unreportedCount} {model.unreportedCount === 1 ? "food doesn’t" : "foods don’t"} report this.</p> : null}
    </section>
    <section className="desktop-nutrient-context-section desktop-nutrient-mike-note" aria-labelledby="nutrient-context-note">
      <h2 id="nutrient-context-note">Mike’s note</h2>
      <p>{model.note}</p>
    </section>
  </aside>;
}
