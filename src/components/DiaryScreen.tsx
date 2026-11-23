import { useId, useMemo } from "react";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { computeTotals, MEALS, scaleFood, type MealSlot } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import { sourceLineFor } from "../data/catalog";
import { useFoodResolver, mealOf } from "../lib/foods";
import { DateNav } from "./DateNav";
import type { DiaryEntry } from "../lib/storage";
import { DiaryNutrientPreview } from "./DiaryNutrientPreview";
import { buildDiaryNutrientPreview } from "./diaryNutrientPreviewModel";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import { ResumeCard } from "./firstmeal/ResumeCard";
import { FoodLogResumeCard } from "./FoodLogDraft";
import { TrackingStreaks } from "./TrackingStreaks";
import { FieldIcon } from "./ui/FieldIcon";
import { MealIcon } from "./ui/MealIcon";
import { DiaryLogButton, LastAdditionRecovery, SavedMealUndo } from "./StickyActions";

/** The diary starts with the nutrient summary and the meals behind it. */
export function DiaryScreen() {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { profile } = useNutritionProfile();
  const date = state.selectedDate;
  const entries = state.diary.filter((e) => e.date === date);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);
  const preview = useMemo(() => buildDiaryNutrientPreview(totals.totals, profile), [totals, profile]);
  const receipt = state.firstMeal?.receipt;
  const savedMeal = receipt && !receipt.undone && receipt.date === date
    ? entries.find((entry) => receipt.entryIds.includes(entry.id))?.meal
    : null;

  const viewMeal = (meal: MealSlot) => {
    const heading = document.getElementById(`diary-meal-${meal}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  };

  return (
    <>
      <h1 className="mike-page-title" tabIndex={-1}>Diary</h1>
      <DateNav />
      <DiaryLogButton />
      <FoodLogResumeCard />
      <ResumeCard />

      {/* The day's nutrients at a glance: the energy, the macro grams and
          three small readings, against the active reference. */}
      <DiaryNutrientPreview
        model={preview}
        hasEntries={entries.length > 0}
        referenceLabel={activeTableLabel(profile)}
        onSeeAll={() => dispatch({ type: "navigate", view: "nutrients" })}
      />

      {/* The brief add confirmation lives above the dock; once it clears, the
          same exact-row Undo moves here, after the nutrient summary and before
          the first-meal links. Only one of the two is ever on screen. */}
      <LastAdditionRecovery />

      {savedMeal ? (
        <div className="diary-saved-actions">
          <button type="button" className="text-link diary-meal-jump" onClick={() => viewMeal(savedMeal)}>
            View logged {labelMeal(savedMeal).toLowerCase()}
            <span aria-hidden="true">↓</span>
          </button>
          <SavedMealUndo />
        </div>
      ) : null}

      <div className="diary-meals-heading">
        <h2>Meals</h2>
        <p className="mike-note" data-testid="diary-count">
          {entries.length === 0 ? "No entries yet" : `${entries.length} food${entries.length === 1 ? "" : "s"} logged`}
        </p>
      </div>

      <div className="diary-meals">
        {MEALS.map((m) => (
          <MealGroup key={m.id} meal={m.id} label={m.label} entries={mealOf(entries, m.id)} />
        ))}
      </div>

      <TrackingStreaks />
      {entries.length === 0 ? <EmptyState /> : null}

      {state.demo && (
        <button type="button" className="micro-link micro-link-left" onClick={() => dispatch({ type: "clearDemo" })}>
          Clear sample diary
        </button>
      )}
    </>
  );
}

export function EmptyState() {
  return (
    <>
      <section className="card empty-card">
        <span className="leaf-icon" aria-hidden="true" />
        <p className="heading">Start with your next meal</p>
        <p className="card-body">A few foods are all it takes to begin seeing your nutrition more clearly.</p>
      </section>
      <p className="card-body muted-note">
        Food ideas appear after you add to your diary. Nothing logged does not mean nothing eaten.
      </p>
    </>
  );
}

export function MealGroup({ meal, label, entries }: { meal: MealSlot; label: string; entries: DiaryEntry[] }) {
  const { dispatch } = useAppState();
  const isEmpty = entries.length === 0;
  return (
    <section
      aria-label={label}
      className={`mike-meal${isEmpty ? " mike-meal--empty" : ""}`}
      data-meal={meal}
    >
      <div className="mike-meal-head">
        <MealIcon meal={meal} />
        <div className="mike-meal-name">
          <h3 className="mike-meal-title" id={`diary-meal-${meal}`} tabIndex={-1}>{label}</h3>
        </div>
        <button type="button" className="mike-meal-add" aria-label={`Add food to ${label}`} onClick={() => dispatch({ type: "openSearch", meal })}>
          <FieldIcon name="plus" />
        </button>
      </div>
      {entries.length > 0 && (
        <FoodList
          entries={entries}
          onEdit={(entry) =>
            dispatch({
              type: "openPortion",
              target: { foodId: entry.foodId, meal: entry.meal, entryId: entry.id, presetGrams: entry.grams },
            })
          }
        />
      )}
    </section>
  );
}

function FoodList({
  entries,
  onEdit,
}: {
  entries: DiaryEntry[];
  onEdit: (entry: DiaryEntry) => void;
}) {
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const rowPrefix = useId();
  return (
    <>
      {entries.map((e, i) => {
        const food = getFood(e.foodId);
        const kcal = food ? scaleFood(food, e.grams).energy : null;
        const energyLabel = kcal == null ? "— kcal" : `${formatNumber(kcal, "kcal")} kcal`;
        const energyId = `${rowPrefix}-${e.id}-energy`;
        const sourceId = `${rowPrefix}-${e.id}-source`;
        return (
          <div key={e.id}>
            {i > 0 && <hr className="mike-rule" />}
            <button
              type="button"
              className="mike-food-row"
              aria-label={`${e.name} ${portionText(e)}`}
              aria-describedby={food ? `${energyId} ${sourceId}` : energyId}
              onClick={() => onEdit(e)}
            >
              <span className="mike-food-identity">
                <span className="mike-food-name">{e.name}</span>
                {food ? <span className="mike-food-source" id={sourceId}>{sourceLineFor(food)}</span> : null}
              </span>
              <span className="mike-food-measures">
                <span className="mike-food-portion">{portionText(e)}</span>
                <span className="mike-food-energy" id={energyId}>{energyLabel}</span>
              </span>
            </button>
          </div>
        );
      })}
    </>
  );
}

/** The right-aligned portion: the gram weight that was actually logged. */
function portionText(e: DiaryEntry): string {
  return `${Math.round(e.grams * 10) / 10} g`;
}
