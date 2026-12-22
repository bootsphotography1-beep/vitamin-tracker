import { useAppState } from "../../state/AppStateContext";
import { useFoodResolver } from "../../lib/foods";
import { addDays } from "../../lib/dates";
import { computeTotals } from "../../lib/nutrition";
import { runNutritionFirstCheck } from "../../lib/coach/meals";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { useTraining } from "./TrainingContext";
import { useT } from "../../i18n";

function useInputs() {
  const {state}=useAppState();
  const getFood=useFoodResolver(state.customFoods);
  const {profile,targets:personal}=useNutritionProfile();
  const goals=selectDiaryTargets(profile,personal);
  return {state,getFood,targets:{kcal:goals.energy,proteinG:goals.protein,carbsG:goals.carbohydrates,fatG:goals.totalFat}};
}
export function NutritionReview() {
  const t = useT();
  const {today}=useTraining();
  const {state,getFood,targets}=useInputs();
  const days=Array.from({length:7},(_,i)=>{
    const date=addDays(today,i-6);
    const entries=state.diary.filter(e=>e.date===date);
    const totals=computeTotals(entries,getFood).totals;
    return {date,foodCount:entries.length,proteinG:totals.protein.sum,kcal:totals.energy.sum};
  });
  const review=runNutritionFirstCheck(days,targets);
  if(review.leadWithProtein) return <p>{t("Protein ran under your target on {count, plural, one {# day} other {# days}} this week. Try adding protein to your next meal.", { count: review.proteinShortDays })}</p>;
  if(review.leadWithEnergy) return <p>{t("You logged well under your energy target most of this week. Review your meals before adding weight.")}</p>;
  return null;
}
