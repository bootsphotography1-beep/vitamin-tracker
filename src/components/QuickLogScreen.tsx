import { useMemo, useState } from "react";
import "../styles/quick-log-selection.css";
import { useAppState, labelMeal } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { CompactMacros } from "./CompactMacroLine";
import { MEALS, type MealSlot } from "../lib/nutrition";
import { addDays, formatShort, isFuture, relativeLabel } from "../lib/dates";
import {
  coveredPortionKeys,
  formatGrams,
  hasPick,
  mealShortcuts,
  portionKey,
  rankMealsByMeal,
  rankRecentByMeal,
  recentShortcuts,
  resolveSelection,
  savedShortcuts,
  shortcutKcal,
  type MealShortcut,
  type QuickLogPick,
  type QuickLogTab,
  type RecentShortcut,
  type SavedShortcut,
} from "../lib/quickLog";
import { ThemedIcon } from "./ui/ThemedIcon";
import { FieldIcon } from "./ui/FieldIcon";
import { FavouriteStar, FoodRowIcon } from "./ui/FoodRowIcon";
import { favouriteAdd, useFavouriteCatalogReady, useFavouriteFoods } from "../lib/foodFavourites";
import { MikeSelect } from "./ui/MikeSelect";
import { QuickLogActions } from "./StickyActions";
import { haptic } from "../lib/haptics";
import type { Food } from "../data/foodTypes";

/** Quick Log: real recent foods, saved portions and past meals, with an
 *  explicit destination. Opening it never records anything. */
export function QuickLogScreen() {
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { quickLog } = state;
  const reviewing = quickLog.reviewingMeal === true && quickLog.selection.some((pick) => pick.kind === "meal");
  // Favourites is a list of its own beside the three stored tabs. It is a view
  // choice only: picking it never changes the stored tab or the selection.
  const [favouritesOpen, setFavouritesOpen] = useState(false);
  const current: QuickLogTab | "favourites" = favouritesOpen ? "favourites" : quickLog.tab;

  return (
    <>
      <LogHead />
      <Destination />
      {reviewing ? null : (
        <>
          <MealSelect />
          <LogSearchField />
          <LogActions />
          <LogUsuals getFood={getFood} />
        </>
      )}
      {reviewing ? (
        <LaterDayConfirmation getFood={getFood} />
      ) : (
        <>
          <div className="chip-row ql-tabs" role="tablist" aria-label="Quick log lists">
            <Tab id="recent" label="Recent" current={current} onPicked={() => setFavouritesOpen(false)} />
            <Tab id="saved" label="Saved" current={current} onPicked={() => setFavouritesOpen(false)} />
            <Tab id="meals" label="Meals" current={current} onPicked={() => setFavouritesOpen(false)} />
            <Tab id="favourites" label="Favourites" current={current} onPicked={() => setFavouritesOpen(true)} />
          </div>
          {current === "favourites" ? (
            <FavouriteList getFood={getFood} />
          ) : current === "recent" ? (
            <RecentList getFood={getFood} />
          ) : current === "saved" ? (
            <SavedList getFood={getFood} />
          ) : (
            <MealList getFood={getFood} />
          )}
        </>
      )}
    </>
  );
}

/** Repeating a meal into a LATER day needs the new date and slot confirmed
 *  (design: Log this lunch again?). The confirmation states exactly where
 *  the foods will land, and nothing is logged until it is accepted. When the
 *  batch holds more than that one meal, it lists every food that will be
 *  logged, so the review and the commit agree. */
