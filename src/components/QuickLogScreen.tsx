import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import "../styles/quick-log-selection.css";
import "../styles/quick-log-a.css";
import "../styles/v7/v7.css";
import "../styles/v7/log-food.css";
import { useAppState, labelMeal } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { MEALS, scaleFood, type MealSlot } from "../lib/nutrition";
import { addDays, formatShort, isFuture, relativeLabel } from "../lib/dates";
import {
  coveredPortionKeys,
  formatGrams,
  hasPick,
  portionKey,
  rankRecentByMeal,
  recentShortcuts,
  resolveSelection,
  savedShortcuts,
  type QuickLogPick,
} from "../lib/quickLog";
import { Icon } from "./ui/Icon";
import { favouriteAdd, useFavouriteCatalogReady, useFavouriteFoods } from "../lib/foodFavourites";
import { QuickLogActions } from "./StickyActions";
import { haptic } from "../lib/haptics";
import { requestConnectedAgents } from "../lib/agentsRequest";
import { setBuddyPrefs, useBuddyPrefs } from "../state/buddyStore";
import { listGrants, agentMcpBaseUrl } from "../lib/agentGrants";
import { useAuthOptional } from "../state/AuthContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { isUuid } from "../lib/sync/types";
import { microShares } from "../lib/v7Micros";
import type { Food } from "../data/foodTypes";
import { FoodRow } from "./v7/FoodRow";
import { FavoriteTile } from "./v7/FavoriteTile";
import { HeadPills } from "./v7/HeadPills";

/** Log food (v7 frame 05). A meal and time row, Barcode · Search · Quick Add, the agent entry, then
 *  favorites, this meal's picks and the latest foods. A + adds a food to the batch; Log Foods saves the
 *  batch. Opening it never records anything. */
export function QuickLogScreen() {
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { quickLog } = state;
  const reviewing = quickLog.reviewingMeal === true && quickLog.selection.some((pick) => pick.kind === "meal");

  return (
    <div className="v7 v7-log" data-testid="v7-log-food">
      <h1 className="sr-only">Log to {labelMeal(quickLog.meal)}</h1>
      {reviewing ? (
        <LaterDayConfirmation getFood={getFood} />
      ) : (
        <>
          <LogHead getFood={getFood} />
          <LogTabs />
          <AgentRow />
          <LogLists getFood={getFood} />
        </>
      )}
    </div>
  );
}

/** Close, the time, the meal (opens the meal and day popover) and how many micronutrients today has covered. */
function LogHead({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state, dispatch } = useAppState();
  return <HeadPills date={state.quickLog.date} getFood={getFood} onClose={() => dispatch({ type: "closeQuickLog" })} context={<ContextPill />} />;
}

/** Barcode · Search · Quick Add. Search is this screen. */
function LogTabs() {
  const { dispatch } = useAppState();
  return (
    <div className="v7-tabs" role="tablist" aria-label="Add food by">
      <button type="button" role="tab" aria-selected="false" className="v7-tab" data-testid="ql-tab-barcode" onClick={() => { haptic("light"); dispatch({ type: "openSearch", autoScan: true }); }}>
        <span className="v7-tab-label"><Icon name="barcode" size={16} />Barcode</span>
        <span className="v7-tab-line" />
      </button>
      <button type="button" role="tab" aria-selected="true" className="v7-tab" data-testid="ql-tab-search">
        <span className="v7-tab-label"><Icon name="search" size={16} />Search</span>
        <span className="v7-tab-line" />
      </button>
      <button type="button" role="tab" aria-selected="false" className="v7-tab" data-testid="ql-tab-quick-add" onClick={() => { haptic("light"); dispatch({ type: "openCustom" }); }}>
        <span className="v7-tab-label"><Icon name="custom" size={16} />Quick Add</span>
        <span className="v7-tab-line" />
      </button>
    </div>
  );
}

/** "Log with your agent": the way into Connect an agent. Shown where connected agents exist (signed in, Premium, server set up)
 *  until it is dismissed with the x; dismissing is remembered on this device and More › Connected agents still reaches the screen. */
