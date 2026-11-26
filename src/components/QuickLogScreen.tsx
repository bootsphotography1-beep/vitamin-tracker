import { useMemo } from "react";
import { useAppState, labelMeal } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { MEALS, type MealSlot } from "../lib/nutrition";
import { addDays, formatShort, isFuture, relativeLabel } from "../lib/dates";
import {
  findSavedPortion,
  formatGrams,
  mealShortcuts,
  NO_SELECTION,
  rankMealsByMeal,
  rankRecentByMeal,
  recentShortcuts,
  savedShortcuts,
  shortcutKcal,
  type MealShortcut,
  type QuickLogTab,
  type RecentShortcut,
  type SavedShortcut,
} from "../lib/quickLog";
import { ThemedIcon } from "./ui/ThemedIcon";
import { FieldIcon } from "./ui/FieldIcon";
import { MealIcon } from "./ui/MealIcon";
import { MikeSelect } from "./ui/MikeSelect";
import { QuickLogActions } from "./StickyActions";
import type { Food } from "../data/foodTypes";

/** Quick Log: real recent foods, saved portions and past meals, with an
 *  explicit destination. Opening it never records anything. */
export function QuickLogScreen() {
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { quickLog } = state;
  const pendingMeal = quickLog.reviewingMeal && quickLog.selection.kind === "meal" ? quickLog.selection : null;

  return (
    <>
      <QuickLogHead canSearch={!pendingMeal} />
      <Destination />
      <div className="chip-row ql-tabs" role="tablist" aria-label="Quick log lists">
        <Tab id="recent" label="Recent" current={quickLog.tab} />
        <Tab id="saved" label="Saved" current={quickLog.tab} />
        <Tab id="meals" label="Meals" current={quickLog.tab} />
      </div>
      {pendingMeal ? (
        <LaterDayConfirmation
          source={pendingMeal}
          getFood={getFood}
        />
      ) : quickLog.tab === "recent" ? (
        <RecentList getFood={getFood} />
      ) : quickLog.tab === "saved" ? (
        <SavedList getFood={getFood} />
      ) : (
        <MealList getFood={getFood} />
      )}
    </>
  );
}

/** Repeating a meal into a LATER day needs the new date and slot confirmed
 *  (design: Log this lunch again?). The confirmation states exactly where
 *  the foods will land, and nothing is logged until it is accepted. */