function LaterDayConfirmation({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state, dispatch } = useAppState();
  const { quickLog } = state;
  const resolved = useMemo(
    () =>
      resolveSelection(quickLog.selection, {
        diary: state.diary,
        savedPortions: state.savedPortions,
        getFood,
        meal: quickLog.meal,
      }),
    [quickLog.selection, quickLog.meal, state.diary, state.savedPortions, getFood],
  );
  const onlyMeal = quickLog.selection.length === 1 && quickLog.selection[0].kind === "meal" ? quickLog.selection[0] : null;

  const destination = `${relativeLabel(quickLog.date)}, ${formatShort(quickLog.date)}`;

  return (
    <section className="fm-card" data-testid="ql-later-day">
      <div className="screen-head">
        <h2 className="heading">
          {onlyMeal
            ? `Log this ${labelMeal(onlyMeal.meal).toLowerCase()} again?`
            : `Log ${resolved.items.length} selected food${resolved.items.length === 1 ? "" : "s"}?`}
        </h2>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={() => dispatch({ type: "reviewQuickLogMeal", reviewing: false })}
        >
          <FieldIcon name="close" size={18} />
        </button>
      </div>
      {onlyMeal ? (
        <p className="fm-body">
          Repeating {labelMeal(onlyMeal.meal).toLowerCase()} from {formatShort(onlyMeal.date)}
        </p>
      ) : null}
      <div>
        {resolved.items.map((item, index) => (
          <div key={`${item.foodId}|${item.grams}|${index}`} className="fm-row">
            <span className="fm-row-text">
              <span className="fm-row-title">{item.food?.name ?? item.name}</span>
              <span className="fm-row-sub">{formatGrams(item.grams)} g</span>
            </span>
          </div>
        ))}
      </div>
      <p className="fm-body">
        These foods will go into {destination} · {labelMeal(quickLog.meal)}
      </p>
      <div className="fm-actions">
        <QuickLogActions confirmed />
      </div>
    </section>
  );
}

/** The Log sheet's title names the meal the food will land in. */
function LogHead() {
  const { state, dispatch } = useAppState();
  return (
    <div className="screen-head">
      <h1 className="heading">Log to {labelMeal(state.quickLog.meal)}</h1>
      <button
        type="button"
        className="mike-close-btn"
        aria-label="Close"
        onClick={() => dispatch({ type: "closeQuickLog" })}
      >
        <FieldIcon name="close" size={18} />
      </button>
    </div>
  );
}

/** The meal the food lands in, as a dropdown. Choosing one never logs anything
 *  and never changes what is already selected. */
function MealSelect() {
  const { state, dispatch } = useAppState();
  return (
    <div className="ql-meal-select">
      <MikeSelect
        id="ql-meal"
        testId="ql-meal-select"
        ariaLabel="Meal"
        value={state.quickLog.meal}
        options={MEALS.map((m) => ({ value: m.id, label: m.label }))}
        onChange={(next) => {
          haptic("selection");
          dispatch({ type: "setQuickLogMeal", meal: next as MealSlot });
        }}
      />
    </div>
  );
}

/** Opens the full search. The field is a door, not an input, so the Log
 *  sheet stays one screen. */
function LogSearchField() {
  const { dispatch } = useAppState();
  return (
    <button
      type="button"
      className="ql-log-field"
      onClick={() => {
        haptic("light");
        dispatch({ type: "openSearch" });
      }}
    >
      <FieldIcon name="search" size={18} />
      <span>Search foods, brands, recipes</span>
    </button>
  );
}

/** Scan opens search with the barcode scanner up, Photo opens it with the
/** Big one-tap shortcuts for logging. Scan jumps right into the camera barcode
 *  reader when available. Ask Mike closes the sheet and opens the chat. */
function LogActions() {
  const { dispatch } = useAppState();
  return (
    <div className="ql-log-actions">
      <button
        type="button"
        className="ql-log-action"
        onClick={() => {
          haptic("light");
          dispatch({ type: "openSearch", autoScan: true });
        }}
      >
        <FieldIcon name="scan" size={22} />
        <span>Scan</span>
      </button>
      <button
        type="button"
        className="ql-log-action"
        onClick={() => {
          haptic("light");
          dispatch({ type: "closeQuickLog" });
          dispatch({ type: "openMikeChat" });
        }}
      >
        <FieldIcon name="mikeChat" size={22} />
        <span>Ask Mike</span>
      </button>
    </div>
  );
}

/** The usuals for the destination meal: the foods logged most often in this
 *  meal slot, most frequent first, at the portions they were logged at. */
