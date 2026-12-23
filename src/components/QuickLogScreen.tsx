import { useEffect, useMemo, useState } from "react";
import "../styles/quick-log-selection.css";
import "../styles/quick-log-a.css";
import "../styles/v7/v7.css";
import "../styles/v7/log-food.css";
import { useAppState, labelMeal, useResolvedQuickLog } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { isDeletedFood } from "../lib/deletedFoods";
import { scaleFood } from "../lib/nutrition";
import { formatShort, relativeLabel } from "../lib/dates";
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
import { setDevicePrefs, useDevicePrefs } from "../state/devicePrefs";
import { listGrants, agentMcpBaseUrl } from "../lib/agentGrants";
import { useAuthOptional } from "../state/AuthContext";
import { isUuid } from "../lib/sync/types";
import { microShares } from "../lib/v7Micros";
import type { Food } from "../data/foodTypes";
import { FoodRow } from "./v7/FoodRow";
import { FavoriteTile } from "./v7/FavoriteTile";
import { HeadPills } from "./v7/HeadPills";
import { WhenControl } from "./v7/WhenControl";
import { formatRowAmount, loggedAmountOf } from "../lib/loggedAmount";
import { useT } from "../i18n";

/** Log food (v7 frame 05). A meal and time row, Barcode · Search · Quick Add, the agent entry, then
 *  favorites, this meal's picks and the latest foods. A + adds a food to the batch; Log Foods saves the
 *  batch. Opening it never records anything. */
export function QuickLogScreen({ onSelectMode }: { onSelectMode?: (mode: "Search" | "Barcode" | "Custom") => void } = {}) {
  const t = useT();
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const quickLog = useResolvedQuickLog();
  const reviewing = quickLog.reviewingMeal === true && quickLog.selection.some((pick) => pick.kind === "meal");

  return (
    <div className="v7 v7-log" data-testid="v7-log-food">
      <h1 className="sr-only">{t("Log to {meal}", { meal: labelMeal(quickLog.meal) })}</h1>
      {reviewing ? (
        <LaterDayConfirmation getFood={getFood} />
      ) : (
        <>
          <LogHead getFood={getFood} />
          <LogTabs onSelectMode={onSelectMode} />
          <AgentRow />
          <LogLists getFood={getFood} />
        </>
      )}
    </div>
  );
}

/** Close, the micronutrient count, and the When control: the meal, the day and the time this batch is logged at. */
function LogHead({ getFood }: { getFood: (id: string) => Food | undefined }) {
  const { dispatch } = useAppState();
  const { meal, date, time } = useResolvedQuickLog();
  return (
    <HeadPills
      date={date}
      getFood={getFood}
      onClose={() => dispatch({ type: "closeQuickLog" })}
      when={(
        <WhenControl
          testId="ql-when"
          value={{ meal, date, time: time ?? "" }}
          onChange={(next) => {
            if (next.meal) dispatch({ type: "setQuickLogMeal", meal: next.meal });
            if (next.date) dispatch({ type: "setQuickLogDate", date: next.date });
            if (next.time !== undefined) dispatch({ type: "setQuickLogTime", time: next.time });
          }}
        />
      )}
    />
  );
}

/** Barcode · Search · Quick Add. Inside the desktop Add food dialog these route through its mode
 *  selector (the same path as the mode menu); standalone they switch the app-state screens. */