function LaterDayConfirmation({
  source,
  getFood,
}: {
  source: { date: string; meal: MealSlot };
  getFood: (id: string) => Food | undefined;
}) {
  const { state, dispatch } = useAppState();
  const { quickLog } = state;
  const group = useMemo(
    () =>
      mealShortcuts(state.diary, getFood, { limit: Number.MAX_SAFE_INTEGER }).find(
        (g) => g.date === source.date && g.meal === source.meal,
      ),
    [state.diary, getFood, source.date, source.meal],
  );

  const destination = `${relativeLabel(quickLog.date)}, ${formatShort(quickLog.date)}`;

  return (
    <section className="fm-card" data-testid="ql-later-day">
      <div className="screen-head">
        <h2 className="heading">Log this {labelMeal(source.meal).toLowerCase()} again?</h2>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={() => dispatch({ type: "reviewQuickLogMeal", reviewing: false })}
        >
          <FieldIcon name="close" size={18} />
        </button>
      </div>
      <p className="fm-body">
        Repeating {labelMeal(source.meal).toLowerCase()} from {formatShort(source.date)}
      </p>
      {group ? (
        <div>
          {group.items.map((item) => (
            <div key={item.entryId} className="fm-row">
              <span className="fm-row-text">
                <span className="fm-row-title">{item.name}</span>
                <span className="fm-row-sub">{formatGrams(item.grams)} g</span>
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <p className="fm-body">
        These foods will go into {destination} · {labelMeal(quickLog.meal)}
      </p>
      <div className="fm-actions">
        <QuickLogActions confirmed />
      </div>
    </section>
  );
}

function QuickLogHead({ canSearch }: { canSearch: boolean }) {
  const { dispatch } = useAppState();
  return (
    <>
      <div className="screen-head">
        <h1 className="heading">Quick log</h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={() => dispatch({ type: "closeQuickLog" })}
        >
          <FieldIcon name="close" size={18} />
        </button>
      </div>
      <p className="screen-sub">Log from recent foods, saved portions, or past meals.</p>
      {canSearch ? (
        <button type="button" className="mike-button mike-button-quiet ql-search" onClick={() => dispatch({ type: "openSearch" })}>
          Search all foods
        </button>
      ) : null}
    </>
  );
}

/** The destination is explicit and editable: the selected diary date (never
 *  silently replaced with today) and the meal the food will land in. */
function Destination() {
  const { state, dispatch } = useAppState();
  const { quickLog } = state;
  const { date } = quickLog;
  return (
    <section className="card ql-destination" aria-label="Where this will be logged">
      <div className="date-row">
        <button
          type="button"
          className="date-arrow"
          aria-label="Previous day"
          onClick={() => dispatch({ type: "setQuickLogDate", date: addDays(date, -1) })}
        >
          <ThemedIcon light="/design-assets/v4/e509f.svg" dark="/design-assets/v4/d7c92.svg" width={20} height={20} style={{ transform: "rotate(180deg)" }} />
        </button>
        <div className="date-button">
          <p className="date-title">
            {relativeLabel(date)} · {formatShort(date)}
          </p>
          <p className="date-sub">Logging to this day</p>
        </div>
        <button
          type="button"
          className="date-arrow"
          aria-label="Next day"
          disabled={isFuture(date)}
          onClick={() => dispatch({ type: "setQuickLogDate", date: addDays(date, 1) })}
        >
          <ThemedIcon light="/design-assets/v4/eff3b.svg" dark="/design-assets/v4/1b921.svg" width={20} height={20} />
        </button>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="quicklog-meal">
          Meal
        </label>
        <MikeSelect
          id="quicklog-meal"
          ariaLabel="Meal"
          value={quickLog.meal}
          options={MEALS.map((m) => ({
            value: m.id,
            label: m.label,
            icon: <MealIcon meal={m.id} size={20} />,
          }))}
          onChange={(next) => dispatch({ type: "setQuickLogMeal", meal: next as MealSlot })}
        />
      </div>
    </section>
  );
}

function Tab({ id, label, current }: { id: QuickLogTab; label: string; current: QuickLogTab }) {
  const { dispatch } = useAppState();
  return (
    <button
      type="button"
      role="tab"
      aria-selected={current === id ? "true" : "false"}
      className={`chip${current === id ? " chip-selected" : ""}`}
      onClick={() => dispatch({ type: "setQuickLogTab", tab: id })}
    >
      {label}
    </button>
  );
}

function kcalLine(food: Food | undefined, grams: number) {
  const kcal = shortcutKcal(food, grams);
  return (
    <span className="food-kcal">
      <span>{kcal == null ? "—" : String(Math.round(kcal))}</span>
      <span className="food-kcal-unit">kcal</span>
    </span>
  );
}

function SelectionMark() {
  return (
    <span className="ql-selection-mark" aria-hidden="true">
      <FieldIcon name="check" size={16} /> Selected
    </span>
  );
}

function RecentList({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  // Ranking never hides a row: the shortcuts that belong to the destination
  // meal lead, everything else stays reachable underneath.
  const items = useMemo(
    () => rankRecentByMeal(recentShortcuts(state.diary, getFood), state.quickLog.meal),
    [state.diary, getFood, state.quickLog.meal],
  );
  if (items.length === 0) {
    return (
      <EmptyShortcuts
        title="Your shortcuts start here"
        body="Once you log a food, its portion appears here. Save your usuals or repeat a meal next time."
        note="Nothing has been logged automatically."
      />
    );
  }
  return (
    <div className="ql-list">
      <p className="ql-list-label">Recently logged</p>
      {items.map((item) => (
        <RecentRow key={item.key} item={item} />
      ))}
    </div>
  );
}

function RecentRow({ item }: { item: RecentShortcut }) {
  const { state, dispatch } = useAppState();
  const selected =
    state.quickLog.selection.kind === "recent" &&
    state.quickLog.selection.foodId === item.foodId &&
    state.quickLog.selection.grams === item.grams;
  const unavailable = !item.food;
  const saved = findSavedPortion(state.savedPortions, item.foodId, item.grams);
  return (
    <div className={`ql-row${selected ? " ql-row-selected" : ""}`}>
      <button
        type="button"
        className="food-row ql-row-main"
        aria-pressed={selected ? "true" : "false"}
        disabled={unavailable}
        onClick={() =>
          dispatch({ type: "selectQuickLog", selection: selected ? NO_SELECTION : { kind: "recent", foodId: item.foodId, grams: item.grams } })
        }
      >
        <span className="food-content">
          <span className="food-name">{item.food?.name ?? item.name}</span>
          <span className="food-sub">
            {formatGrams(item.grams)} g · last used portion
            {unavailable ? " · no longer available" : ""}
          </span>
        </span>
        {kcalLine(item.food, item.grams)}
        {selected ? <SelectionMark /> : null}
      </button>
      {selected && (
        <div className="ql-row-actions">
          <button
            type="button"
            className="text-link"
            onClick={() =>
              dispatch({
                type: "openPortion",
                target: { foodId: item.foodId, meal: state.quickLog.meal, presetGrams: item.grams },
              })
            }
          >
            Change portion
          </button>
          <button
            type="button"
            className="text-link"
            disabled={saved != null || unavailable}
            onClick={() =>
              dispatch({
                type: "saveSavedPortion",
                portion: {
                  id: `saved-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                  foodId: item.foodId,
                  grams: item.grams,
                  name: item.food?.name ?? item.name,
                  qualifier: item.food?.qualifier,
                  savedAt: Date.now(),
                },
              })
            }
          >
            {saved ? "Saved portion" : "Save portion"}
          </button>
        </div>
      )}
    </div>
  );
}

function SavedList({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  const items = useMemo(
    () => savedShortcuts(state.savedPortions, getFood),
    [state.savedPortions, getFood],
  );
  if (items.length === 0) {
    return (
      <EmptyShortcuts
        title="No saved portions yet"
        body="Save a portion to pin that food and amount, ready for next time."
        note="Saving a portion never changes your diary."
      />
    );
  }
  return (
    <div className="ql-list">
      <p className="ql-list-label">Saved by you</p>
      {items.map((item) => (
        <SavedRow key={item.portion.id} item={item} />
      ))}
    </div>
  );
}

function SavedRow({ item }: { item: SavedShortcut }) {
  const { state, dispatch } = useAppState();
  const selected =
    state.quickLog.selection.kind === "saved" && state.quickLog.selection.savedId === item.portion.id;
  const unavailable = !item.food;
  return (
    <div className={`ql-row${selected ? " ql-row-selected" : ""}`}>
      <button
        type="button"
        className="food-row ql-row-main"
        aria-pressed={selected ? "true" : "false"}
        disabled={unavailable}
        onClick={() =>
          dispatch({ type: "selectQuickLog", selection: selected ? NO_SELECTION : { kind: "saved", savedId: item.portion.id } })
        }
      >
        <span className="food-content">
          <span className="food-name">{item.food?.name ?? item.portion.name}</span>
          <span className="food-sub">
            {formatGrams(item.portion.grams)} g · saved portion
            {unavailable ? " · no longer available" : ""}
          </span>
        </span>
        {kcalLine(item.food, item.portion.grams)}
        {selected ? <SelectionMark /> : null}
      </button>
      {selected && (
        <div className="ql-row-actions">
          <button
            type="button"
            className="text-link ql-action-safe"
            onClick={() =>
              dispatch({
                type: "openPortion",
                target: {
                  foodId: item.portion.foodId,
                  meal: state.quickLog.meal,
                  presetGrams: item.portion.grams,
                },
              })
            }
          >
            Change portion
          </button>
          <button
            type="button"
            className="text-link text-link-danger"
            onClick={() => dispatch({ type: "removeSavedPortion", id: item.portion.id })}
          >
            Remove saved
          </button>
        </div>
      )}
    </div>
  );
}

function MealList({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  const items = useMemo(
    () =>
      rankMealsByMeal(
        mealShortcuts(state.diary, getFood, {
          excludeDate: state.quickLog.date,
          excludeMeal: state.quickLog.meal,
        }),
        state.quickLog.meal,
      ),
    [state.diary, getFood, state.quickLog.date, state.quickLog.meal],
  );
  if (items.length === 0) {
    return (
      <EmptyShortcuts
        title="No past meals yet"
        body="Log a meal once and you can repeat it here, with its foods and portions."
        note="Repeating a meal adds fresh entries to the meal you choose."
      />
    );
  }
  return (
    <div className="ql-list">
      {items.map((item) => (
        <MealCard key={item.key} item={item} getFood={getFood} />
      ))}
    </div>
  );
}

function MealCard({
  item,
  getFood,
}: {
  item: MealShortcut;
  getFood: (id: string) => Food | undefined;
}) {
  const { state, dispatch } = useAppState();
  const selected =
    state.quickLog.selection.kind === "meal" &&
    state.quickLog.selection.date === item.date &&
    state.quickLog.selection.meal === item.meal;

  const select = () => {
    dispatch({ type: "selectQuickLog", selection: selected ? NO_SELECTION : { kind: "meal", date: item.date, meal: item.meal } });
  };

  return (
    <section className={`ql-row ql-meal${selected ? " ql-row-selected" : ""}`} aria-label={`Meal from ${item.date}`}>
      <button
        type="button"
        className="ql-meal-head"
        aria-pressed={selected ? "true" : "false"}
        disabled={!item.available}
        onClick={select}
      >
        <span className="food-content">
          <span className="ql-meal-title">
            {relativeLabel(item.date)}&rsquo;s {labelMeal(item.meal).toLowerCase()}
          </span>
          <span className="food-sub">
            {item.items.length} food{item.items.length === 1 ? "" : "s"} · same portions
            {item.available ? "" : " · no longer available"}
          </span>
        </span>
        {selected ? <SelectionMark /> : null}
      </button>
      <div className="ql-meal-items">
        {item.items.map((food) => {
          const resolved = getFood(food.foodId);
          return (
            <div key={food.entryId} className="ql-meal-item">
              <span className="food-content">
                <span className="food-name">{resolved?.name ?? food.name}</span>
                <span className="food-sub">
                  {formatGrams(food.grams)} g · {resolved?.source === "label" ? "Your label" : "USDA"}
                </span>
              </span>
              {kcalLine(resolved, food.grams)}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function EmptyShortcuts({ title, body, note }: { title: string; body: string; note: string }) {
  return (
    <section className="state-card state-card-blue ql-empty" aria-live="polite">
      <p className="entry-card-title">{title}</p>
      <p className="entry-card-body">{body}</p>
      <p className="state-card-body">{note}</p>
    </section>
  );
}
