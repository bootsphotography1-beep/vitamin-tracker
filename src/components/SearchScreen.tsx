import { useId, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppState, useFoodLogRecovery } from "../state/AppStateContext";
import { getCatalogFood, loadCatalog, loadedCatalogFoods, sourceLineFor } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { customToFood, useFoodResolver } from "../lib/foods";
import { rememberBarcodeFood } from "../lib/barcodeLookup";
import { EXCLUSION_LABELS, matchingExclusionLabels } from "../lib/allergens";
import { mergeSearchFoods, searchOnlineFoods } from "../lib/onlineFoodSearch";
import { computeTotals, type MealSlot } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { filterFoods, MAX_SEARCH_RESULTS } from "../lib/search";
import { ThemedIcon } from "./ui/ThemedIcon";
import { DeferredScreen, deferredScreen } from "./DeferredScreen";
import { mealTitle } from "./firstmeal/firstMealFormat";
import { FieldIcon } from "./ui/FieldIcon";
import { formatShort } from "../lib/dates";
import { newFoodLogDraftId, searchIsDirty, type FoodLogDraft } from "../lib/foodLogDraft";
import { DirtyExitDialog } from "./FoodLogDraft";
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
import "../styles/mike-food-search.css";

const BarcodeScan = deferredScreen(async () => (await import("./BarcodeScan")).BarcodeScan);
const FoodPhotoEstimator = deferredScreen(async () => (await import("./FoodPhotoEstimator")).FoodPhotoEstimator);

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
  onCreateCustom: () => void;
}

/** The class published while a keyboard is up AND a query is present. The
 *  stylesheet uses it to demote the scanner, filters and custom-food actions
 *  until Done or clear, and to render the design's compact search heading. */