function AgentRow() {
  const { dispatch } = useAppState();
  const auth = useAuthOptional();
  const premium = usePremiumOptional();
  const { agentRowDismissed } = useBuddyPrefs();
  const available = auth?.status === "authenticated" && isUuid(auth.user?.id) && agentMcpBaseUrl() !== null && premium?.isPremium === true;
  const [connected, setConnected] = useState<string | null>(null);
  useEffect(() => {
    if (!available || agentRowDismissed) return undefined;
    let active = true;
    listGrants().then(
      (grants) => { if (active) setConnected(grants[0]?.clientName ?? null); },
      () => { if (active) setConnected(null); },
    );
    return () => { active = false; };
  }, [available, agentRowDismissed]);
  if (!available || agentRowDismissed) return null;
  return (
    <div className="v7-agent-wrap">
      <button
        type="button"
        className="v7-agent-row"
        data-testid="ql-agent-row"
        onClick={() => {
          haptic("light");
          requestConnectedAgents();
          dispatch({ type: "navigate", view: "preferences" });
        }}
      >
        <Icon name="spark" size={16} />
        <span>Log with your agent</span>
        <span className="v7-agent-state">
          {connected ? <><i className="v7-agent-dot" /><span className="v7-agent-label">{connected} connected</span></> : <span className="v7-agent-label">Connect an agent</span>}
          <Icon name="chevronRight" size={16} />
        </span>
      </button>
      <button
        type="button"
        className="v7-agent-dismiss"
        data-testid="ql-agent-dismiss"
        aria-label="Hide Log with your agent"
        onClick={() => {
          haptic("light");
          setBuddyPrefs({ agentRowDismissed: true });
        }}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

interface LogItem {
  key: string;
  foodId: string;
  name: string;
  grams: number;
  food: Food | undefined;
  pick: QuickLogPick;
  addedAt: number;
}

/** "1 serving (28 g)" when the amount is a defined serving of the food, otherwise "28 g".
 *  A serving that already reads in grams ("100 g") is shown once, never as "100 g (100 g)". */
export function servingText(food: Food | undefined, grams: number): string {
  const match = food?.servings.find((serving) => Math.abs(serving.grams - grams) < 0.5);
  const g = `${formatGrams(grams)} g`;
  if (!match) return g;
  const label = match.label.trim();
  if (isGramLabel(label)) return g;
  if (label.includes("(")) return /^\d/.test(label) ? label : `1 ${label}`;
  return /^\d/.test(label) ? `${label} (${g})` : `1 ${label} (${g})`;
}

/** A serving label that is only a gram amount: "100 g", "28g", "1 g", "100 grams". */
export function isGramLabel(label: string): boolean {
  return /^\d*\.?\d*\s*(?:g|grams?)\.?$/i.test(label.trim());
}

function LogLists({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { state, dispatch } = useAppState();
  const covered = useCoveredPortions(getFood);
  const favourites = useFavouriteFoods();
  const catalogReady = useFavouriteCatalogReady(favourites);
  const { quickLog } = state;

  const items = useMemo<LogItem[]>(() => {
    const saved = savedShortcuts(state.savedPortions, getFood).map<LogItem>((item) => ({
      key: `saved:${item.portion.id}`,
      foodId: item.portion.foodId,
      name: item.food?.name ?? item.portion.name,
      grams: item.portion.grams,
      food: item.food,
      pick: { kind: "saved", savedId: item.portion.id },
      addedAt: item.portion.savedAt,
    }));
    const savedKeys = new Set(saved.map((item) => portionKey(item.foodId, item.grams)));
    const recents = recentShortcuts(state.diary, getFood)
      .filter((item) => !savedKeys.has(portionKey(item.foodId, item.grams)))
      .map<LogItem>((item) => ({
        key: item.key,
        foodId: item.foodId,
        name: item.food?.name ?? item.name,
        grams: item.grams,
        food: item.food,
        pick: { kind: "recent", foodId: item.foodId, grams: item.grams },
        addedAt: item.addedAt,
      }));
    return [...saved, ...recents];
  }, [state.diary, state.savedPortions, getFood]);

  const { picks, latest } = useMemo(() => {
    const recentRank = rankRecentByMeal(recentShortcuts(state.diary, getFood), quickLog.meal);
    const order = new Map(recentRank.map((item, index) => [portionKey(item.foodId, item.grams), index]));
    const ranked = [...items].sort((a, b) => (order.get(portionKey(a.foodId, a.grams)) ?? 1e6) - (order.get(portionKey(b.foodId, b.grams)) ?? 1e6));
    const top = ranked.slice(0, 3);
    const topKeys = new Set(top.map((item) => item.key));
    const rest = items.filter((item) => !topKeys.has(item.key)).sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
    return { picks: top, latest: rest };
  }, [items, state.diary, getFood, quickLog.meal]);

  const favs = useMemo(
    () => favourites.slice(0, 5).map((fav) => ({
      fav,
      food: getFood(fav.foodId),
      add: favouriteAdd(fav.foodId, state.diary, state.savedPortions),
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [favourites, getFood, state.diary, state.savedPortions, catalogReady],
  );

  const toggle = (pick: QuickLogPick) => {
    haptic("selection", { webFallback: true });
    dispatch({ type: "toggleQuickLogPick", pick });
  };
  const open = (foodId: string, grams?: number) => {
    haptic("light");
    dispatch({ type: "openPortion", target: { foodId, meal: quickLog.meal, ...(grams ? { presetGrams: grams } : {}) } });
  };

  const renderRow = (item: LogItem) => {
    const added = hasPick(quickLog.selection, item.pick);
    const includedElsewhere = covered.has(portionKey(item.foodId, item.grams)) && !added;
    return (
      <FoodRow
        key={item.key}
        name={item.name}
        id={item.foodId}
        micros={item.food ? microShares(item.food, item.grams) : []}
        serving={item.food ? servingText(item.food, item.grams) : "no longer available"}
        amount={item.food ? { grams: item.grams, kcal: scaleFood(item.food, item.grams).energy } : undefined}
        added={added || includedElsewhere}
        disabled={!item.food}
        onOpen={() => open(item.foodId, item.grams)}
        onToggle={includedElsewhere ? undefined : () => toggle(item.pick)}
      />
    );
  };

  const empty = favs.length === 0 && items.length === 0;
  return (
    <>
      {favs.length > 0 ? (
        <section className="v7-log-section" aria-label="Favorites">
          <h2 className="v7-section-head">Favorites</h2>
          <div className="v7-favs" data-testid="ql-favourites">
            {favs.map(({ fav, food, add }) => (
              <FavoriteTile
                key={fav.foodId}
                name={shortName(food?.name ?? fav.name)}
                id={fav.foodId}
                added={add.kind === "pick" && hasPick(quickLog.selection, add.pick)}
                onToggle={() => (add.kind === "pick" ? toggle(add.pick) : open(fav.foodId))}
              />
            ))}
          </div>
        </section>
      ) : null}
      {picks.length > 0 ? (
        <section className="v7-log-section" aria-label={`${labelMeal(quickLog.meal)} picks`}>
          <h2 className="v7-section-head">{labelMeal(quickLog.meal)} picks</h2>
          <div>{picks.map(renderRow)}</div>
        </section>
      ) : null}
      {latest.length > 0 ? (
        <section className="v7-log-section" aria-label="Latest">
          <h2 className="v7-section-head">Latest</h2>
          <div>{latest.map(renderRow)}</div>
        </section>
      ) : null}
      {empty ? <p className="v7-empty" aria-live="polite">Foods you log show up here.</p> : null}
    </>
  );
}

/** "Greek yogurt, plain, nonfat" → "Greek yogurt" for the favorites label. */
function shortName(name: string): string {
  return name.split(",")[0].trim();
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
        className="v7-pill v7-pill-icon"
        data-testid="ql-context-pill"
        aria-haspopup="dialog"
        aria-expanded={open ? "true" : "false"}
        aria-label={`Meal and day: ${labelMeal(meal)}, ${pillDay(date)}. Change`}
        onClick={() => setOpen((was) => !was)}
      >
        <Icon name={meal === "breakfast" ? "breakfast" : meal === "lunch" ? "lunch" : meal === "dinner" ? "dinner" : "snacks"} size={20} />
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