function LogUsuals({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  const { meal } = state.quickLog;
  const covered = useCoveredPortions(getFood);
  const usuals = useMemo(() => {
    const counts = new Map<string, { foodId: string; grams: number; name: string; count: number }>();
    for (const group of mealShortcuts(state.diary, getFood, { limit: Number.MAX_SAFE_INTEGER })) {
      if (group.meal !== meal) continue;
      for (const item of group.items) {
        const key = `${item.foodId}|${item.grams}`;
        const seen = counts.get(key);
        if (seen) seen.count += 1;
        else counts.set(key, { foodId: item.foodId, grams: item.grams, name: item.name, count: 1 });
      }
    }
    return [...counts.values()]
      .map((u) => ({ ...u, food: getFood(u.foodId) }))
      .filter((u) => u.food)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
  }, [state.diary, getFood, meal]);
  if (usuals.length === 0) return null;
  const mealName = labelMeal(meal).toLowerCase();
  return (
    <section className="ql-usuals" aria-label={`Your usuals for ${mealName}`}>
      <p className="ql-list-label">Your usuals for {mealName}</p>
      {usuals.map((usual) => {
        const name = usual.food?.name ?? usual.name;
        return (
          <div key={`${usual.foodId}|${usual.grams}`} className="ql-usual-row">
            <FoodRowIcon size={36} id={usual.foodId} name={name} />
            <span className="food-content">
              <span className="food-name">{name}</span>
              <span className="food-sub">
                <span>{formatGrams(usual.grams)} g · logged {usual.count}×</span>
                <span className="mike-sub-dot" aria-hidden="true">·</span>
                <CompactMacros per100g={usual.food?.per100g} grams={usual.grams} />
              </span>
            </span>
            {kcalLine(usual.food, usual.grams)}
            <FavouriteStar foodId={usual.foodId} name={name} qualifier={usual.food?.qualifier} />
            <PickButton
              pick={{ kind: "recent", foodId: usual.foodId, grams: usual.grams }}
              name={name}
              covered={covered.has(portionKey(usual.foodId, usual.grams))}
            />
          </div>
        );
      })}
    </section>
  );
}

/** The destination is explicit and editable: the selected diary date (never
 *  silently replaced with today) and the meal the food will land in. */
function Destination() {
  const { state, dispatch } = useAppState();
  const { quickLog } = state;
  const { date } = quickLog;
  return (
    <div className="ql-destination" role="group" aria-label="Where this will be logged">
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
    </div>
  );
}

function Tab({
  id,
  label,
  current,
  onPicked,
}: {
  id: QuickLogTab | "favourites";
  label: string;
  current: QuickLogTab | "favourites";
  onPicked: () => void;
}) {
  const { dispatch } = useAppState();
  return (
    <button
      type="button"
      role="tab"
      aria-selected={current === id ? "true" : "false"}
      className={`chip${current === id ? " chip-selected" : ""}`}
      onClick={() => {
        onPicked();
        if (id !== "favourites") dispatch({ type: "setQuickLogTab", tab: id });
      }}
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

/** The food + amount keys the batch already covers, so a row for a portion
 *  that is already in it reads as included instead of adding a duplicate. */
function useCoveredPortions(getFood: (id: string) => Food | undefined): Set<string> {
  const { state } = useAppState();
  const { quickLog } = state;
  return useMemo(
    () =>
      coveredPortionKeys(
        resolveSelection(quickLog.selection, {
          diary: state.diary,
          savedPortions: state.savedPortions,
          getFood,
          meal: quickLog.meal,
        }),
      ),
    [quickLog.selection, quickLog.meal, state.diary, state.savedPortions, getFood],
  );
}

/** The + beside a row's kcal. It adds the row to the batch; tapping it again
 *  takes the row back out. A portion another pick already supplies shows as
 *  included and cannot be added twice. */
function PickButton({
  pick,
  name,
  covered = false,
  disabled = false,
}: {
  pick: QuickLogPick;
  name: string;
  covered?: boolean;
  disabled?: boolean;
}) {
  const { state, dispatch } = useAppState();
  const added = hasPick(state.quickLog.selection, pick);
  const includedElsewhere = covered && !added;
  const on = added || includedElsewhere;
  return (
    <button
      type="button"
      className={`ql-pick${on ? " ql-pick-on" : ""}`}
      data-testid="ql-pick"
      aria-pressed={on ? "true" : "false"}
      aria-label={added ? `Remove ${name}` : includedElsewhere ? `${name} is already selected` : `Add ${name}`}
      disabled={disabled || includedElsewhere}
      onClick={() => {
        haptic("selection", { webFallback: true });
        dispatch({ type: "toggleQuickLogPick", pick });
      }}
    >
      <span className="ql-pick-disc" aria-hidden="true">
        <FieldIcon name={on ? "check" : "plus"} size={18} />
      </span>
    </button>
  );
}

function RecentList({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  const covered = useCoveredPortions(getFood);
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
      />
    );
  }
  return (
    <div className="ql-list">
      <p className="ql-list-label">Recently logged</p>
      {items.map((item) => (
        <RecentRow key={item.key} item={item} covered={covered.has(portionKey(item.foodId, item.grams))} />
      ))}
    </div>
  );
}

function RecentRow({ item, covered }: { item: RecentShortcut; covered: boolean }) {
  const unavailable = !item.food;
  const name = item.food?.name ?? item.name;
  return (
    <div className="ql-row ql-row-pick">
      <div className="food-row ql-row-main">
        <FoodRowIcon size={36} id={item.foodId} name={name} />
        <span className="food-content">
          <span className="food-name">{name}</span>
          <span className="food-sub">
            <span>
              {formatGrams(item.grams)} g
              {unavailable ? " · no longer available" : ""}
            </span>
            {!unavailable ? (
              <>
                <span className="mike-sub-dot" aria-hidden="true">·</span>
                <CompactMacros per100g={item.food?.per100g} grams={item.grams} />
              </>
            ) : null}
          </span>
        </span>
        {kcalLine(item.food, item.grams)}
      </div>
      <FavouriteStar foodId={item.foodId} name={name} qualifier={item.qualifier} />
      <PickButton
        pick={{ kind: "recent", foodId: item.foodId, grams: item.grams }}
        name={name}
        covered={covered}
        disabled={unavailable}
      />
    </div>
  );
}

function SavedList({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  const covered = useCoveredPortions(getFood);
  const items = useMemo(
    () => savedShortcuts(state.savedPortions, getFood),
    [state.savedPortions, getFood],
  );
  if (items.length === 0) {
    return (
      <EmptyShortcuts
        title="No saved portions yet"
        body="Save a portion to pin that food and amount, ready for next time."
      />
    );
  }
  return (
    <div className="ql-list">
      <p className="ql-list-label">Saved by you</p>
      {items.map((item) => (
        <SavedRow key={item.portion.id} item={item} covered={covered.has(portionKey(item.portion.foodId, item.portion.grams))} />
      ))}
    </div>
  );
}

/** A saved row adds with its +. Tapping the row itself opens its management
 *  (change the portion, remove it); that never adds anything to the batch. */
function SavedRow({ item, covered }: { item: SavedShortcut; covered: boolean }) {
  const { state, dispatch } = useAppState();
  const [managing, setManaging] = useState(false);
  const unavailable = !item.food;
  const name = item.food?.name ?? item.portion.name;
  return (
    <div className="ql-row ql-row-pick-wrap">
      <div className="ql-row-pick">
        <button
          type="button"
          className="food-row ql-row-main"
          aria-expanded={managing ? "true" : "false"}
          aria-label={`${name}, manage saved portion`}
          onClick={() => setManaging((open) => !open)}
        >
          <FoodRowIcon size={36} id={item.portion.foodId} name={name} />
          <span className="food-content">
            <span className="food-name">{name}</span>
            <span className="food-sub">
              <span>
                {formatGrams(item.portion.grams)} g · saved portion
                {unavailable ? " · no longer available" : ""}
              </span>
              {!unavailable ? (
                <>
                  <span className="mike-sub-dot" aria-hidden="true">·</span>
                  <CompactMacros per100g={item.food?.per100g} grams={item.portion.grams} />
                </>
              ) : null}
            </span>
          </span>
          {kcalLine(item.food, item.portion.grams)}
        </button>
        <FavouriteStar foodId={item.portion.foodId} name={name} qualifier={item.portion.qualifier} />
        <PickButton
          pick={{ kind: "saved", savedId: item.portion.id }}
          name={name}
          covered={covered}
          disabled={unavailable}
        />
      </div>
      {managing && (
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
  const { state } = useAppState();
  const added = hasPick(state.quickLog.selection, { kind: "meal", date: item.date, meal: item.meal });
  const title = `${relativeLabel(item.date)}\u2019s ${labelMeal(item.meal).toLowerCase()}`;

  return (
    <section className={`ql-row ql-meal${added ? " ql-row-added" : ""}`} aria-label={`Meal from ${item.date}`}>
      <div className="ql-meal-head ql-row-pick">
        <span className="food-content">
          <span className="ql-meal-title">{title}</span>
          <span className="food-sub">
            {item.items.length} food{item.items.length === 1 ? "" : "s"} · same portions
            {item.available ? "" : " · no longer available"}
          </span>
        </span>
        <PickButton
          pick={{ kind: "meal", date: item.date, meal: item.meal }}
          name={title}
          disabled={!item.available}
        />
      </div>
      <div className="ql-meal-items">
        {item.items.map((food) => {
          const resolved = getFood(food.foodId);
          return (
            <div key={food.entryId} className="ql-meal-item">
              <FoodRowIcon size={36} id={food.foodId} name={resolved?.name ?? food.name} />
              <span className="food-content">
                <span className="food-name">{resolved?.name ?? food.name}</span>
                <span className="food-sub">
                  {formatGrams(food.grams)} g · {resolved?.source === "label" ? "Your label" : "USDA"}
                </span>
              </span>
              {kcalLine(resolved, food.grams)}
              <FavouriteStar foodId={food.foodId} name={resolved?.name ?? food.name} qualifier={food.qualifier} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The starred foods, newest star first. Each adds through the same + as the
 *  other lists, at the portion the person last logged or saved; a food with no
 *  such portion opens its portion page instead of guessing an amount. */
function FavouriteList({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  const favourites = useFavouriteFoods();
  // A favourite from the lazily loaded catalogue resolves once it has loaded.
  const catalogReady = useFavouriteCatalogReady(favourites);
  const covered = useCoveredPortions(getFood);
  const rows = useMemo(
    () =>
      favourites.map((fav) => ({
        fav,
        food: getFood(fav.foodId),
        add: favouriteAdd(fav.foodId, state.diary, state.savedPortions),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [favourites, getFood, state.diary, state.savedPortions, catalogReady],
  );
  if (rows.length === 0) {
    return (
      <EmptyShortcuts
        title="No favourites yet"
        body="Tap the star beside any food to keep it here, ready to add."
      />
    );
  }
  return (
    <div className="ql-list" data-testid="ql-favourites">
      <p className="ql-list-label">Favourites</p>
      {rows.map(({ fav, food, add }) => (
        <FavouriteRow
          key={fav.foodId}
          foodId={fav.foodId}
          name={food?.name ?? fav.name}
          qualifier={food?.qualifier ?? fav.qualifier}
          food={food}
          add={add}
          covered={add.kind === "pick" && covered.has(portionKey(fav.foodId, add.grams))}
        />
      ))}
    </div>
  );
}

function FavouriteRow({
  foodId,
  name,
  qualifier,
  food,
  add,
  covered,
}: {
  foodId: string;
  name: string;
  qualifier?: string;
  food: Food | undefined;
  add: ReturnType<typeof favouriteAdd>;
  covered: boolean;
}) {
  const { state, dispatch } = useAppState();
  const unavailable = !food;
  return (
    <div className="ql-row ql-row-pick" data-testid="ql-favourite-row">
      <div className="food-row ql-row-main">
        <FoodRowIcon size={36} id={foodId} name={name} />
        <span className="food-content">
          <span className="food-name">{name}</span>
          <span className="food-sub">
            {add.kind === "pick" ? (
              <>
                <span>
                  {formatGrams(add.grams)} g · last portion
                  {unavailable ? " · no longer available" : ""}
                </span>
                {!unavailable ? (
                  <>
                    <span className="mike-sub-dot" aria-hidden="true">·</span>
                    <CompactMacros per100g={food?.per100g} grams={add.grams} />
                  </>
                ) : null}
              </>
            ) : (
              <span>{unavailable ? "No longer available" : "Choose an amount"}</span>
            )}
          </span>
        </span>
        {add.kind === "pick" ? kcalLine(food, add.grams) : null}
      </div>
      <FavouriteStar foodId={foodId} name={name} qualifier={qualifier} />
      {add.kind === "pick" ? (
        <PickButton pick={add.pick} name={name} covered={covered} disabled={unavailable} />
      ) : (
        <button
          type="button"
          className="ql-pick"
          data-testid="ql-favourite-choose"
          aria-label={`Choose amount for ${name}`}
          disabled={unavailable}
          onClick={() => {
            haptic("light");
            dispatch({ type: "openPortion", target: { foodId, meal: state.quickLog.meal } });
          }}
        >
          <span className="ql-pick-disc" aria-hidden="true">
            <FieldIcon name="plus" size={18} />
          </span>
        </button>
      )}
    </div>
  );
}

function EmptyShortcuts({ title, body, note }: { title: string; body: string; note?: string }) {
  return (
    <section className="state-card ql-empty" aria-live="polite">
      <p className="entry-card-title">{title}</p>
      <p className="entry-card-body">{body}</p>
      {note ? <p className="state-card-body">{note}</p> : null}
    </section>
  );
}
