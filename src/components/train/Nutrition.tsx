import { useAppState } from "../../state/AppStateContext";
import { useFoodResolver } from "../../lib/foods";
import { addDays } from "../../lib/dates";
import { computeTotals, scaleFood, type MealSlot } from "../../lib/nutrition";
import { MEAL_ROLES } from "../../data/mealRoles";
import { matchesPreferences } from "../../lib/recommendations";
import { suggestCoachMeals, runNutritionFirstCheck } from "../../lib/coach/meals";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { useTraining, useTrainingOptional } from "./TrainingContext";
import { useUndoToast } from "../motion/UndoToast";
import { Icon } from "../ui/Icon";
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
export function CoachPick({meal,date}:{meal:MealSlot;date:string}) {
  const training=useTrainingOptional();
  return training?.coaching && date===training.today ? <Suggestion meal={meal}/> : null;
}
function Suggestion({meal}:{meal:MealSlot}) {
  const t = useT();
  const {data,setData,today}=useTraining();
  const {dispatch}=useAppState();
  const {state,getFood,targets}=useInputs();
  const {showUndoToast}=useUndoToast();
  const entries=state.diary.filter(e=>e.date===today);
  if(!entries.length) return null;
  const catalogue=Object.entries(MEAL_ROLES).flatMap(([id,meals])=>{
    const food=getFood(id);
    if (!food || !matchesPreferences(food,state.preferences.diet,state.preferences.exclusions) || entries.some(e=>e.foodId===id)) return [];
    const n=scaleFood(food,food.servings[0]?.grams??100);
    if(n.energy==null || n.protein==null || n.carbohydrates==null) return [];
    return [{foodId:id,foodName:food.name,searchTerm:food.name,meals,kcal:n.energy,proteinG:n.protein,carbsG:n.carbohydrates}];
  });
  const totals=computeTotals(entries,getFood).totals;
  const trainingDay=!!data.draft || data.sessions.some(s=>s.date===today);
  const pick=suggestCoachMeals({
    forDate:today, nutrition:{coachEnabled:true,proteinPriority:false,trainingDay},targets,
    eaten:{kcal:totals.energy.sum??0,proteinG:totals.protein.sum??0,carbsG:totals.carbohydrates.sum??0,fatG:totals.totalFat.sum??0},
    loggedMeals:entries.map(e=>e.meal as MealSlot),postSessionMeal:trainingDay ? "dinner":null,
    recentFoodIds:state.diary.filter(e=>e.date>=addDays(today,-13) && e.date<=today).map(e=>e.foodId),dismissed:data.dismissed
  },catalogue).find(p=>p.meal===meal);
  if(!pick) return null;
  return <div className="tr tr-pick">
    <button onClick={()=>{
      dispatch({type:"openSearch",meal});dispatch({type:"setSearchQuery",query:pick.searchTerm});
    }}><span><small>{t("Mike’s pick")}</small>{pick.foodName}</span><Icon name="plus"/></button>
    <button aria-label={t("Dismiss suggestion")} onClick={()=>{
      setData(old=>({...old,dismissed:[...old.dismissed.filter(d=>d.date>=addDays(today,-6)),{foodId:pick.foodId,date:today}]}));
      showUndoToast({variant:"train",durationMs:6000,message:t("Suggestion hidden"),onUndo:()=>{
        setData(old=>({...old,dismissed:old.dismissed.filter(d=>d.foodId!==pick.foodId)}));
      }});
    }}><Icon name="close" size={16}/></button>
  </div>;
}