const SEARCH_FOCUSED_CLASS = "mike-search-focused";
/** The app shell listens for this to re-reveal after the focused layout flips. */
const REVEAL_EVENT = "mike:reveal-focused";
const TOUCH_CLICK_TIMEOUT_MS = 500;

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
export function SearchScreen({ draft }: { draft?: SearchDraftProps } = {}) {
  const { state, dispatch } = useAppState();
  const filterName = useId();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [estimatorOpen, setEstimatorOpen] = useState(false);
  const query = draft ? draft.query : state.search.query;
  const tab = draft ? "all" : state.search.tab;
  const hasQuery = query.trim().length > 0;
  const needsCatalog = (hasQuery && tab === "all") || estimatorOpen;
  const [catalogFoods, setCatalogFoods] = useState(loadedCatalogFoods);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [onlineFoods, setOnlineFoods] = useState<Food[]>([]);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [onlineSources, setOnlineSources] = useState<Array<"usda" | "openfoodfacts">>([]);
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

  // Live internet search across USDA FoodData Central (Foundation, FNDDS,
  // SR Legacy & Branded) and Open Food Facts whenever the user types 2+ chars.
  useEffect(() => {
    const trimmed = query.trim();
    if (tab !== "all" || trimmed.length < 2) {
      setOnlineFoods([]);
      setOnlineSources([]);
      setOnlineLoading(false);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setOnlineLoading(true);
    const timer = window.setTimeout(() => {
      searchOnlineFoods(trimmed, { signal: controller.signal }).then(
        (outcome) => {
          if (!active) return;
          setOnlineFoods(outcome.foods);
          setOnlineSources(outcome.sources);
          setOnlineLoading(false);
        },
        () => {
          if (!active) return;
          setOnlineLoading(false);
        },
      );
    }, 320);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, tab]);
  /* The day the chosen food will actually be logged to. A Quick Log preview
   * can sit on another day, so the selected diary date is only the target
   * when no Quick Log is open. The first-meal draft keeps its own flow. */
  const targetDate = state.quickLog.open ? state.quickLog.date : state.selectedDate;

  /* Round 7 · the ordinary search checkpoint. The first-meal walkthrough
   * (`draft` prop) keeps its own storage and is deliberately untouched. */
  const [exitOpen, setExitOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const recovery = useFoodLogRecovery();
  const ordinary = !draft;
  const destinationMeal = state.search.meal ?? state.quickLog.meal ?? "breakfast";
  const dirty = ordinary && searchIsDirty(query);
  const activeDraft = state.foodLogDrafts.find((d) => d.id === state.activeFoodLogDraftId) ?? null;

  const checkpointSearch = (nextQuery: string, nextTab: "all" | "my") => {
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

  const requestClose = () => {
    if (dirty) {
      // Dismiss the software keyboard before presenting the alertdialog so all
      // three actions (Keep editing, Save for later, Discard) stay unobstructed.
      searchInput.current?.blur();
      setExitOpen(true);
    } else {
      dispatch({ type: "closeSearch" });
    }
  };

  const custom = useMemo<Food[]>(
    () => state.customFoods.map(customToFood),
    [state.customFoods],
  );
  const getFood = useFoodResolver(state.customFoods);
  const dayTotalParts = useMemo(() => {
    if (draft) return null;
    const dayEntries = state.diary.filter((e) => e.date === targetDate);
    if (dayEntries.length === 0) return null;
    const t = computeTotals(dayEntries, getFood).totals;
    const parts: string[] = [];
    if (t.energy.sum != null) parts.push(`${formatNumber(t.energy.sum, "kcal")}\u00A0kcal`);
    if (t.protein.sum != null) parts.push(`${formatAmountWithUnit(t.protein.sum, "g").replace(" ", "\u00A0")}\u00A0Protein`);
    if (t.carbohydrates.sum != null) parts.push(`${formatAmountWithUnit(t.carbohydrates.sum, "g").replace(" ", "\u00A0")}\u00A0Carbs`);
    if (t.totalFat.sum != null) parts.push(`${formatAmountWithUnit(t.totalFat.sum, "g").replace(" ", "\u00A0")}\u00A0Fat`);
    return parts.length > 0 ? parts : null;
  }, [draft, state.diary, targetDate, getFood]);
  /** Everything the search can reach: the user's own foods, the local USDA
   *  catalog, and live online USDA FDC + Open Food Facts matches. */
  const all = useMemo<Food[]>(() => {
    const local = needsCatalog && catalogFoods ? [...custom, ...catalogFoods] : custom;
    return mergeSearchFoods(local, onlineFoods);
  }, [custom, catalogFoods, needsCatalog, onlineFoods]);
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

  const matchingExclusions = (food: Food): string[] =>
    matchingExclusionLabels(food, state.preferences.exclusions);
  const results = useMemo(() => {
    const base = filterFoods(hasQuery ? all : curated, query, tab);
    if (!hideExcluded || state.preferences.exclusions.length === 0) return base;
    return base.filter((food) => matchingExclusionLabels(food, state.preferences.exclusions).length === 0);
  }, [all, curated, hasQuery, query, tab, hideExcluded, state.preferences.exclusions]);
  const shown = results.slice(0, MAX_SEARCH_RESULTS);
  const hidden = results.length - shown.length;
  const selectFood = (food: Food) => {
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
        amount: String(chosenServing?.grams ?? 100),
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
      target: { foodId: food.id, meal: destinationMeal },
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

  return (
    <>
      {!draft ? <div className="screen-head">
        <h1 className="heading">Add food</h1>
        <button
          type="button"
          className="text-link"
          onClick={requestClose}
        >
          Cancel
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
          {dayTotalParts ? (
            <p className="search-day-total search-secondary" data-testid="search-day-total">
              <span className="search-day-total-label">Total logged:</span>
              {dayTotalParts.map((part, idx) => (
                <span key={part} className="search-day-total-token">
                  {idx > 0 ? <span className="search-token-sep" aria-hidden="true">· </span> : null}
                  {part}
                </span>
              ))}
            </p>
          ) : null}
        </div>
      )}

      <div className="search-row">
        <label className="sr-only" htmlFor="food-search">
          Search foods
        </label>
        <div className={`search-field${query.length > 0 ? " has-clear" : ""}`}>
          <span className="search-icon" aria-hidden="true">
            <ThemedIcon
              light="/design-assets/v4/search-light-0.svg"
              dark="/design-assets/v4/search-dark-0.svg"
              width={16.5}
              height={16.5}
            />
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
              ×
            </button>
          )}
        </div>
        <button type="button" className="barcode-open search-secondary" aria-label="Scan barcode" onPointerDown={BarcodeScan.preload} onFocus={BarcodeScan.preload} onClick={() => setScannerOpen(true)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M8 8v8m4-8v8m4-8v8" />
          </svg>
          {/* At accessibility text sizes the separate action sits on its own
              row and is named in reading order, not by an icon alone. */}
          <span className="barcode-label" aria-hidden="true">Scan barcode</span>
        </button>
      </div>

      <button
        type="button"
        className="photo-estimate-trigger search-secondary"
        data-testid="search-photo-estimate"
        onPointerDown={FoodPhotoEstimator.preload}
        onFocus={FoodPhotoEstimator.preload}
        onClick={() => setEstimatorOpen(true)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
          <circle cx="12" cy="13" r="4" />
        </svg>
        <span>Snap meal photo · AI estimate</span>
      </button>

      <DeferredScreen>
      {estimatorOpen && catalogFoods ? <FoodPhotoEstimator
        open={estimatorOpen}
        mealLabel={mealTitle(draft?.meal ?? destinationMeal)}
        foods={all}
        diet={state.preferences.diet}
        exclusions={state.preferences.exclusions}
        onClose={() => setEstimatorOpen(false)}
        onDirectLog={(food, estimatedGrams) => {
          setEstimatorOpen(false);
          if (draft?.onQuickAdd) {
            draft.onQuickAdd(food, estimatedGrams);
            return;
          }
          if (draft) {
            draft.onSelect(food);
            return;
          }
          dispatch({
            type: "saveEntry",
            entry: {
              id: `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
              date: targetDate,
              foodId: food.id,
              grams: estimatedGrams,
              name: food.name,
              qualifier: food.qualifier,
              meal: destinationMeal,
              addedAt: Date.now(),
            },
            ...(state.activeFoodLogDraftId ? { draftId: state.activeFoodLogDraftId } : {}),
          });
        }}
        onApplyEstimate={(food, estimatedGrams) => {
          setEstimatorOpen(false);
          if (draft) {
            draft.onSelect(food);
            return;
          }
          dispatch({
            type: "openPortion",
            target: { foodId: food.id, meal: destinationMeal, presetGrams: estimatedGrams },
            continueDraft: false,
          });
        }}
      /> : null}

      {scannerOpen ? (
        <BarcodeScan
          onClose={() => setScannerOpen(false)}
          onSelect={(food) => { setScannerOpen(false); selectFood(food); }}
          onCreate={() => {
            setScannerOpen(false);
            if (draft) draft.onCreateCustom();
            else dispatch({ type: "openCustom" });
          }}
        />
      ) : null}
      </DeferredScreen>

      {draft ? <button type="button" className="mike-row-action search-secondary" onClick={draft.onCreateCustom}>Create a private food</button> : null}

      {state.foodLogDraftError ? (
        <p className="foodlog-error" role="alert">{state.foodLogDraftError}</p>
      ) : null}

      {!draft ? (
        <div className="chip-row search-secondary" role="radiogroup" aria-label="Food catalogue">
          {([
            { value: "all", label: "All foods" },
            { value: "my", label: "My foods" },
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
      <div className="search-results-head">
        <p className="search-section-label search-secondary">Food results</p>
        {onlineLoading ? (
          <span className="search-live-status" role="status" aria-live="polite">
            <span className="search-live-dot" aria-hidden="true" />
            Searching live food databases…
          </span>
        ) : hasQuery && tab === "all" && onlineSources.length > 0 ? (
          <span className="search-live-badge" data-testid="search-online-badge">
            Live {onlineSources.includes("usda") && onlineSources.includes("openfoodfacts")
              ? "USDA + Open Food Facts"
              : onlineSources.includes("openfoodfacts")
                ? "Open Food Facts"
                : "USDA"}
          </span>
        ) : null}
      </div>
      <div className="food-search-results">
        {shown.map((f, index) => {
          const energy = f.per100g.energy;
          const knownEnergy = typeof energy === "number" && Number.isFinite(energy);
          return (
            <button
              key={f.id}
              type="button"
              className="food-row search-result"
              data-result-row={f.id}
              {...(index === 0 ? { "data-mike-focus-result": "" } : {})}
            >
              <span className="search-result-icon"><FieldIcon name="leaf" size={17} /></span>
              <span className="food-content">
                <span className="food-name">{f.name}</span>
                {matchingExclusions(f).length > 0 ? (
                  <span className="food-allergen-pill">Contains {matchingExclusions(f).join(", ")}</span>
                ) : null}
                <span className="food-sub">{sourceLineFor(f)}</span>
              </span>
              <span className="food-kcal">
                <span>{knownEnergy ? String(Math.round(energy)) : "—"}</span>
                {knownEnergy ? (
                  <span className="food-kcal-unit">kcal<span aria-hidden="true"> / </span><span className="sr-only"> per </span>100 g</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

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
      ) : results.length === 0 && onlineLoading ? (
        <div className="food-search-empty" role="status" aria-live="polite">
          <p className="strong">Searching online food databases…</p>
          <p className="card-body">Checking USDA FoodData Central and Open Food Facts.</p>
        </div>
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
          {!draft ? <p className="card-body muted-note search-secondary">Choose a food to set its portion and meal.</p> : null}
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              onClick={() => dispatch({ type: "openCustom" })}
            >
              Create a custom food
            </button>
          ) : null}
        </>
      )}

      <p className="food-search-note search-secondary">Food amounts shown per 100 g.</p>

      <DirtyExitDialog
        open={exitOpen}
        title="Leave this search?"
        description="Save your search to pick up here later."
        error={state.foodLogDraftError}
        testId="foodlog-search-exit"
        onKeepEditing={() => {
          setExitOpen(false);
          requestAnimationFrame(() => searchInput.current?.focus());
        }}
        onSaveForLater={() => {
          // The write's own outcome — never last render's error flag — decides
          // whether the dialog closes. On failure it stays open with the input.
          const outcome = checkpointSearch(query, tab);
          if (!outcome.ok) return;
          recovery.endSession();
          setExitOpen(false);
          dispatch({ type: "closeSearch" });
        }}
        onDiscard={() => {
          const outcome = recovery.discard(activeDraft?.id ?? null);
          if (!outcome.ok) return;
          setExitOpen(false);
          dispatch({ type: "closeSearch" });
        }}
      />
    </>
  );
}
