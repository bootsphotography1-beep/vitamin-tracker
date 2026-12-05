import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import "../styles/quick-log-selection.css";
import "../styles/quick-log-a.css";
import { useAppState, labelMeal } from "../state/AppStateContext";
import { useAuthOptional } from "../state/AuthContext";
import { useFoodResolver } from "../lib/foods";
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
  type RecentShortcut,
  type SavedShortcut,
} from "../lib/quickLog";
import { Icon } from "./ui/Icon";
import { FavouriteStar, FoodRowIcon } from "./ui/FoodRowIcon";
import { favouriteAdd, useFavouriteCatalogReady, useFavouriteFoods } from "../lib/foodFavourites";
import { QuickLogActions } from "./StickyActions";
import { haptic } from "../lib/haptics";
import type { Food } from "../data/foodTypes";

type ListFilter = "all" | "favourites" | "meals";

/** Quick Log, Variant A "Search first" (owner, 2026-12-05): a meal and day pill,
 *  the search door with scan inset, a quiet Ask Mike link, then one list of
 *  recents and saved portions with All / Favourites / Meals chips. Rows add to
 *  a batch; the sticky bar appears only once something is picked. Opening it
 *  never records anything. */
export function QuickLogScreen() {
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { quickLog } = state;
  const reviewing = quickLog.reviewingMeal === true && quickLog.selection.some((pick) => pick.kind === "meal");
  // Favourites is a view choice only: picking it never changes the stored tab or
  // the selection. All is the stored "recent" list (saved portions are folded in).
  const [favouritesOpen, setFavouritesOpen] = useState(false);
  const filter: ListFilter = favouritesOpen ? "favourites" : quickLog.tab === "meals" ? "meals" : "all";

  return (
    <div className="qla">
      <LogHead />
      {reviewing ? (
        <LaterDayConfirmation getFood={getFood} />
      ) : (
        <>
          <SearchDoor />
          <AskMikeLink />
          <section className="qla-list" aria-label="Foods to add">
            <h2 className="qla-list-head">
              {filter === "all" ? "Recent" : filter === "favourites" ? "Favourites" : "Past meals"}
            </h2>
            <FilterChips filter={filter} onFavourites={setFavouritesOpen} />
            {filter === "favourites" ? (
              <FavouriteList getFood={getFood} />
            ) : filter === "meals" ? (
              <MealList getFood={getFood} />
            ) : (
              <AllList getFood={getFood} />
            )}
          </section>
        </>
      )}
    </div>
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
          <Icon name="close" size={20} />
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

/** The sheet's header: one context pill (meal + day) and Close. The sheet has
 *  no visible title; the heading is for assistive tech and still names the meal. */
function LogHead() {
  const { state, dispatch } = useAppState();
  return (
    <div className="qla-top">
      <h1 className="sr-only">Log to {labelMeal(state.quickLog.meal)}</h1>
      <ContextPill />
      <button
        type="button"
        className="mike-close-btn qla-close"
        aria-label="Close"
        onClick={() => dispatch({ type: "closeQuickLog" })}
      >
        <Icon name="close" size={20} />
      </button>
    </div>
  );
}

/** "Today", "Yesterday", otherwise the short date. */
function pillDay(date: string): string {
  const rel = relativeLabel(date);
  return rel === "Today" || rel === "Yesterday" ? rel : formatShort(date);
}

/** "Breakfast · Today ▾". Opens a popover to change the meal and step the day
 *  (never into the future). Choosing never logs anything and never changes what
 *  is already selected. */
function ContextPill() {
  const { state, dispatch } = useAppState();
  const { meal, date } = state.quickLog;
  const [open, setOpen] = useState(false);
  const pillRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) pillRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    popRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popRef.current?.contains(target) || pillRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const pickMeal = (next: MealSlot) => {
    haptic("selection");
    dispatch({ type: "setQuickLogMeal", meal: next });
  };

  const onMealKey = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = MEALS[(index + step + MEALS.length) % MEALS.length];
    pickMeal(next.id);
    window.requestAnimationFrame(() => popRef.current?.querySelector<HTMLElement>(`[data-meal="${next.id}"]`)?.focus());
  };

  const onPopKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    // The popover owns Escape: only it closes, not the whole sheet.
    event.preventDefault();
    event.stopPropagation();
    close(true);
  };

  return (
    <>
      <button
        ref={pillRef}
        type="button"
        className="qla-pill"
        data-testid="ql-context-pill"
        aria-haspopup="dialog"
        aria-expanded={open ? "true" : "false"}
        aria-label={`Meal and day: ${labelMeal(meal)}, ${pillDay(date)}. Change`}
        onClick={() => setOpen((was) => !was)}
      >
        <span>{labelMeal(meal)}</span>
        <span className="qla-pill-dot" aria-hidden="true">·</span>
        <span>{pillDay(date)}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open ? (
        <div
          ref={popRef}
          className="qla-popover"
          role="dialog"
          aria-label="Meal and day"
          data-testid="ql-context-popover"
          onKeyDown={onPopKey}
        >
          <p className="qla-pop-label">Meal</p>
          <div className="qla-seg" role="radiogroup" aria-label="Meal">
            {MEALS.map((m, index) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                className="qla-opt"
                data-meal={m.id}
                aria-checked={meal === m.id ? "true" : "false"}
                tabIndex={meal === m.id ? 0 : -1}
                onClick={() => pickMeal(m.id)}
                onKeyDown={(event) => onMealKey(event, index)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="qla-pop-label">Day</p>
          <div className="qla-day-row" role="group" aria-label="Day">
            <button
              type="button"
              className="qla-day-arrow"
              aria-label="Previous day"
              onClick={() => dispatch({ type: "setQuickLogDate", date: addDays(date, -1) })}
            >
              <Icon name="chevronLeft" size={20} />
            </button>
            <p className="qla-day-label" aria-live="polite">
              {relativeLabel(date)} · {formatShort(date)}
            </p>
            <button
              type="button"
              className="qla-day-arrow"
              aria-label="Next day"
              disabled={isFuture(addDays(date, 1))}
              onClick={() => dispatch({ type: "setQuickLogDate", date: addDays(date, 1) })}
            >
              <Icon name="chevronRight" size={20} />
            </button>
          </div>
          <button type="button" className="qla-done" onClick={() => close(true)}>
            Done
          </button>
        </div>
      ) : null}
    </>
  );
}

/** Opens the full search. The field is a door, not an input, so the Log sheet
 *  stays one screen. The scan button inside it opens the same search with the
 *  barcode scanner up. */
function SearchDoor() {
  const { dispatch } = useAppState();
  return (
    <div className="qla-search">
      <button
        type="button"
        className="qla-search-door"
        onClick={() => {
          haptic("light");
          dispatch({ type: "openSearch" });
        }}
      >
        <Icon name="search" size={20} />
        <span>Search foods, brands, recipes</span>
      </button>
      <button
        type="button"
        className="qla-scan"
        aria-label="Scan barcode"
        title="Scan barcode"
        onClick={() => {
          haptic("light");
          dispatch({ type: "openSearch", autoScan: true });
        }}
      >
        <Icon name="scan" size={20} />
      </button>
    </div>
  );
}

/** A quiet text link under the search. Signed in: closes the sheet and opens
 *  Mike (the Mike tab). Guests can't write to Mike (owner, 2026-12-05), so they see a lock and
 *  a way to sign up instead. */
function AskMikeLink() {
  const { dispatch } = useAppState();
  const isGuest = useAuthOptional()?.status === "guest";
  if (isGuest) {
    return (
      <button
        type="button"
        className="qla-ask qla-ask-locked"
        data-testid="ql-ask-mike-locked"
        onClick={() => dispatch({ type: "navigate", view: "signin", signinMode: "signup" })}
      >
        <Icon name="lock" size={16} />
        Sign up to ask Mike
      </button>
    );
  }
  return (
    <button
      type="button"
      className="qla-ask"
      data-testid="ql-ask-mike"
      onClick={() => {
        haptic("light");
        // The chat lives on the Mike tab, so go there (this also closes the
        // sheet) and open it, the same hand-off the food scale guide uses.
        dispatch({ type: "navigate", view: "recommendations" });
        dispatch({ type: "openMikeChat" });
      }}
    >
      <Icon name="spark" size={16} />
      Ask Mike instead
    </button>
  );
}

const FILTERS: { id: ListFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "favourites", label: "Favourites" },
  { id: "meals", label: "Meals" },
];

