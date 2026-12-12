import { useCallback, useId, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppState, useFoodLogRecovery } from "../state/AppStateContext";
import { getCatalogFood, loadCatalog, loadedCatalogFoods, sourceLineFor } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { customToFood, useFoodResolver } from "../lib/foods";
import { rememberBarcodeFood, rememberedBarcodeFoods } from "../lib/barcodeLookup";
import { useFavouriteFoods } from "../lib/foodFavourites";
import { CustomFoodRowChip } from "./CustomFoodRowChip";
import { CustomMealSheet } from "./CustomMealSheet";
import { nativeBarcodePlugin } from "../lib/nativeBarcode";
import { EXCLUSION_LABELS, matchingExclusionLabels } from "../lib/allergens";
import { mergeSearchFoods, searchOnlineFoods } from "../lib/onlineFoodSearch";
import type { MealSlot } from "../lib/nutrition";
import { filterFoods, MAX_SEARCH_RESULTS, promoteUsual, type FoodSearchTab } from "../lib/search";
import { haptic } from "../lib/haptics";
import {
  recordUsualPick,
  USUAL_BADGE_LABEL,
  usualExplanation,
  usualStandingsForQuery,
} from "../lib/usualFoods";
import { DeferredScreen, deferredScreen } from "./DeferredScreen";
import { mealTitle } from "./firstmeal/firstMealFormat";
import { Icon } from "./ui/Icon";
import { FavouriteStar } from "./ui/FoodRowIcon";
import { FoodTile } from "./v7/FoodTile";
import { formatShort } from "../lib/dates";
import { newFoodLogDraftId, searchIsDirty, type FoodLogDraft } from "../lib/foodLogDraft";
import {
  initialRowTapState,
  releaseClickSuppression,
  rowClick,
  rowPointerCancel,
  rowPointerDown,
  rowPointerUp,
  TAP_SLOP_PX,
  type RowTapState,
} from "../lib/keyboardViewport";
import { CompactMacros } from "./CompactMacroLine";
import type { CustomFoodDraft } from "../lib/labelOcr";

const BarcodeScan = deferredScreen(async () => (await import("./BarcodeScan")).BarcodeScan);

/** The draft destination of the search surface.
 *
 *  The same offline catalogue, the same quiet search control and the same
 *  result rows — but the selection goes into the first-meal DRAFT instead
 *  of the diary, and the screen owns its own query. */
export interface SearchDraftProps {
  query: string;
  meal?: MealSlot;
  onQueryChange: (query: string) => void;
  onSelect: (food: Food) => void;
  onQuickAdd?: (food: Food, grams: number) => void;
  onCreateCustom: (draft?: CustomFoodDraft) => void;
}

/** The class published while a keyboard is up AND a query is present. The
 *  stylesheet uses it to demote the scanner, filters and custom-food actions
 *  until Done or clear, and to render the design's compact search heading. */
const SEARCH_FOCUSED_CLASS = "mike-search-focused";
/** The app shell listens for this to re-reveal after the focused layout flips. */
const REVEAL_EVENT = "mike:reveal-focused";
const TOUCH_CLICK_TIMEOUT_MS = 500;
/** How long typing must pause before the online databases are asked. */
const ONLINE_SEARCH_DEBOUNCE_MS = 250;

/** A result's subtitle line: its source, then "per 100 g". The spaces between
 *  a number and its unit are non-breaking, so "100 g" never splits across two
 *  lines and leaves the "g" alone. */
export function searchSubtitleText(sourceLine: string): string {
  return `${sourceLine} · per\u00A0100\u00A0g`;
}

/** Mirrors the shell's `kb-open` class into React state. The class is owned by
 *  App.tsx's one visual-viewport measurement; observing it here keeps a single
 *  source of truth instead of a second keyboard detector. */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("kb-open"),
  );
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setOpen(root.classList.contains("kb-open"));
    update();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return open;
}

