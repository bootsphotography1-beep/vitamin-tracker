import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { computeTotals, MEALS, type MealSlot } from "../lib/nutrition";
import { DiaryPrompt } from "./DiaryPrompt";
import { useFoodResolver, mealOf } from "../lib/foods";
import { DateNav } from "./DateNav";
import type { DiaryEntry } from "../lib/storage";
import { MacroTotals } from "./MacroTotals";
import { ResumeCard } from "./firstmeal/ResumeCard";
import { TrackingStreaks } from "./TrackingStreaks";

/** The diary (design: Diary).
 *
 *  Typographic and quiet: the energy headline, three macro columns, a
 *  link into the day's nutrients, then the meal groups with left-aligned
 *  names and right-aligned portions. */
export function DiaryScreen() {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const date = state.selectedDate;
  const entries = state.diary.filter((e) => e.date === date);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);

  return (
    <>
      <DateNav />

      <h1 className="mike-page-title">Diary</h1>

      {/* The two live counters sit under the title and above the totals, on
          the phone and on the desktop diary (same component). */}
      <TrackingStreaks />

      <MacroTotals totals={totals.totals} />

      <p className="mike-note" data-testid="diary-count">
        {entries.length === 0 ? "No entries yet" : `${entries.length} food${entries.length === 1 ? "" : "s"} logged`}
      </p>

      <button
        type="button"
        className="mike-row-link"
        onClick={() => dispatch({ type: "navigate", view: "nutrients" })}
      >
        <span className="mike-row-link-label">Daily nutrients</span>
        <span className="mike-row-link-hint" aria-hidden="true">
          ›
        </span>
      </button>

      <hr className="mike-rule" />

      <ResumeCard />

      {MEALS.map((m) => (
        <MealGroup key={m.id} meal={m.id} label={m.label} entries={mealOf(entries, m.id)} />
      ))}

      <DiaryPrompt />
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
        {/* v6: the sticky Log food action is the one dominant primary. A second
            button inside the card would compete with it and duplicate the
            same destination. */}
        <p className="card-body">Use the big Log food button just below.</p>
      </section>
      <p className="card-body muted-note">
        Food ideas appear after you add to your diary. Nothing logged does not mean nothing eaten.
      </p>
    </>
  );
}

export function MealGroup({ meal, label, entries }: { meal: MealSlot; label: string; entries: DiaryEntry[] }) {
  const { dispatch } = useAppState();
  return (
    <section aria-label={label} className="mike-meal" data-meal={meal}>
      <div className="mike-meal-head">
        <p className="mike-meal-title">{label}</p>
        <button type="button" className="mike-meal-add" aria-label={`Add food to ${label}`} onClick={() => dispatch({ type: "openSearch", meal })}>
          +
        </button>
      </div>
      {entries.length === 0 ? (
        <p className="mike-meal-empty">No foods logged</p>
      ) : (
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
  return (
    <>
      {entries.map((e, i) => {
        return (
          <div key={e.id}>
            {i > 0 && <hr className="mike-rule" />}
            <button type="button" className="mike-food-row" onClick={() => onEdit(e)}>
              <span className="mike-food-name">{e.name}</span>
              <span className="mike-food-portion">{portionText(e)}</span>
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