function FilterChips({ filter, onFavourites }: { filter: ListFilter; onFavourites: (open: boolean) => void }) {
  const { dispatch } = useAppState();
  return (
    <div className="qla-chips" role="group" aria-label="Filter list">
      {FILTERS.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className="qla-chip"
          aria-pressed={filter === chip.id ? "true" : "false"}
          onClick={() => {
            onFavourites(chip.id === "favourites");
            if (chip.id !== "favourites") dispatch({ type: "setQuickLogTab", tab: chip.id === "meals" ? "meals" : "recent" });
          }}
        >
          {chip.label}
        </button>
      ))}
    </div>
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
        <Icon name={on ? "check" : "plus"} size={20} />
      </span>
    </button>
  );
}

function Empty({ children }: { children: string }) {
  return (
    <p className="qla-empty" aria-live="polite">
      {children}
    </p>
  );
}

/** Two lines only: the name, then the amount with its kcal and a small teal tag on one line. */
function RowText({
  name,
  grams,
  food,
  tag,
  note,
}: {
  name: string;
  grams: number;
  food: Food | undefined;
  tag?: string;
  note?: string;
}) {
  const kcal = shortcutKcal(food, grams);
  return (
    <span className="qla-row-text">
      <span className="qla-name">{name}</span>
      <span className="qla-meta">
        <span className="qla-amount">
          {formatGrams(grams)} g{kcal == null ? "" : ` · ${Math.round(kcal)} kcal`}
          {note ? ` · ${note}` : ""}
        </span>
        {tag ? <span className="qla-tag">{tag}</span> : null}
      </span>
    </span>
  );
}

