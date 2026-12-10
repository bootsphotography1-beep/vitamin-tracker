import { useMemo, type ReactNode } from "react";
import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { Num } from "./Num";
import { useAppState } from "../../state/AppStateContext";
import { scaleFood, type MealSlot } from "../../lib/nutrition";
import { microsAtFull } from "../../lib/v7Micros";
import type { Food } from "../../data/foodTypes";
import type { NutrientId } from "../../data/nutrients";

/** The v7 top row: close, the time, the meal, and how many micronutrients the day has covered. */
export function HeadPills({
  date,
  getFood,
  onClose,
  meal,
  context,
}: {
  date: string;
  getFood: (id: string) => Food | undefined;
  onClose: () => void;
  /** Used for the static meal icon when no `context` control is given. */
  meal?: MealSlot;
  context?: ReactNode;
}) {
  const { state } = useAppState();
  const totals = useMemo(() => {
    const sum: Partial<Record<NutrientId, number>> = {};
    for (const entry of state.diary) {
      if (entry.date !== date) continue;
      const food = getFood(entry.foodId);
      if (!food) continue;
      const scaled = scaleFood(food, entry.grams);
      for (const key of Object.keys(scaled) as NutrientId[]) {
        const value = scaled[key];
        if (value != null) sum[key] = (sum[key] ?? 0) + value;
      }
    }
    return sum;
  }, [state.diary, date, getFood]);
  const { reached, of } = microsAtFull(totals);
  const hour = useMemo(() => new Date().toLocaleTimeString("en-US", { hour: "numeric" }), []);
  const fraction = of > 0 ? reached / of : 0;
  return (
    <div className="v7-log-head">
      <button type="button" className="v7-pill v7-pill-icon" aria-label="Close" onClick={onClose}>
        <Icon name="close" size={20} />
      </button>
      <span className="v7-pill" data-testid="ql-time"><Num>{hour}</Num></span>
      {context ?? (
        <span className="v7-pill v7-pill-icon" aria-hidden="true">
          <Icon name={meal === "lunch" ? "lunch" : meal === "dinner" ? "dinner" : meal === "snacks" ? "snacks" : "breakfast"} size={20} />
        </span>
      )}
      <span className="v7-pill v7-pill-micros" data-testid="ql-micros" aria-label={`${reached} of ${of} micronutrients at their daily value`}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="9" cy="9" r="7" fill="none" stroke="var(--v7-rule)" strokeWidth="2.5" />
          <circle cx="9" cy="9" r="7" fill="none" stroke="var(--v7-vitamin-fill)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${fraction * 43.98} 43.98`} transform="rotate(-90 9 9)" />
        </svg>
        <Num>{reached}/{of}</Num> <small>micros</small>
      </span>
    </div>
  );
}
