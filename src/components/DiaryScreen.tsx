import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { computeTotals, MEALS, percentOfDailyValue, type MealSlot } from "../lib/nutrition";

const MEAL_COLOR: Record<MealSlot, string> = {
  breakfast: "amber",
  lunch: "teal",
  dinner: "plum",
  snacks: "terracotta",
};
import { relativeLabel } from "../lib/dates";
import { DiaryPrompt } from "./DiaryPrompt";
import { useFoodResolver, mealOf } from "../lib/foods";
import { NUTRIENT_MAP, REFERENCE_NUTRIENTS } from "../data/nutrients";
import { DateNav } from "./DateNav";
import { ThemedIcon } from "./ui/ThemedIcon";
import { sourceUrl } from "../lib/format";
import type { DiaryEntry } from "../lib/storage";

export function DiaryScreen() {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const date = state.selectedDate;
  const entries = state.diary.filter((e) => e.date === date);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);
  const isToday = relativeLabel(date) === "Today";

  return (
    <>
      <DateNav />

      <section className="card summary-card" aria-label="Daily nutrition summary">
        <div className="summary-head">
          <p className="summary-label">NUTRITION SO FAR</p>
          <p className="summary-count">{entries.length === 0 ? "No entries yet" : `${entries.length} food${entries.length === 1 ? "" : "s"} logged`}</p>
        </div>
        <div className="summary-totals">
          <Stat value={totals.totals.energy.sum} unit="kcal" label="kcal logged" />
          <Stat value={totals.totals.protein.sum} unit="g" label="Protein" />
          <Stat value={totals.totals.fiber.sum} unit="g" label="Fiber" />
        </div>
        <div className="divider" />
        {REFERENCE_NUTRIENTS.slice(0, 3).map((id) => (
          <ReferenceRow key={id} nutrientId={id} total={totals.totals[id]} />
        ))}
        <button type="button" className="micro-link" onClick={() => dispatch({ type: "navigate", view: "nutrients" })}>
          General daily references · View nutrients
        </button>
      </section>

      <DiaryPrompt />

      {entries.length === 0 ? (
        <EmptyState />
      ) : (
        <section className="card rec-preview">
          <p className="card-kicker">A LITTLE MORE BALANCE</p>
          <button type="button" className="rec-preview-title" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>
            <span className="rec-preview-text">{previewTitle(totals.totals.calcium.sum == null ? null : totals.totals.calcium, isToday)}</span>
            <ThemedIcon
              light="/design-assets/v4/4a5fd.svg"
              dark="/design-assets/v4/13112.svg"
              width={20}
              height={20}
            />
          </button>
          <p className="card-body">
            {isToday
              ? `Based on what you've logged so far. Explore foods that add to what you have logged.`
              : "Explore foods that add to what you have logged."}
          </p>
        </section>
      )}

      <div className="meals-heading">
        <p className="heading">Your meals</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "openSearch" })}>
          Add food
        </button>
      </div>

      {MEALS.map((m) => (
        <MealGroup key={m.id} meal={m.id} label={m.label} entries={mealOf(entries, m.id)} />
      ))}

      {state.demo && (
        <button type="button" className="micro-link micro-link-left" onClick={() => dispatch({ type: "clearDemo" })}>
          Clear sample diary
        </button>
      )}
    </>
  );
}

function previewTitle(calcium: import("../lib/nutrition").NutrientTotal | null, isToday: boolean): string {
  const pct = calcium ? percentOfDailyValue(calcium) : null;
  if (pct == null) return "See what your day looks like";
  if (pct < 40) return isToday ? `Room for calcium today` : `Room for calcium`;
  return "Explore foods that add to what you have logged";
}

function Stat({ value, unit, label }: { value: number | null; unit: string; label: string }) {
  return (
    <div className="stat">
      <p className="stat-value">{value == null ? "—" : unit === "kcal" ? Math.round(value) : `${Math.round(value * 10) / 10} ${unit}`}</p>
      <p className="stat-label">{label}</p>
    </div>
  );
}

function ReferenceRow({ nutrientId, total }: { nutrientId: string; total: import("../lib/nutrition").NutrientTotal }) {
  const pct = percentOfDailyValue(total);
  const unknown = total.sum == null;
  return (
    <div className="ref-row">
      <p className="ref-name">{NUTRIENT_MAP[nutrientId as keyof typeof NUTRIENT_MAP].label}</p>
      <div className={`ref-track${unknown ? " ref-unknown" : ""}`} style={{ width: 118 }}>
        <div className={`ref-fill${unknown ? " ref-fill-unknown" : ""}`} style={{ width: unknown ? "6px" : `${Math.max(Math.min(pct ?? 0, 100), 1)}%` }} />
      </div>
      <p className="ref-pct">{pct == null ? "—" : `${Math.round(pct)}%`}</p>
    </div>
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
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  return (
    <section aria-label={label} className="meal-group" data-meal={meal}>
      <div className="meal-header" style={{ background: `var(--color-${MEAL_COLOR[meal]}Soft)`, borderLeft: `4px solid var(--color-${MEAL_COLOR[meal]})` }}>
        <p className="meal-title">{label}</p>
        <p className="meal-count">{entries.length === 0 ? "Add food" : `${entries.length} food${entries.length === 1 ? "" : "s"}`}</p>
        <button type="button" className="meal-add" aria-label={`Add food to ${label}`} onClick={() => dispatch({ type: "openSearch", meal })}>
          +
        </button>
      </div>
      {entries.length === 0 ? (
        <p className="meal-empty">{label === "Breakfast" || label === "Lunch" ? "Add food when you are ready." : "Add " + label.toLowerCase() + " when you are ready."}</p>
      ) : (
        <FoodList
          entries={entries}
          getFood={getFood}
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
  getFood,
  onEdit,
}: {
  entries: DiaryEntry[];
  getFood: (id: string) => import("../data/foodTypes").Food | undefined;
  onEdit: (entry: DiaryEntry) => void;
}) {
  return (
    <>
      {entries.map((e, i) => {
        const food = getFood(e.foodId);
        const kcal = food?.per100g.energy ?? null;
        const kcalTotal = kcal == null ? null : (kcal * e.grams) / 100;
        return (
          <div key={e.id}>
            {i > 0 && <div className="divider row-divider" />}
            <button type="button" className="food-row" onClick={() => onEdit(e)}>
              <span className="food-content">
                <span className="food-name">{e.name}</span>
                <span className="food-sub">
                  {describePortion(e, food)} · {food?.source === "label" ? "Your label" : "USDA"}
                </span>
              </span>
              <span className="food-kcal">
                <span>{kcalTotal == null ? "—" : String(Math.round(kcalTotal))}</span>
                <span className="food-kcal-unit">kcal</span>
              </span>
            </button>
          </div>
        );
      })}
    </>
  );
}

function describePortion(e: DiaryEntry, food: import("../data/foodTypes").Food | undefined): string {
  const s = food?.servings.find((sv) => sv.grams === e.grams);
  if (s) return s.label;
  return `${Math.round(e.grams * 10) / 10} g`;
}

export { sourceUrl };