/** All: your saved portions first (they are pinned on purpose), then what you
 *  logged recently with the shortcuts of the destination meal leading. Ranking
 *  never hides a row. A recent row that a saved portion already covers is not
 *  listed twice. */
function AllList({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state } = useAppState();
  const covered = useCoveredPortions(getFood);
  const favourites = useFavouriteFoods();
  const favouriteIds = useMemo(() => new Set(favourites.map((fav) => fav.foodId)), [favourites]);
  const saved = useMemo(() => savedShortcuts(state.savedPortions, getFood), [state.savedPortions, getFood]);
  const recents = useMemo(() => {
    const savedKeys = new Set(saved.map((item) => portionKey(item.portion.foodId, item.portion.grams)));
    return rankRecentByMeal(recentShortcuts(state.diary, getFood), state.quickLog.meal).filter(
      (item) => !savedKeys.has(portionKey(item.foodId, item.grams)),
    );
  }, [saved, state.diary, getFood, state.quickLog.meal]);

  if (saved.length === 0 && recents.length === 0) return <Empty>Foods you log show up here.</Empty>;
  return (
    <div className="qla-rows">
      {saved.map((item) => (
        <SavedRow
          key={item.portion.id}
          item={item}
          covered={covered.has(portionKey(item.portion.foodId, item.portion.grams))}
        />
      ))}
      {recents.map((item) => (
        <RecentRow
          key={item.key}
          item={item}
          tag={favouriteIds.has(item.foodId) ? "Favourite" : undefined}
          covered={covered.has(portionKey(item.foodId, item.grams))}
        />
      ))}
    </div>
  );
}

function RecentRow({ item, tag, covered }: { item: RecentShortcut; tag?: string; covered: boolean }) {
  const unavailable = !item.food;
  const name = item.food?.name ?? item.name;
  return (
    <div className="ql-row ql-row-pick qla-row">
      <div className="qla-row-line">
        <FoodRowIcon size={36} id={item.foodId} name={name} />
        <div className="qla-row-main">
          <RowText
            name={name}
            grams={item.grams}
            food={item.food}
            tag={tag}
            note={unavailable ? "no longer available" : undefined}
          />
        </div>
        <FavouriteStar foodId={item.foodId} name={name} qualifier={item.qualifier} />
        <PickButton
          pick={{ kind: "recent", foodId: item.foodId, grams: item.grams }}
          name={name}
          covered={covered}
          disabled={unavailable}
        />
      </div>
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
    <div className="ql-row ql-row-pick-wrap qla-row">
      <div className="qla-row-line">
        <FoodRowIcon size={36} id={item.portion.foodId} name={name} />
        <button
          type="button"
          className="qla-row-main"
          aria-expanded={managing ? "true" : "false"}
          aria-label={`${name}, manage saved portion`}
          onClick={() => setManaging((open) => !open)}
        >
          <RowText
            name={name}
            grams={item.portion.grams}
            food={item.food}
            tag="Saved portion"
            note={unavailable ? "no longer available" : undefined}
          />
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
    return <Empty>No past meals yet.</Empty>;
  }
  return (
    <div className="qla-rows">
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
 *  other rows, at the portion the person last logged or saved; a food with no
 *  such portion opens its portion page instead of guessing an amount. The star
 *  stays here so a favourite can be taken back out. */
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
  if (rows.length === 0) return <Empty>No favourites yet.</Empty>;
  return (
    <div className="qla-rows" data-testid="ql-favourites">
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
    <div className="ql-row ql-row-pick qla-row" data-testid="ql-favourite-row">
      <div className="qla-row-line">
        <FoodRowIcon size={36} id={foodId} name={name} />
        <div className="qla-row-main">
          {add.kind === "pick" ? (
            <RowText
              name={name}
              grams={add.grams}
              food={food}
              tag="Favourite"
              note={unavailable ? "no longer available" : "last portion"}
            />
          ) : (
            <span className="qla-row-text">
              <span className="qla-name">{name}</span>
              <span className="qla-meta">
                <span className="qla-amount">{unavailable ? "No longer available" : "Choose an amount"}</span>
                <span className="qla-tag">Favourite</span>
              </span>
            </span>
          )}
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
              <Icon name="plus" size={20} />
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