function LogTabs({ onSelectMode }: { onSelectMode?: (mode: "Search" | "Barcode" | "Custom") => void }) {
  const t = useT();
  const { dispatch } = useAppState();
  const go = (mode: "Search" | "Barcode" | "Custom") => {
    haptic("light");
    if (onSelectMode) { onSelectMode(mode); return; }
    if (mode === "Barcode") dispatch({ type: "openSearch", autoScan: true });
    else if (mode === "Custom") dispatch({ type: "openCustom" });
    else dispatch({ type: "openSearch" });
  };
  return (
    <div className="v7-tabs" role="tablist" aria-label={t("Add food by")}>
      <button type="button" role="tab" aria-selected="false" className="v7-tab" data-testid="ql-tab-barcode" onClick={() => go("Barcode")}>
        <span className="v7-tab-label"><Icon name="barcode" size={16} />{t("Barcode")}</span>
        <span className="v7-tab-line" />
      </button>
      <button type="button" role="tab" aria-selected="true" className="v7-tab" data-testid="ql-tab-search" onClick={() => go("Search")}>
        <span className="v7-tab-label"><Icon name="search" size={16} />{t("Search")}</span>
        <span className="v7-tab-line" />
      </button>
      <button type="button" role="tab" aria-selected="false" className="v7-tab" data-testid="ql-tab-quick-add" onClick={() => go("Custom")}>
        <span className="v7-tab-label"><Icon name="custom" size={16} />{t("Quick Add")}</span>
        <span className="v7-tab-line" />
      </button>
    </div>
  );
}

/** "Log with your agent": the way into Connect an agent. Free for everyone, so shown where connected agents exist (signed in, server set up)
 *  until it is dismissed with the x; dismissing is remembered on this device and Profile › Connected agents still reaches the screen. */