/** Add-food search over the offline catalogue and My foods. */
export function SearchScreen({ draft, desktop = false, startInBarcode = false }: { draft?: SearchDraftProps; desktop?: boolean; startInBarcode?: boolean } = {}) {
  const { state, dispatch } = useAppState();
  const filterName = useId();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [desktopTab, setDesktopTab] = useState<"results" | "recent" | "saved" | "mine" | "meals">("results");
  const closeScanner = useCallback(() => setScannerOpen(false), []);
  // Desktop and the first-meal draft can open straight on the scanner.
  const scanFromDraft = Boolean(draft) && startInBarcode;
  useEffect(() => { if ((desktop || scanFromDraft) && startInBarcode) setScannerOpen(true); }, [desktop, scanFromDraft, startInBarcode]);
  const autoScan = !draft && state.search.open && state.search.autoScan;
  useEffect(() => {
    if (!autoScan) return;
    dispatch({ type: "consumeSearchAutoScan" });
    if (nativeBarcodePlugin() || typeof navigator.mediaDevices?.getUserMedia === "function") {
      setScannerOpen(true);
    }
  }, [autoScan, dispatch]);
  const query = draft ? draft.query : state.search.query;
  const tab: FoodSearchTab = draft ? "all" : desktop ? (desktopTab === "mine" ? "my" : desktopTab === "meals" ? "meals" : "all") : state.search.tab;
  const hasQuery = query.trim().length > 0;
  const needsCatalog = hasQuery && tab === "all";
  const [catalogFoods, setCatalogFoods] = useState(loadedCatalogFoods);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [onlineFoods, setOnlineFoods] = useState<Food[]>([]);
  /* The query the online search last finished for, and whether it could reach
   * the food databases. Pending is DERIVED from it (see below), so the empty
   * state can never flash between a keystroke and the effect that starts the
   * search. */
  const [onlineSettled, setOnlineSettled] = useState<{ query: string; failed: boolean } | null>(null);
  const [onlineRetry, setOnlineRetry] = useState(0);
  const [hideExcluded, setHideExcluded] = useState(false);
  useEffect(() => {
    if (!needsCatalog || catalogFoods) return;
    let active = true;
    loadCatalog().then(
      (foods) => { if (active) setCatalogFoods(foods); },
      () => { if (active) setCatalogError(true); },
    );
    return () => { active = false; };
  }, [catalogFoods, catalogRetry, needsCatalog]);

  // Live search across USDA FoodData Central and Open Food Facts. Every
  // keystroke restarts it: the previous request is cancelled, a short pause
  // lets a burst of typing settle into one request, and the last answer stays
  // on screen (re-filtered by the new text) until the next one lands.
  useEffect(() => {
    const trimmed = query.trim();
    if (tab !== "all" || trimmed.length < 2) {
      setOnlineFoods([]);
      setOnlineSettled(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => {
      searchOnlineFoods(trimmed, { signal: controller.signal }).then(
        (outcome) => {
          if (!active) return;
          setOnlineFoods(outcome.foods);
          setOnlineSettled({ query: trimmed, failed: outcome.status !== "ok" && outcome.foods.length === 0 });
        },
        () => {
          if (!active) return;
          setOnlineSettled({ query: trimmed, failed: true });
        },
      );
    }, ONLINE_SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, tab, onlineRetry]);
  const trimmedQuery = query.trim();
  const onlineWanted = tab === "all" && trimmedQuery.length >= 2;
  const onlinePending = onlineWanted && onlineSettled?.query !== trimmedQuery;
  const onlineFailed = onlineWanted && !onlinePending && onlineSettled?.failed === true;
  /* The day the chosen food will actually be logged to. A Quick Log preview
   * can sit on another day, so the selected diary date is only the target
   * when no Quick Log is open. The first-meal draft keeps its own flow. */
  const targetDate = state.quickLog.open ? state.quickLog.date : state.selectedDate;

  /* Round 7 · the ordinary search checkpoint. The first-meal walkthrough
   * (`draft` prop) keeps its own storage and is deliberately untouched. */
  const [mealSheetOpen, setMealSheetOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const recovery = useFoodLogRecovery();
  const ordinary = !draft;
  const destinationMeal = state.search.meal ?? state.quickLog.meal ?? "breakfast";
  const activeDraft = state.foodLogDrafts.find((d) => d.id === state.activeFoodLogDraftId) ?? null;

  const checkpointSearch = (nextQuery: string, nextTab: FoodSearchTab) => {
    if (!ordinary) return { ok: true, error: null };
    if (!searchIsDirty(nextQuery)) {
      // An emptied search is no longer an unfinished log. Discard only the
      // ACTIVE search session — a separate deferred draft is never touched.
      // A filter toggle on a blank search never reaches here (see below), so
      // browsing writes nothing and leaves every existing draft intact.
      return activeDraft?.step === "search" ? recovery.discard(activeDraft.id) : { ok: true, error: null };
    }
    const next: FoodLogDraft = {
      id: state.activeFoodLogDraftId ?? newFoodLogDraftId(),
      step: "search",
      query: nextQuery,
      tab: nextTab,
      food: null,
      amount: "",
      mode: "grams",
      servingLabel: "",
      servingGrams: 0,
      meal: destinationMeal,
      date: targetDate,
      quickLog: state.quickLog.open,
      updatedAt: Date.now(),
    };
    return recovery.checkpoint(next);
  };

  /* Leaving a search just leaves it: there is nothing to confirm. A typed query is dropped along with
   * its checkpoint, so an abandoned search never turns into a resume card later. */
  const requestClose = () => {
    if (ordinary && activeDraft?.step === "search") recovery.discard(activeDraft.id);
    dispatch({ type: "closeSearch" });
  };

  const custom = useMemo<Food[]>(
    () => state.customFoods.filter((c) => !c.quickMacro).map(customToFood),
    [state.customFoods],
  );
  /** Custom meals: the quick-macro foods My foods leaves out. Their own tab only. */
  const mealFoods = useMemo<Food[]>(
    () => state.customFoods.filter((c) => c.quickMacro).map((c) => ({ ...customToFood(c), customMeal: true })),
    [state.customFoods],
  );
  const getFood = useFoodResolver(state.customFoods);
  /* Barcode products this device has scanned before. They were only ever
   * resolved by barcode, so a name search could not find them. Read again
   * each time a search starts, so a product scanned just now is included. */
  const remembered = useMemo<Food[]>(() => (needsCatalog ? rememberedBarcodeFoods() : []), [needsCatalog]);
  /** Everything the search can reach: the user's own foods, the local USDA
   *  catalog, remembered barcode scans, and live online USDA FDC + Open Food
   *  Facts matches. */
  const all = useMemo<Food[]>(() => {
    const local = [...custom, ...remembered, ...(needsCatalog && catalogFoods ? catalogFoods : [])];
    return mergeSearchFoods(local, onlineFoods);
  }, [custom, remembered, catalogFoods, needsCatalog, onlineFoods]);
  /** A blank query keeps showing the curated picks, as before. */
  const curated = useMemo<Food[]>(() => [...custom, ...FOODS], [custom]);

  /* The keyboard is up AND there is text to search: compact the chrome to the
   * design's focused results state. An empty query and a dismissed keyboard
   * both restore the full scan / filter / custom-food controls. */
  const focused = useKeyboardOpen() && hasQuery;

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle(SEARCH_FOCUSED_CLASS, focused);
    // Measure after the compact layout is active.
    document.dispatchEvent(new Event(REVEAL_EVENT));
    return () => { root.classList.remove(SEARCH_FOCUSED_CLASS); };
  }, [focused, catalogFoods, onlineFoods]);

  const diaryFrequency = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of state.diary) {
      counts.set(entry.foodId, (counts.get(entry.foodId) ?? 0) + 1);
    }
    return counts;
  }, [state.diary]);
  /* Starred foods rise among equally good matches, within the same bounded
   * history boost as the diary frequency (see search.ts). */
  const favouriteFoods = useFavouriteFoods();
  const favouriteIds = useMemo(() => new Set(favouriteFoods.map((fav) => fav.foodId)), [favouriteFoods]);
  const matchingExclusions = (food: Food): string[] =>
    matchingExclusionLabels(food, state.preferences.exclusions);
  /* "Your usual": the foods this exact query was resolved to before. */
  const usualStandings = useMemo(
    () => (hasQuery && tab === "all" ? usualStandingsForQuery(query) : []),
    [hasQuery, query, tab],
  );
  const usualWeights = useMemo(
    () => new Map(usualStandings.map((standing) => [standing.foodId, standing.weight])),
    [usualStandings],
  );
  const results = useMemo(() => {
    const ranked = filterFoods(tab === "meals" ? mealFoods : hasQuery ? all : curated, query, tab, {
      frequency: diaryFrequency,
      usual: usualWeights,
      favourites: favouriteIds,
    });
    // A usual food the live search did not return (an online food saved on
    // this device) still ranks for the query it was picked for.
    const present = new Set(ranked.map((food) => food.id));
    const restored: Food[] = [];
    for (const standing of usualStandings) {
      if (present.has(standing.foodId)) continue;
      const food = getFood(standing.foodId);
      if (food) restored.push(food);
    }
    const combined = restored.length > 0 ? promoteUsual([...restored, ...ranked], usualWeights) : ranked;
    if (!hideExcluded || state.preferences.exclusions.length === 0) return combined;
    return combined.filter((food) => matchingExclusionLabels(food, state.preferences.exclusions).length === 0);
  }, [all, curated, mealFoods, hasQuery, query, tab, diaryFrequency, favouriteIds, hideExcluded, state.preferences.exclusions, usualStandings, usualWeights, getFood]);
  const shown = results.slice(0, MAX_SEARCH_RESULTS);
  const desktopRecents = useMemo(() => {
    const seen = new Set<string>();
    return [...state.diary].sort((a, b) => b.addedAt - a.addedAt).filter((entry) => {
      if (seen.has(entry.foodId)) return false;
      seen.add(entry.foodId);
      return Boolean(getFood(entry.foodId));
    }).slice(0, 12);
  }, [state.diary, getFood]);
  const hidden = results.length - shown.length;
  /* The #1 hit carries the badge only when it is the usual pick. */
  // results are promoted so the strongest usual food is first (see promoteUsual).
  const usualTop = results[0] ? usualStandings.find((standing) => standing.foodId === results[0].id) : undefined;
  const selectFood = (food: Food, presetGrams?: number) => {
    // Remember what this query was resolved to: typing it again ranks this food first.
    if (query.trim()) recordUsualPick(query, food.id, { meal: destinationMeal });
    haptic("selection");
    // Persist any live online food durably on-device so Portion, Diary,
    // Nutrients and cold relaunches always resolve its exact nutrition profile.
    if (!food.custom && !getCatalogFood(food.id)) {
      rememberBarcodeFood(food);
    }
    if (draft) {
      draft.onSelect(food);
      return;
    }
    /* A selection from a blank, untouched search is BROWSING: it does not
     * start an unfinished log on its own. Only a real query or an existing
     * durable session makes the choice part of a checkpointed log. */
    const source = state.foodLogDrafts.find((d) => d.id === state.activeFoodLogDraftId) ?? null;
    const hasSession = searchIsDirty(query) || source !== null;
    if (hasSession) {
      // Choosing a food continues the SAME session, carrying its id, query,
      // filter and destination into the portion step. A cold relaunch then
      // reopens the exact step, even for a past day or Quick Log source.
      const chosenServing = food.servings[0];
      const checkpoint: FoodLogDraft = {
        id: source?.id ?? newFoodLogDraftId(),
        step: "portion",
        query: source?.query ?? query,
        tab: source?.tab ?? tab,
        food: { foodId: food.id, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } },
        amount: String(presetGrams ?? chosenServing?.grams ?? 100),
        mode: "grams",
        servingLabel: "",
        servingGrams: 0,
        meal: source?.meal ?? destinationMeal,
        date: source?.date ?? targetDate,
        quickLog: source?.quickLog ?? state.quickLog.open,
        updatedAt: Date.now(),
      };
      recovery.checkpoint(checkpoint);
    }
    // The editor receives the SAME effective meal the search just named, so
    // a global Add food / Quick Log / resumed past-day destination cannot
    // silently change between the two surfaces. The meal stays editable there.
    dispatch({
      type: "openPortion",
      target: { foodId: food.id, meal: destinationMeal, ...(presetGrams ? { presetGrams } : {}) },
      continueDraft: hasSession,
    });
  };

  /* Round 8 · row identity through the keyboard transition.
   *
   * On iPhone 17 a tap aimed at Banana once opened the adjacent yogurt after
   * the native keyboard reflowed/panned the list. The row that must open is the
   * one the finger TOUCHED, captured at pointerdown — not the row a later
   * synthesized click happens to land on. One gesture opens at most one food:
   * pointerup commits the captured row and the single click WebKit synthesizes
   * afterwards is swallowed, whichever element it is retargeted at (a neighbour
   * row or the next editor). Drags and cancels select nothing, while mouse,
   * hardware-keyboard and assistive clicks still use their own target. */
  const tapState = useRef<RowTapState>(initialRowTapState());
  const selectRef = useRef(selectFood);
  selectRef.current = selectFood;
  const rowFoods = useRef(new Map<string, Food>());
  rowFoods.current = useMemo(() => new Map(shown.map((food) => [food.id, food])), [shown]);

  useEffect(() => {
    const rowIdAt = (target: EventTarget | null): string | null =>
      (target as Element | null)?.closest?.("[data-result-row]")?.getAttribute("data-result-row") ?? null;
    const commit = (rowId: string | null) => {
      const food = rowId ? rowFoods.current.get(rowId) : undefined;
      if (food) selectRef.current(food);
    };

    const onPointerDown = (event: PointerEvent) => {
      tapState.current = rowPointerDown(tapState.current, {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        x: event.clientX,
        y: event.clientY,
        rowId: rowIdAt(event.target) ?? "",
      });
    };
    const onPointerUp = (event: PointerEvent) => {
      const outcome = rowPointerUp(tapState.current, {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        x: event.clientX,
        y: event.clientY,
      }, TAP_SLOP_PX);
      tapState.current = outcome.state;
      if (outcome.rowId) {
        commit(outcome.rowId);
        // WebKit may never deliver the swallowed click; give up the
        // suppression so a later keyboard activation is not eaten.
        window.setTimeout(() => {
          tapState.current = releaseClickSuppression(tapState.current);
        }, TOUCH_CLICK_TIMEOUT_MS);
      }
    };
    const onClick = (event: MouseEvent) => {
      const before = tapState.current;
      const handled = before.swallowClick || before.intent !== null;
      const outcome = rowClick(before, { rowId: rowIdAt(event.target) });
      tapState.current = outcome.state;
      if (handled) {
        // This is the synthesized click (or a touch whose pointerup was
        // swallowed). Retargeting must not focus the next editor either.
        event.preventDefault();
        event.stopPropagation();
      }
      commit(outcome.rowId);
    };
    const onCancel = () => { tapState.current = rowPointerCancel(tapState.current); };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
      document.removeEventListener("click", onClick, true);
      if (!tapState.current.swallowClick) return;

      // The portion editor may mount before WebKit sends the touch click.
      // Keep the guard briefly, but let a fresh gesture or keyboard click through.
      const preventRetargetedClick = (event: MouseEvent) => {
        if (event.detail === 0 && !(event instanceof PointerEvent && event.pointerType === "touch")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      const removeClickGuard = () => {
        window.clearTimeout(guardTimeout);
        document.removeEventListener("click", preventRetargetedClick, true);
        document.removeEventListener("pointerdown", removeClickGuard, true);
      };
      const guardTimeout = window.setTimeout(removeClickGuard, TOUCH_CLICK_TIMEOUT_MS);
      document.addEventListener("click", preventRetargetedClick, true);
      document.addEventListener("pointerdown", removeClickGuard, true);
    };
  }, []);

  const desktopInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!desktop || event.key !== "ArrowDown") return;
    const first = document.querySelector<HTMLButtonElement>(".desktop-add-food [data-result-row]");
    if (first) { event.preventDefault(); first.focus(); }
  };
  const desktopRowKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (desktop && event.key === "ArrowDown") {
      event.preventDefault();
      (event.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
    }
  };

  return (
    <>
      {!draft ? <div className="screen-head">
        <h1 className="heading">Add food</h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={requestClose}
        >
          <Icon name="close" size={20} />
        </button>
      </div> : null}
      {draft ? null : (
        <div className="search-dest-group">
          <p className="screen-sub" data-testid="search-destination">
            {/* Name the same effective meal and day the portion editor will
                receive — from the global Add food route, a meal button, Quick
                Log preview, or a resumed past-day draft. */}
            {`Log to ${mealTitle(destinationMeal)} · ${formatShort(targetDate)}`}
          </p>
        </div>
      )}

      <div className={`search-row${query.length > 0 ? " is-typing" : ""}`}>
        <label className="sr-only" htmlFor="food-search">
          Search foods
        </label>
        <div className={`search-field${query.length > 0 ? " has-clear" : ""}`}>
          <span className="search-icon" aria-hidden="true">
            <Icon name="search" size={16} />
          </span>
          <input
            id="food-search"
            ref={searchInput}
            className="search-input"
            type="search"
            placeholder="Search foods"
            value={query}
            onChange={(e) => {
              if (draft) draft.onQueryChange(e.target.value);
              else {
                dispatch({ type: "setSearchQuery", query: e.target.value });
                checkpointSearch(e.target.value, tab);
              }
            }}
            autoComplete="off"
            onKeyDown={desktopInputKeyDown}
          />
          {query.length > 0 && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              onClick={() => {
                if (draft) draft.onQueryChange("");
                else {
                  dispatch({ type: "setSearchQuery", query: "" });
                  checkpointSearch("", tab);
                }
              }}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
        {query.length === 0 ? (
          <button type="button" className="barcode-open search-secondary" aria-label="Scan barcode" onPointerDown={BarcodeScan.preload} onFocus={BarcodeScan.preload} onClick={() => setScannerOpen(true)}>
            <Icon name="barcode" size={24} />
          </button>
        ) : null}
      </div>

      <DeferredScreen>
      {scannerOpen ? (
        <BarcodeScan
          customFoods={state.customFoods}
          desktop={desktop}
          onClose={closeScanner}
          onSelect={(food) => { setScannerOpen(false); selectFood(food); }}
          onCreateWithDraft={(customDraft) => {
            setScannerOpen(false);
            if (draft) draft.onCreateCustom(customDraft);
            else dispatch({ type: "openCustom", draft: customDraft });
          }}
          onCreate={() => {
            setScannerOpen(false);
            if (draft) draft.onCreateCustom();
            else dispatch({ type: "openCustom" });
          }}
        />
      ) : null}
      </DeferredScreen>

      {draft ? <button type="button" className="mike-row-action search-secondary" onClick={() => draft.onCreateCustom()}>Create a custom food</button> : null}

      {state.foodLogDraftError ? (
        <p className="foodlog-error" role="alert">{state.foodLogDraftError}</p>
      ) : null}

      {!draft && !desktop ? (
        <div className="chip-row search-secondary" role="radiogroup" aria-label="Food catalogue">
          {([
            { value: "all", label: "All foods" },
            { value: "my", label: "My foods" },
            { value: "meals", label: "Custom meals" },
          ] as const).map(({ value, label }) => (
            <label key={value} className={`chip search-filter${tab === value ? " chip-selected" : ""}`}>
              <input
                type="radio"
                name={filterName}
                value={value}
                checked={tab === value}
                onChange={() => {
                  dispatch({ type: "setSearchTab", tab: value });
                  // A filter change on an empty search is browsing only: keep
                  // the in-memory selection but write no checkpoint and open
                  // no safe-exit dialog. With real query text the filter is
                  // carried in the checkpoint and the normal flow applies.
                  if (searchIsDirty(query)) checkpointSearch(query, value);
                }}
              />
              {label}
            </label>
          ))}
        </div>
      ) : null}

      {desktop ? (
        <div className="desktop-search-tabs" role="tablist" aria-label="Food search results">
          {([ ["results", "Results"], ["recent", "Recent"], ["saved", "Saved portions"], ["mine", "Mine"], ["meals", "Custom meals"] ] as const).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={desktopTab === value} className={desktopTab === value ? "is-active" : ""} onClick={() => setDesktopTab(value)}>{label}</button>
          ))}
        </div>
      ) : null}

      {state.preferences.exclusions.length > 0 ? (
        <div className="search-allergen-bar search-secondary">
          <p className="search-allergen-disclosure" role="status">
            {hideExcluded
              ? `Hiding foods with ${state.preferences.exclusions.map((t) => EXCLUSION_LABELS[t] ?? t).join(", ")}.`
              : "Full catalog · Foods matching your exclusions are marked."}
          </p>
          <button
            type="button"
            className={`chip search-hide-excluded${hideExcluded ? " chip-selected" : ""}`}
            aria-pressed={hideExcluded}
            data-testid="search-hide-excluded"
            onClick={() => setHideExcluded((v) => !v)}
          >
            {hideExcluded ? "Show all" : `Hide ${state.preferences.exclusions.map((t) => EXCLUSION_LABELS[t] ?? t).join(", ")}`}
          </button>
        </div>
      ) : null}
      {!desktop || desktopTab === "results" || desktopTab === "mine" || desktopTab === "meals" ? <div className="search-results-head">
        <p className="search-section-label search-secondary">{desktopTab === "mine" ? "My foods" : desktopTab === "meals" ? "Custom meals" : "Food results"}</p>
      </div> : null}
      {!desktop || desktopTab === "results" || desktopTab === "mine" || desktopTab === "meals" ? <div className="food-search-results">
        {shown.map((f, index) => {
          const energy = f.per100g.energy;
          const knownEnergy = typeof energy === "number" && Number.isFinite(energy);
          const usual = index === 0 ? usualTop : undefined;
          return (
            <div key={f.id} className="search-result-wrap">
            <button
              type="button"
              className={`food-row search-result${usual ? " is-usual" : ""}`}
              data-result-row={f.id}
              onKeyDown={desktopRowKeyDown}
              {...(index === 0 ? { "data-mike-focus-result": "" } : {})}
            >
              <FoodTile className="search-result-icon" id={f.id} name={f.name} size={40} radius={12} customMeal={f.customMeal} />
              <span className="food-content">
                <span className="food-name-line">
                  <span className="food-name">{f.name}</span>
                  {usual ? <span className="search-usual-badge">{USUAL_BADGE_LABEL}</span> : null}
                </span>
                {matchingExclusions(f).length > 0 ? (
                  <span className="food-allergen-pill">Contains {matchingExclusions(f).join(", ")}</span>
                ) : null}
                {f.custom ? (
                  <>
                    <span className="mike-vrow-label">{f.customMeal ? "Custom meal" : "Custom food"}</span>
                    {f.customMeal ? null : <CustomFoodRowChip foodId={f.id} />}
                    <span className="food-sub">
                      <CompactMacros per100g={f.per100g} grams={f.servings[0]?.grams ?? 100} />
                    </span>
                  </>
                ) : (
                  <span className="food-sub">
                    <span>{searchSubtitleText(sourceLineFor(f))}</span>
                    <span className="mike-sub-dot" aria-hidden="true">·</span>
                    <CompactMacros per100g={f.per100g} grams={100} />
                  </span>
                )}
                {usual ? (
                  <span className="search-usual-why">{usualExplanation(query, usual.count)}</span>
                ) : null}
              </span>
              <span className="food-kcal">
                <span>{knownEnergy ? String(Math.round(f.custom ? (energy * (f.servings[0]?.grams ?? 100)) / 100 : energy)) : "—"}</span>
                {knownEnergy ? (
                  f.custom ? (
                    <span className="food-kcal-unit">kcal<span aria-hidden="true"> / </span><span className="sr-only"> per </span>serving</span>
                  ) : (
                    <span className="food-kcal-unit">kcal<span aria-hidden="true"> / </span><span className="sr-only"> per </span>100&nbsp;g</span>
                  )
                ) : null}
              </span>
            </button>
            <FavouriteStar
              foodId={f.id}
              name={f.name}
              qualifier={f.qualifier}
              onWillStar={() => {
                // An online food must stay on this device to resolve after reload.
                if (!f.custom && !getCatalogFood(f.id)) rememberBarcodeFood(f);
              }}
            />
            </div>
          );
        })}
      </div> : null}

      {desktop && desktopTab === "recent" ? <div className="food-search-results">{desktopRecents.map((entry) => {
        const food = getFood(entry.foodId);
        return food ? <button key={`${entry.foodId}-${entry.addedAt}`} type="button" className="food-row search-result" data-result-row={food.id} onKeyDown={desktopRowKeyDown} onClick={() => selectFood(food, entry.grams)}><span className="food-content"><span className="food-name">{food.name}</span><span className="food-sub">Recent · {entry.grams} g</span></span><span className="food-kcal">{food.per100g.energy == null ? "—" : Math.round(food.per100g.energy * entry.grams / 100)} kcal</span></button> : null;
      })}</div> : null}
      {desktop && desktopTab === "saved" ? <div className="food-search-results">{[...state.savedPortions].sort((a,b) => b.savedAt-a.savedAt).map((portion) => {
        const food = getFood(portion.foodId);
        return food ? <button key={portion.id} type="button" className="food-row search-result" data-result-row={food.id} onKeyDown={desktopRowKeyDown} onClick={() => selectFood(food, portion.grams)}><span className="food-content"><span className="food-name">{portion.name || food.name}</span><span className="food-sub">Saved portion · {portion.grams} g</span></span><span className="food-kcal">{food.per100g.energy == null ? "—" : Math.round(food.per100g.energy * portion.grams / 100)} kcal</span></button> : null;
      })}</div> : null}

      {results.length > 0 && onlinePending && needsCatalog ? (
        <p className="food-search-more" role="status" aria-live="polite" data-testid="search-pending-more">
          Searching more foods…
        </p>
      ) : null}

      {hidden > 0 ? (
        <p className="food-search-more search-secondary">
          Showing the first {shown.length} of {results.length} matches. Keep typing to narrow it down.
        </p>
      ) : null}

      {needsCatalog && !catalogFoods ? (
        <div className="food-search-empty" role="status">
          <p>{catalogError ? "The food catalogue couldn’t open." : "Loading foods…"}</p>
          {catalogError ? (
            <button type="button" className="mike-button mike-button-quiet" onClick={() => {
              setCatalogError(false);
              setCatalogRetry((attempt) => attempt + 1);
            }}>Try again</button>
          ) : null}
        </div>
      ) : results.length === 0 && onlinePending ? (
        <div className="food-search-empty" role="status" aria-live="polite" data-testid="search-pending">
          <p className="card-body">Searching…</p>
        </div>
      ) : results.length === 0 && onlineFailed ? (
        <section className="food-search-empty" role="status" data-testid="search-unreachable">
          <p className="strong">Couldn’t reach the online food databases.</p>
          <p className="card-body">Check your connection and try again, or enter the label from your package.</p>
          <button type="button" className="mike-button mike-button-quiet" onClick={() => setOnlineRetry((attempt) => attempt + 1)}>
            Try again
          </button>
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              onClick={() => dispatch({ type: "openCustom" })}
            >
              Create a custom food
            </button>
          ) : null}
        </section>
      ) : results.length === 0 && tab === "meals" ? (
        <section className="food-search-empty" data-testid="custom-meals-empty">
          <p className="strong">{mealFoods.length === 0 ? "No custom meals yet" : "No custom meals match this search."}</p>
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              data-testid="custom-meals-create"
              onClick={() => setMealSheetOpen(true)}
            >
              Create a custom meal
            </button>
          ) : null}
        </section>
      ) : results.length === 0 ? (
        <section className="food-search-empty">
          <p className="strong">No foods match this search.</p>
          <p className="card-body">
            Try a different name or enter the label from your package.
          </p>
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              onClick={() => dispatch({ type: "openCustom" })}
            >
              Create a custom food
            </button>
          ) : null}
        </section>
      ) : (
        <>
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              {...(tab === "meals" ? { "data-testid": "custom-meals-create" } : {})}
              onClick={() => (tab === "meals" ? setMealSheetOpen(true) : dispatch({ type: "openCustom" }))}
            >
              {tab === "meals" ? "Create a custom meal" : "Create a custom food"}
            </button>
          ) : null}
        </>
      )}

      {!draft
        ? createPortal(
            <CustomMealSheet
              open={mealSheetOpen}
              meal={destinationMeal}
              date={targetDate}
              onClose={() => setMealSheetOpen(false)}
            />,
            document.body,
          )
        : null}

      {tab !== "meals" && (shown.length === 0 || shown.some((f) => !f.custom)) ? (
        <p className="food-search-note search-secondary">Food amounts shown per 100 g.</p>
      ) : null}
    </>
  );
}
