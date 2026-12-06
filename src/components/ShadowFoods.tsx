import { useEffect, useRef } from "react";
import type { DiaryEntry } from "../lib/storage";
import type { MealSlot } from "../lib/nutrition";
import { haptic } from "../lib/haptics";
import { useAppState } from "../state/AppStateContext";
import { useShadowFoods, type ShadowFood } from "../state/useShadowFoods";
import { Icon } from "./ui/Icon";
import "../styles/shadow-foods.css";

/* Blood Buddy shadow foods (design: Blood Buddy Figma "v3 · Open + glass", frames 16:362 / 16:444).
 * A suggestion only names a food — never a serving size (owner rule). "+" opens Mike's normal search for that meal,
 * prefilled; the user picks the portion as usual. Once a matching food is logged to that meal the shadow is marked
 * added and disappears. "×" dismisses it. Guests see nothing (the hook returns empty lists and makes no requests). */

/** "Instead of chicken breast" → "instead of chicken breast"; empty when there is no reason. */
function reasonLine(food: ShadowFood): string {
  const reason = food.reason?.trim() || (food.replacesFoodName ? `Instead of ${food.replacesFoodName}` : "");
  return reason ? `Blood Buddy · ${reason.charAt(0).toLowerCase()}${reason.slice(1)}` : "Suggested by Blood Buddy";
}

/** True when a newly logged entry is the suggested food (word match on the suggestion's search term). */
export function matchesSuggestion(entryName: string, food: Pick<ShadowFood, "searchTerm" | "foodName">): boolean {
  const name = entryName.toLowerCase();
  const words = (food.searchTerm || food.foodName).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  return words.length > 0 && words.every((w) => name.includes(w));
}

interface Pending {
  id: string;
  food: ShadowFood;
  before: Set<string>;
}

function useAddFlow(entries: DiaryEntry[], markAdded: (id: string) => Promise<void>) {
  const pending = useRef<Pending | null>(null);
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    const added = entries.filter((e) => !p.before.has(e.id));
    if (added.some((e) => matchesSuggestion(e.name, p.food))) {
      pending.current = null;
      void markAdded(p.id);
    }
  }, [entries, markAdded]);
  return pending;
}

function ShadowRow({
  food,
  mealLabel,
  onAdd,
  onDismiss,
}: {
  food: ShadowFood;
  mealLabel?: string;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  return (
    <li className="mike-shadow-row" data-testid={`shadow-food-${food.id}`}>
      <div className="mike-shadow-copy">
        <span className="mike-shadow-name">{food.foodName}</span>
        <span className="mike-shadow-reason">{reasonLine(food)}</span>
      </div>
      <button
        type="button"
        className="mike-shadow-dismiss mike-icon-button"
        aria-label={`Dismiss suggestion: ${food.foodName}`}
        onClick={() => {
          haptic("light");
          onDismiss();
        }}
      >
        <Icon name="close" size={16} />
      </button>
      <button
        type="button"
        className="mike-shadow-add mike-icon-button"
        aria-label={mealLabel ? `Add ${food.foodName} to ${mealLabel}` : `Add ${food.foodName}`}
        onClick={() => {
          haptic("light");
          onAdd();
        }}
      >
        <Icon name="plus" size={16} />
      </button>
    </li>
  );
}

/** Pending shadow foods for one meal card. Renders nothing when there are none. */
export function ShadowFoodRows({
  meal,
  mealLabel,
  date,
  entries,
}: {
  meal: MealSlot;
  mealLabel: string;
  date: string;
  entries: DiaryEntry[];
}) {
  const shadow = useShadowFoods(date);
  const { dispatch } = useAppState();
  const pending = useAddFlow(entries, shadow.markAdded);
  const items = shadow.byMeal[meal] ?? [];
  if (items.length === 0) return null;
  return (
    <ul className="mike-shadow-list" aria-label={`Suggested by Blood Buddy for ${mealLabel}`}>
      {items.map((food) => (
        <ShadowRow
          key={food.id}
          food={food}
          mealLabel={mealLabel}
          onDismiss={() => void shadow.dismiss(food.id)}
          onAdd={() => {
            pending.current = { id: food.id, food, before: new Set(entries.map((e) => e.id)) };
            dispatch({ type: "openSearch", meal });
            dispatch({ type: "setSearchQuery", query: food.searchTerm || food.foodName });
          }}
        />
      ))}
    </ul>
  );
}

/** Suggestions that name no meal: a "Suggested" group after the meals. */
export function ShadowFoodsUnassigned({ date, entries }: { date: string; entries: DiaryEntry[] }) {
  const shadow = useShadowFoods(date);
  const { dispatch } = useAppState();
  const pending = useAddFlow(entries, shadow.markAdded);
  if (shadow.unassigned.length === 0) return null;
  return (
    <section className="mike-meal mike-shadow-unassigned" aria-label="Suggested by Blood Buddy">
      <div className="mike-meal-head">
        <span className="mike-meal-name">
          <span className="mike-meal-title">Suggested</span>
        </span>
      </div>
      <ul className="mike-shadow-list">
        {shadow.unassigned.map((food) => (
          <ShadowRow
            key={food.id}
            food={food}
            onDismiss={() => void shadow.dismiss(food.id)}
            onAdd={() => {
              pending.current = { id: food.id, food, before: new Set(entries.map((e) => e.id)) };
              dispatch({ type: "openSearch" });
              dispatch({ type: "setSearchQuery", query: food.searchTerm || food.foodName });
            }}
          />
        ))}
      </ul>
    </section>
  );
}