function AgentRow() {
  const t = useT();
  const { dispatch } = useAppState();
  const auth = useAuthOptional();
  const { agentRowDismissed } = useDevicePrefs();
  const available = auth?.status === "authenticated" && isUuid(auth.user?.id) && agentMcpBaseUrl() !== null;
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
        <span>{t("Log with your agent")}</span>
        <span className="v7-agent-state">
          {connected ? <><i className="v7-agent-dot" /><span className="v7-agent-label">{t("{name} connected", { name: connected })}</span></> : <span className="v7-agent-label">{t("Connect an agent")}</span>}
          <Icon name="chevronRight" size={16} />
        </span>
      </button>
      <button
        type="button"
        className="v7-agent-dismiss"
        data-testid="ql-agent-dismiss"
        aria-label={t("Hide Log with your agent")}
        onClick={() => {
          haptic("light");
          setDevicePrefs({ agentRowDismissed: true });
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
  /** The logged amount and unit, shown as typed (never converted to grams). */
  amount?: number;
  unit?: string;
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
  const t = useT();
  const { state, dispatch } = useAppState();
  const covered = useCoveredPortions(getFood);
  const favourites = useFavouriteFoods();
  const catalogReady = useFavouriteCatalogReady(favourites);
  const quickLog = useResolvedQuickLog();
  // Recents and favourites never offer a food the person deleted; past meals keep theirs.
  const offered = useMemo(() => state.diary.filter((entry) => !isDeletedFood(entry.foodId, state.customFoods)), [state.diary, state.customFoods]);

  const items = useMemo<LogItem[]>(() => {
    const saved = savedShortcuts(state.savedPortions, getFood).map<LogItem>((item) => ({
      key: `saved:${item.portion.id}`,
      foodId: item.portion.foodId,
      name: item.food?.name ?? item.portion.name,
      grams: item.portion.grams,
      ...loggedAmountOf(item.portion),
      food: item.food,
      pick: { kind: "saved", savedId: item.portion.id },
      addedAt: item.portion.savedAt,
    }));
    const savedKeys = new Set(saved.map((item) => portionKey(item.foodId, item.grams)));
    const recents = recentShortcuts(offered, getFood)
      .filter((item) => !savedKeys.has(portionKey(item.foodId, item.grams)))
      .map<LogItem>((item) => ({
        key: item.key,
        foodId: item.foodId,
        name: item.food?.name ?? item.name,
        grams: item.grams,
        amount: item.amount,
        unit: item.unit,
        food: item.food,
        pick: { kind: "recent", foodId: item.foodId, grams: item.grams },
        addedAt: item.addedAt,
      }));
    return [...saved, ...recents];
  }, [offered, state.savedPortions, getFood]);

  const { picks, latest } = useMemo(() => {
    const recentRank = rankRecentByMeal(recentShortcuts(offered, getFood), quickLog.meal);
    const order = new Map(recentRank.map((item, index) => [portionKey(item.foodId, item.grams), index]));
    const ranked = [...items].sort((a, b) => (order.get(portionKey(a.foodId, a.grams)) ?? 1e6) - (order.get(portionKey(b.foodId, b.grams)) ?? 1e6));
    const top = ranked.slice(0, 3);
    const topKeys = new Set(top.map((item) => item.key));
    const rest = items.filter((item) => !topKeys.has(item.key)).sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
    return { picks: top, latest: rest };
  }, [items, offered, getFood, quickLog.meal]);

  const favs = useMemo(
    () => favourites.filter((fav) => !isDeletedFood(fav.foodId, state.customFoods)).slice(0, 5).map((fav) => ({
      fav,
      food: getFood(fav.foodId),
      add: favouriteAdd(fav.foodId, state.diary, state.savedPortions),
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [favourites, getFood, state.diary, state.customFoods, state.savedPortions, catalogReady],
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
        serving={item.food ? formatRowAmount(item) : t("no longer available")}
        amount={item.food ? { grams: item.grams, label: formatRowAmount(item), kcal: scaleFood(item.food, item.grams).energy } : undefined}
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
        <section className="v7-log-section" aria-label={t("Favorites")}>
          <h2 className="v7-section-head">{t("Favorites")}</h2>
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
        <section className="v7-log-section" aria-label={t("{meal} picks", { meal: labelMeal(quickLog.meal) })}>
          <h2 className="v7-section-head">{t("{meal} picks", { meal: labelMeal(quickLog.meal) })}</h2>
          <div>{picks.map(renderRow)}</div>
        </section>
      ) : null}
      {latest.length > 0 ? (
        <section className="v7-log-section" aria-label={t("Latest")}>
          <h2 className="v7-section-head">{t("Latest")}</h2>
          <div>{latest.map(renderRow)}</div>
        </section>
      ) : null}
      {empty ? <p className="v7-empty" aria-live="polite">{t("Foods you log show up here.")}</p> : null}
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
  const t = useT();
  const { state, dispatch } = useAppState();
  const quickLog = useResolvedQuickLog();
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
            ? t("Log this {meal} again?", { meal: labelMeal(onlyMeal.meal).toLowerCase() })
            : t("Log {count, plural, one {# selected food} other {# selected foods}}?", { count: resolved.items.length })}
        </h2>
        <button
          type="button"
          className="mike-close-btn"
          aria-label={t("Close")}
          onClick={() => dispatch({ type: "reviewQuickLogMeal", reviewing: false })}
        >
          <Icon name="close" size={20} />
        </button>
      </div>
      {onlyMeal ? (
        <p className="fm-body">
          {t("Repeating {meal} from {date}", { meal: labelMeal(onlyMeal.meal).toLowerCase(), date: formatShort(onlyMeal.date) })}
        </p>
      ) : null}
      <div>
        {resolved.items.map((item, index) => (
          <div key={`${item.foodId}|${item.grams}|${index}`} className="fm-row">
            <span className="fm-row-text">
              <span className="fm-row-title">{item.food?.name ?? item.name}</span>
              <span className="fm-row-sub">{formatRowAmount(item)}</span>
            </span>
          </div>
        ))}
      </div>
      <p className="fm-body">
        {t("These foods will go into {destination} · {meal}", { destination, meal: labelMeal(quickLog.meal) })}
      </p>
      <div className="fm-actions">
        <QuickLogActions confirmed />
      </div>
    </section>
  );
}

/** The food + amount keys the batch already covers, so a row for a portion
 *  that is already in it reads as included instead of adding a duplicate. */
function useCoveredPortions(getFood: (id: string) => Food | undefined): Set<string> {
  const { state } = useAppState();
  const quickLog = useResolvedQuickLog();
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

