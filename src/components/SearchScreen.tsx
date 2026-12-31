import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useAppState } from "../state/AppStateContext";
import { getCatalogFood, loadCatalog, loadedCatalogFoods, sourceLineFor } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { customToFood, useFoodResolver } from "../lib/foods";
import { rememberBarcodeFood, rememberedBarcodeFoods, rememberedFoodsRevision, subscribeRememberedFoods } from "../lib/barcodeLookup";
import { isDeletedFood } from "../lib/deletedFoods";
import { toggleFavourite, useFavouriteCatalogReady, useFavouriteFoods, type FavouriteFood } from "../lib/foodFavourites";
import { CustomFoodRowChip } from "./CustomFoodRowChip";
import { CustomMealSheet } from "./CustomMealSheet";
import { nativeBarcodePlugin } from "../lib/nativeBarcode";
import { EXCLUSION_LABELS, matchingExclusionLabels } from "../lib/allergens";
import { mergeSearchFoods, peekOnlineSearch, searchOnlineFoods } from "../lib/onlineFoodSearch";
import { HELD_ROWS, holdShownRows, LruMap } from "../lib/searchCache";
import { resolveLogMeal, type MealId } from "../lib/diaryMeals";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { displayMealName } from "../lib/mealDisplay";
import { databaseName } from "./FoodSourceLine";
import { blankQueryPool, canSearchImmediately, filterFoods, searchHistory, isExactNameMatch, matchFoods, MAX_SEARCH_RESULTS, warmSearchIndex, type FoodSearchTab } from "../lib/search";
import { haptic } from "../lib/haptics";
import {
  learnedStandingsForQuery,
  recordUsualPick,
  USUAL_BADGE_LABEL,
  usualExplanation,
} from "../lib/usualFoods";
import { DeferredScreen, deferredScreen } from "./DeferredScreen";
import { PackageScan } from "./DeferredPackageScan";
import { Icon } from "./ui/Icon";
import { usePresence } from "./motion/usePresence";
import { useUndoToastOptional } from "./motion/UndoToast";
import { useReducedMotion } from "./motion/useReducedMotion";
import { collapseRow } from "./motion/rowCollapse";
import { MOTION_S_CURVE } from "./motion/motionTokens";
import { holdUntilPainted } from "./motion/holdUntilPainted";
import { planRowMoves, ROW_MOVE_MS } from "./motion/listReorder";
import { runSheetRoute } from "./motion/sheetRouteTransition";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { useFoodSearchPreview, type PortionToLog, type SearchActions, type SearchChip } from "./searchPreview/slot";
import { FavouriteStar } from "./ui/FoodRowIcon";
import { FoodTile } from "./v7/FoodTile";
import { formatShort } from "../lib/dates";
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
import { FoodNameText, MacroColumnHead, MacroColumns } from "./MacroColumns";
import { basisGrams, chooseSearchBasis, SEARCH_RESULTS_BASIS } from "../lib/searchBasis";
import { formatLoggedAmount, loggedAmountOf, formatRowAmount, type LoggedAmount } from "../lib/loggedAmount";
import { dayName, whenTimestamp } from "../lib/logWhen";
import "../styles/search-inspicado.css";
import "../styles/orbit-search.css";
import { foodNameParts, qualifierLine, resultTitleParts } from "../lib/foodTitle";
import { useSearchSubmit, type SubmittedSearch } from "./search/useSearchSubmit";
import { OrbitSearchTabs } from "./orbit/OrbitSearchTabs";
import { OrbitResultRow } from "./orbit/OrbitResultRow";
import { startingAmountFor, type StartingAmount } from "../lib/startingAmount";
import { todayKey } from "../lib/dates";
import { lowerInSentence } from "../i18n";
export { qualifierLine, resultTitleParts };
import type { CustomFoodDraft } from "../lib/labelOcr";
import { customDraftForMiss, missBarcode, type BarcodeMiss } from "../lib/barcodeMiss";
import { packageScanAvailable } from "../lib/packageScan";
import type { UndoToastHandle } from "./motion/undoToastController";
import { msg, t, useT } from "../i18n";

/** An exclusion tag's display name (EXCLUSION_LABELS stays English for Mike's AI requests). */
function exclusionLabel(id: string): string {
  const label = (EXCLUSION_LABELS as Record<string, string | undefined>)[id];
  return label ? t(label) : id;
}

const BarcodeScan = deferredScreen(async () => (await import("./BarcodeScan")).BarcodeScan);

/** The draft destination of the search surface.
 *
 *  The same offline catalogue, the same quiet search control and the same
 *  result rows — but the selection goes into the first-meal DRAFT instead
 *  of the diary, and the screen owns its own query. */
export interface SearchDraftProps {
  query: string;
  meal?: MealId;
  onQueryChange: (query: string) => void;
  onSelect: (food: Food) => void;
  onQuickAdd?: (food: Food, grams: number) => void;
  onCreateCustom: (draft?: CustomFoodDraft) => void;
}

/** The class published while a keyboard is up AND a query is present. The
 *  stylesheet uses it to demote the scanner, filters and custom-food actions
 *  until Done or clear, and to render the design's compact search heading. */
const SEARCH_FOCUSED_CLASS = "mike-search-focused";
const NO_FAVOURITES: FavouriteFood[] = [];
/** The app shell listens for this to re-reveal after the focused layout flips. */
const REVEAL_EVENT = "mike:reveal-focused";
const TOUCH_CLICK_TIMEOUT_MS = 500;
/** How long typing must pause before the online databases are asked. Local results do not wait for it. */
export const ONLINE_SEARCH_DEBOUNCE_MS = 120;
/** Local match sets kept per sheet, so backspacing does not score the catalogue again. */
const LOCAL_MATCH_CACHE_ENTRIES = 24;
const NO_FOODS: Food[] = [];
const NO_EXCLUSIONS: string[] = [];
function readyCatalog() {
  const foods = loadedCatalogFoods();
  return foods && canSearchImmediately(foods) ? foods : undefined;
}

/** A result's subtitle line: its source, then "per 100 g". The spaces between
 *  a number and its unit are non-breaking, so "100 g" never splits across two
 *  lines and leaves the "g" alone. */
/** The short database name at the right of a result (Figma 184:458): "USDA SR", "USDA FDC" (Foundation and branded are both
 *  FoodData Central), "Open Food Facts". */
export function searchSourceLabel(food: Parameters<typeof databaseName>[0]): string {
  const { label } = databaseName(food);
  return label === "USDA Foundation" || label === "USDA branded" ? "USDA FDC" : label;
}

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
/** What the search had learned when a result was opened. Opening it teaches the search something new, and
 *  using that straight away would reorder the rows under a person swiping back to them. */
let leftResults: { query: string; standings: ReturnType<typeof learnedStandingsForQuery>; held: HeldRows | null; submitted: SubmittedSearch | null } | null = null;

/** The rows on screen for one search, which a late online answer must not move. */
interface HeldRows {
  key: string;
  ids: string[];
  /** How many of them, from the top, stay put. */
  count: number;
}

export function SearchScreen({ draft, desktop = false, startInBarcode = false, inputRef }: { draft?: SearchDraftProps; desktop?: boolean; startInBarcode?: boolean; inputRef?: React.Ref<HTMLInputElement> } = {}) {
  const t = useT();
  const { state, dispatch } = useAppState();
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
  // Keep typing out of the app-wide provider. Commit on navigation so Back
  // restores the query, and accept incoming searches from other screens.
  const [typed, setTyped] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (state.search.open) setTyped(null);
  }, [state.search.query, state.search.open]);
  const query = draft ? draft.query : desktop ? state.search.query : typed ?? state.search.query;
  const changeQuery = (value: string) => {
    if (draft) draft.onQueryChange(value);
    else if (desktop) dispatch({ type: "setSearchQuery", query: value });
    else setTyped(value);
  };
  const saveQuery = () => {
    if (!draft && query !== state.search.query) dispatch({ type: "setSearchQuery", query });
  };
  const tab: FoodSearchTab = draft ? "all" : desktop ? (desktopTab === "mine" ? "my" : desktopTab === "meals" ? "meals" : "all") : state.search.tab;
  const isPhone = !draft && !desktop;
  /* A food search variation being tried (searchPreview/slot.ts). Null in a release build: nothing below changes then. */
  const slot = useFoodSearchPreview();
  const preview = isPhone ? slot : null;
  const [proteinChip, setProteinChip] = useState(false);
  const chip: SearchChip = preview && proteinChip && tab === "all" ? "protein" : tab;
  const previewOpen = useRef<((food: Food) => boolean) | null>(null);
  /* Logging from a row keeps the search open, so the rows stay in the order they were tapped in. */
  const [pinned, setPinned] = useState<{ key: string; ids: string[] } | null>(null);
  const frequent = useRef<ReadonlySet<string> | null>(null);
  if (preview && !frequent.current) frequent.current = new Set(state.diary.map((entry) => entry.foodId));
  const hasQuery = query.trim().length > 0;
  const needsCatalog = hasQuery && tab === "all";
  const [catalogFoods, setCatalogFoods] = useState(readyCatalog);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  /* The latest online answer (partial or whole) and the query it answers. */
  const [online, setOnline] = useState<{ query: string; foods: Food[] } | null>(null);
  /* The query the online search last finished for, and whether it could reach
   * the food databases. Pending is DERIVED from it (see below), so the empty
   * state can never flash between a keystroke and the effect that starts the
   * search. */
  const [onlineSettled, setOnlineSettled] = useState<{ query: string; failed: boolean } | null>(null);
  const [onlineRetry, setOnlineRetry] = useState(0);
  const [hideExcluded, setHideExcluded] = useState(false);
  // Publish the large catalogue only once its index is ready. A keystroke
  // during warmup can still search the diary, scans and curated foods.
  useEffect(() => {
    if (catalogFoods) return;
    const controller = new AbortController();
    const { signal } = controller;
    loadCatalog().then(async foods => {
      if (signal.aborted) return;
      await warmSearchIndex(foods, { signal });
      if (!signal.aborted) setCatalogFoods(foods);
    }).catch(() => { if (!signal.aborted) setCatalogError(true); });
    return () => controller.abort();
  }, [catalogFoods, catalogRetry]);

  const resultsListRef = useRef<HTMLDivElement>(null);
  /* Asks the online databases now instead of when typing pauses. */
  const flushOnline = useRef<(() => void) | null>(null);
  /* How many rows from the top a late answer leaves alone: what is in view, three at least. */
  const heldCount = useRef(leftResults && leftResults.query === query && state.search.returned ? leftResults.held?.count ?? HELD_ROWS : HELD_ROWS);
  const heldRows = useRef<HeldRows | null>(
    leftResults && leftResults.query === query && state.search.returned ? leftResults.held : null,
  );
  const countRowsInView = useCallback(() => {
    const list = resultsListRef.current;
    const pane = list?.closest<HTMLElement>(".scroll-viewport");
    if (!list || !pane || pane.scrollTop <= 0) return HELD_ROWS;
    const bottom = pane.getBoundingClientRect().bottom;
    const inView = Array.from(list.querySelectorAll(".search-result-wrap"))
      .filter((row) => row.getBoundingClientRect().top < bottom).length;
    return Math.max(HELD_ROWS, inView);
  }, []);

  const trimmedQuery = query.trim().toLowerCase().replace(/\s+/g, " ");
  // Live search across USDA FoodData Central and Open Food Facts. Every
  // keystroke restarts it: the previous request is cancelled and its late
  // answer ignored, a short pause lets a burst of typing settle into one
  // request, and the last answer stays on screen (re-filtered by the new text)
  // until the next one lands. An answered query comes back from the cache at
  // once, and each source's results show as soon as they arrive.
  useEffect(() => {
    const trimmed = trimmedQuery;
    if (tab !== "all" || trimmed.length < 2) {
      setOnline(null);
      setOnlineSettled(null);
      return;
    }
    const cached = peekOnlineSearch(trimmed);
    if (cached.exact) {
      setOnline({ query: trimmed, foods: cached.foods });
      setOnlineSettled({ query: trimmed, failed: false });
      return;
    }
    setOnlineSettled(null);
    const controller = new AbortController();
    let active = true;
    /* The last answer's foods that this text still matches stay alongside the
     * new ones, so a row on screen never vanishes because an answer landed. */
    let carried: Food[] | null = null;
    const show = (foods: Food[]) => {
      heldCount.current = countRowsInView();
      setOnline((previous) => {
        carried ??= previous && (trimmed.startsWith(previous.query) || previous.query.startsWith(trimmed))
          ? filterFoods(previous.foods, trimmed, "all") : [];
        return { query: trimmed, foods: mergeSearchFoods(foods, carried) };
      });
    };
    const ask = () => {
      window.clearTimeout(timer);
      flushOnline.current = null;
      searchOnlineFoods(trimmed, {
        signal: controller.signal,
        onPartial: (foods) => { if (active) show(foods); },
      }).then(
        (outcome) => {
          if (!active) return;
          show(outcome.foods);
          setOnlineSettled({ query: trimmed, failed: outcome.status !== "ok" && outcome.foods.length === 0 });
        },
        () => {
          if (!active) return;
          setOnlineSettled({ query: trimmed, failed: true });
        },
      );
    };
    const timer = window.setTimeout(ask, ONLINE_SEARCH_DEBOUNCE_MS);
    flushOnline.current = ask;
    return () => {
      active = false;
      flushOnline.current = null;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, tab, onlineRetry, countRowsInView]);
  const onlineWanted = tab === "all" && trimmedQuery.length >= 2;
  /* Read while rendering, so a cached answer (or the answer for a shorter start
   * of this text) is in the same paint as the keystroke. */
  const cachedOnline = useMemo(
    () => (onlineWanted ? peekOnlineSearch(trimmedQuery) : null),
    [onlineWanted, trimmedQuery, onlineRetry],
  );
  const onlineFoods = useMemo<Food[]>(() => {
    if (!onlineWanted) return NO_FOODS;
    if (cachedOnline?.exact) return cachedOnline.foods;
    const related = online && (trimmedQuery.startsWith(online.query) || online.query.startsWith(trimmedQuery));
    if (!related) return cachedOnline?.foods ?? NO_FOODS;
    return cachedOnline?.foods.length ? mergeSearchFoods(online.foods, cachedOnline.foods) : online.foods;
  }, [onlineWanted, cachedOnline, online, trimmedQuery]);
  const onlinePending = onlineWanted && !cachedOnline?.exact && onlineSettled?.query !== trimmedQuery;
  const onlineFailed = onlineWanted && !onlinePending && !cachedOnline?.exact && onlineSettled?.failed === true;
  /* The day the chosen food will actually be logged to. A Quick Log preview
   * can sit on another day, so the selected diary date is only the target
   * when no Quick Log is open. The first-meal draft keeps its own flow. */
  const targetDate = state.quickLog.open ? state.quickLog.date : state.selectedDate;

  const [mealSheetOpen, setMealSheetOpen] = useState(false);
  const diaryMeals = useDiaryMeals();
  // The meal comes from the person's own meals: one hidden meanwhile falls back to their first visible meal.
  const destinationMeal = resolveLogMeal(diaryMeals.config, state.search.meal ?? state.quickLog.meal);

  /* Leaving a search just leaves it: nothing is asked and nothing is kept. */
  const requestClose = () => {
    dispatch({ type: "closeSearch" });
  };

  const custom = useMemo<Food[]>(
    () => state.customFoods.filter((c) => !c.quickMacro && !c.archived).map(customToFood),
    [state.customFoods],
  );
  /** Custom meals: the quick-macro foods My foods leaves out. Their own tab only. */
  const mealFoods = useMemo<Food[]>(
    () => state.customFoods.filter((c) => c.quickMacro && !c.archived).map((c) => ({ ...customToFood(c), customMeal: true })),
    [state.customFoods],
  );
  const getFood = useFoodResolver(state.customFoods);
  /* Barcode products this device has scanned before. They were only ever
   * resolved by barcode, so a name search could not find them. Read again
   * each time a search starts, so a product scanned just now is included. */
  const forgottenRevision = useSyncExternalStore(subscribeRememberedFoods, rememberedFoodsRevision);
  const remembered = useMemo<Food[]>(() => (needsCatalog ? rememberedBarcodeFoods() : []), [needsCatalog, forgottenRevision]);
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
  }, [focused, catalogFoods]);
  // Online results can change what sits under the field, but must not pull a
  // person who has scrolled down the list back up to it.
  useLayoutEffect(() => {
    const pane = resultsListRef.current?.closest<HTMLElement>(".scroll-viewport");
    if (pane && pane.scrollTop > 0) return;
    document.dispatchEvent(new Event(REVEAL_EVENT));
  }, [onlineFoods]);

  const diary = useMemo(() => searchHistory(state.diary), [state.diary]);
  /* Starred foods rise among equally good matches, within the same bounded
   * history boost as the diary frequency (see search.ts). */
  const favouriteFoods = useFavouriteFoods();
  const favouriteIds = useMemo(() => new Set(favouriteFoods.map((fav) => fav.foodId)), [favouriteFoods]);
  /* My favorites: the starred foods, newest star first, resolved to their live
   * records (catalogue favourites resolve once the catalogue has loaded). A food
   * un-starred here keeps its row, with an empty star, until the person leaves
   * the tab, so a mistaken tap is one more tap to undo. */
  const favouritesCatalogReady = useFavouriteCatalogReady(tab === "favorites" ? favouriteFoods : NO_FAVOURITES);
  const favouriteOrder = useRef<string[]>([]);
  const favouritePool = useMemo<Food[]>(() => {
    if (tab !== "favorites") {
      favouriteOrder.current = [];
      return [];
    }
    const starred = favouriteFoods.map((fav) => fav.foodId);
    const seen = new Set(favouriteOrder.current);
    const order = [...starred.filter((id) => !seen.has(id)), ...favouriteOrder.current];
    favouriteOrder.current = order;
    // A deleted custom food stays deleted here too.
    return order.filter((id) => !isDeletedFood(id, state.customFoods)).map((id) => getFood(id)).filter((food): food is Food => food != null);
  }, [tab, favouriteFoods, getFood, state.customFoods, favouritesCatalogReady, forgottenRevision]); // the ready counter re-resolves catalogue favourites once they load
  const exclusionCache = useMemo(() => new WeakMap<Food, string[]>(), [state.preferences.exclusions]);
  const matchingExclusions = (food: Food): string[] => {
    let labels = exclusionCache.get(food);
    if (!labels) {
      const found = matchingExclusionLabels(food, state.preferences.exclusions);
      labels = found.length > 0 ? found : NO_EXCLUSIONS;
      exclusionCache.set(food, labels);
    }
    return labels;
  };
  /* What the user taught the search, on this device only (see usualFoods.ts):
   * every food picked for this query or one it extends or completes ("93 le"
   * and "93 lean"). A pick lifts its food; a food picked often enough is
   * "Your usual" and leads, below only an exact name match. */
  const learnedStandings = useMemo(() => {
    if (!hasQuery || tab !== "all") return [];
    // Back from Food details: the list the person left, in the order they left it.
    if (typed === null && leftResults && leftResults.query === query && state.search.returned) return leftResults.standings;
    return learnedStandingsForQuery(query, Date.now(), { includeRelated: true });
  }, [hasQuery, query, tab, state.search.returned, typed]);
  const usualStandings = useMemo(() => learnedStandings.filter((standing) => standing.usual), [learnedStandings]);
  const learnedWeights = useMemo(
    () => new Map(learnedStandings.map((standing) => [standing.foodId, standing.weight])),
    [learnedStandings],
  );
  const usualWeights = useMemo(
    () => new Map(usualStandings.map((standing) => [standing.foodId, standing.weight])),
    [usualStandings],
  );
  // Resolve each logged id once, including on an empty query. Re-resolve
  // after catalogue load so a cold start can recover additional USDA ids.
  const recent = useMemo(() => {
    const found: Food[] = [];
    const own = new Map(custom.map(food => [food.id, food]));
    const ids = [...diary.history.keys()].sort((a, b) => diary.history.get(b)! - diary.history.get(a)!);
    for (const id of ids) {
      const food = own.get(id) ?? getFood(id);
      if (food && (!food.custom || own.has(id)) && !food.customMeal && !isDeletedFood(id, state.customFoods)) found.push(food);
    }
    return found;
  }, [diary, custom, getFood, state.customFoods, catalogFoods, forgottenRevision]);
  const curated = useMemo(() => mergeSearchFoods(recent, blankQueryPool(custom, FOODS)), [recent, custom]);
  const personal = useMemo(() => {
    const starred = favouriteFoods.flatMap(({ foodId }) => {
      const food = getFood(foodId);
      return food && !food.custom && !isDeletedFood(foodId, state.customFoods) ? [food] : [];
    });
    return mergeSearchFoods([...recent, ...custom], [...remembered, ...starred]);
  }, [recent, custom, remembered, favouriteFoods, state.customFoods, getFood]);
  // Cache matches and scores together, scoped to this diary and favourites.
  // A streamed answer only needs to score the new products.
  const localCache = useMemo(() => new LruMap<{ foods: Food[]; scores: WeakMap<Food, number | null> }>(
    LOCAL_MATCH_CACHE_ENTRIES,
  ), [personal, catalogFoods, favouriteIds, diary]);
  const local = useMemo(() => {
    if (!needsCatalog) return null;
    const hit = localCache.get(trimmedQuery);
    if (hit) return hit;
    const foods = mergeSearchFoods(matchFoods(personal, trimmedQuery), matchFoods(catalogFoods ?? FOODS, trimmedQuery));
    const entry = { foods, scores: new WeakMap<Food, number | null>() };
    localCache.set(trimmedQuery, entry);
    return entry;
  }, [needsCatalog, localCache, personal, catalogFoods, trimmedQuery]);
  const all = useMemo(() => {
    if (!local) return NO_FOODS;
    return onlineFoods.length ? mergeSearchFoods(local.foods, onlineFoods) : local.foods;
  }, [local, onlineFoods]);
  const holdKey = hasQuery && tab === "all" ? `${tab}|${trimmedQuery}` : null;
  /* Online results for this very text are in (in part or whole). */
  const onlineAnswered = online?.query === trimmedQuery || cachedOnline?.exact === true;

  const ranked = useMemo(() => {
    const ranking = { frequencyFirst: !desktop, ...diary, scores: local?.scores, usual: usualWeights, learned: learnedWeights, favourites: favouriteIds };
    // Phone Custom tab: BOTH custom foods and custom meals, foods first then meals.
    if (isPhone && (tab === "my" || tab === "meals")) {
      const foods = filterFoods(custom, query, "my", ranking);
      const meals = filterFoods(mealFoods, query, "meals", ranking);
      const combined = [...foods, ...meals];
      if (!hideExcluded || state.preferences.exclusions.length === 0) return combined;
      return combined.filter((food) => matchingExclusionLabels(food, state.preferences.exclusions).length === 0);
    }
    const pool = tab === "meals" ? mealFoods : tab === "favorites" ? favouritePool : hasQuery ? all : curated;
    let ranked = filterFoods(pool, query, tab, ranking);
    // A learned food the sources did not return (an online food saved on this
    // device after the list was read) joins the candidates. Like every other
    // food, it is shown only when it matches what is typed.
    if (learnedStandings.length > 0) {
      const present = new Set(ranked.map((food) => food.id));
      const missing: Food[] = [];
      for (const standing of learnedStandings) {
        if (present.has(standing.foodId) || isDeletedFood(standing.foodId, state.customFoods)) continue;
        const food = getFood(standing.foodId);
        if (food) missing.push(food);
      }
      const restored = missing.length > 0 ? filterFoods(missing, query, tab) : [];
      if (restored.length > 0) ranked = filterFoods(mergeSearchFoods(pool, restored), query, tab, ranking);
    }
    const held = heldRows.current;
    if (held && held.key === holdKey && onlineAnswered) {
      ranked = holdShownRows(ranked, held.ids.slice(0, heldCount.current), (food) => isExactNameMatch(food, query));
    }
    if (!hideExcluded || state.preferences.exclusions.length === 0) return ranked;
    return ranked.filter((food) => matchingExclusionLabels(food, state.preferences.exclusions).length === 0);
  }, [isPhone, desktop, all, curated, custom, mealFoods, favouritePool, hasQuery, query, tab, diary, local, favouriteIds, hideExcluded, state.preferences.exclusions, learnedStandings, usualWeights, learnedWeights, getFood, holdKey, onlineAnswered]);
  const pinKey = `${chip}|${trimmedQuery}`;
  const results = useMemo(() => {
    if (!preview) return ranked;
    const kept = chip === "all" || chip === "favorites" ? ranked : ranked.filter((food) => preview.keeps(chip, food));
    return pinned?.key === pinKey ? holdShownRows(kept, pinned.ids, () => false) : kept;
  }, [preview, ranked, chip, pinned, pinKey]);
  /* Enter puts the keyboard away and opens the whole list; the desktop page keeps its own keys. */
  const search = useSearchSubmit({
    query,
    preview: MAX_SEARCH_RESULTS,
    total: () => results.length,
    onSubmit: () => {
      if (onlineFailed) setOnlineRetry((attempt) => attempt + 1);
      else flushOnline.current?.();
    },
    initial: leftResults && leftResults.query === query && state.search.returned ? leftResults.submitted : null,
  });
  const shown = useMemo(() => results.slice(0, search.limit), [results, search.limit]);
  /* While the answer is on its way, note what is on screen: those rows stay put. */
  useLayoutEffect(() => {
    if (!holdKey) heldRows.current = null;
    else if (onlinePending) heldRows.current = { key: holdKey, ids: shown.map((food) => food.id), count: HELD_ROWS };
  }, [holdKey, onlinePending, shown]);

  /* Phone only: each row's starting amount. A Map of the last logged row per
   * food is built once, so startingAmountFor only ever scans that food's own
   * row instead of the whole diary per result. Each food keeps the same object
   * until the diary changes, so an unchanged row does not render again. */
  const lastRows = useMemo(() => {
    const rows = new Map<string, { foodId: string; grams: number; amount?: number; unit?: string; addedAt: number }>();
    if (!isPhone) return rows;
    for (const entry of state.diary) {
      if (entry.grams <= 0) continue;
      const existing = rows.get(entry.foodId);
      if (!existing || entry.addedAt >= existing.addedAt) {
        rows.set(entry.foodId, {
          foodId: entry.foodId,
          grams: entry.grams,
          amount: entry.amount,
          unit: entry.unit,
          addedAt: entry.addedAt,
        });
      }
    }
    return rows;
  }, [isPhone, state.diary]);
  const startCache = useMemo(() => new WeakMap<Food, StartingAmount>(), [lastRows]);
  const startingAmount = (food: Food): StartingAmount => {
    let start = startCache.get(food);
    if (!start) {
      const last = lastRows.get(food.id);
      start = startingAmountFor(food, last ? [last] : []);
      startCache.set(food, start);
    }
    return start;
  };

  /* Blank phone All tab: up to 3 foods logged at least twice at the destination meal,
   * in their existing relative order, then the rest. Never reorders within a group. */
  const oftenGroups = useMemo(() => {
    if (!isPhone || hasQuery || tab !== "all") return { often: [] as Food[], rest: shown };
    const counts = new Map<string, number>();
    for (const entry of state.diary) {
      if (entry.meal !== destinationMeal) continue;
      counts.set(entry.foodId, (counts.get(entry.foodId) ?? 0) + 1);
    }
    const often: Food[] = [];
    const rest: Food[] = [];
    for (const food of shown) {
      if (often.length < 3 && (counts.get(food.id) ?? 0) >= 2) often.push(food);
      else rest.push(food);
    }
    return { often, rest };
  }, [isPhone, hasQuery, tab, shown, state.diary, destinationMeal]);

  /* Phone Custom tab: split the concatenated results back into foods and meals for the two groups. */
  const customGroups = useMemo(() => {
    if (!isPhone || (tab !== "my" && tab !== "meals")) return { foods: [] as Food[], meals: [] as Food[] };
    return {
      foods: shown.filter((f) => !f.customMeal),
      meals: shown.filter((f) => f.customMeal),
    };
  }, [isPhone, tab, shown]);

  /* The serving every result is compared at ("Results for 5.5 oz"), or null for per 100 g. One switch:
   * SEARCH_RESULTS_BASIS in src/lib/searchBasis.ts. Only a typed search has a basis; the blank-query picks and
   * the Meals tab keep their own basis. Desktop keeps per 100 g. */
  const basis: LoggedAmount | null = useMemo(
    () => (!isPhone && !desktop && hasQuery && tab !== "meals" ? chooseSearchBasis(results, state.diary, SEARCH_RESULTS_BASIS) : null),
    [isPhone, desktop, hasQuery, tab, results, state.diary],
  );
  const desktopRecents = useMemo(() => {
    if (!desktop) return [];
    const seen = new Set<string>();
    return [...state.diary].sort((a, b) => b.addedAt - a.addedAt).filter((entry) => {
      if (seen.has(entry.foodId)) return false;
      seen.add(entry.foodId);
      return Boolean(getFood(entry.foodId)) && !isDeletedFood(entry.foodId, state.customFoods);
    }).slice(0, 12);
  }, [desktop, state.diary, state.customFoods, getFood, forgottenRevision]);
  const hidden = results.length - shown.length;
  /* The badge marks the strongest usual food: the first result, or the first
   * after the exact name matches it never outranks (see search.ts). */
  const usualTop = useMemo(() => {
    if (usualStandings.length === 0) return undefined;
    const byId = new Map(usualStandings.map((standing) => [standing.foodId, standing]));
    for (let index = 0; index < results.length; index += 1) {
      const standing = byId.get(results[index].id);
      if (standing) return { index, standing };
      if (!isExactNameMatch(results[index], query)) return undefined;
    }
    return undefined;
  }, [usualStandings, results, query]);
  /* Re-ordered rows glide to their new place on the S-curve (MTG-98): a food that the
   * frequency ranking lifts to the top, or a list re-sorted when online results land,
   * no longer jumps. Rows are measured relative to the list after each commit; a row
   * that moved plays from its old offset. Big reshuffles (a new query) just appear. */
  const rowOffsets = useRef(new Map<string, number>());
  const rowMoves = useRef<Animation[]>([]);
  const shownKey = shown.map((food) => food.id).join("|");
  /* Custom foods and custom meals delete at once, with Undo; nothing asks to confirm. The row folds away first,
   * then the food goes. A food the diary still uses is archived instead (AppStateContext), so logged days keep
   * their nutrients. Undo puts back the exact record. */
  const undoToast = useUndoToastOptional();
  const reducedMotion = useReducedMotion();
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const deleting = useRef(new Set<string>());
  const lastTabRef = useRef<string>(chip);
  useLayoutEffect(() => {
    const list = resultsListRef.current;
    if (!list) {
      rowOffsets.current = new Map();
      return;
    }
    for (const animation of rowMoves.current) animation.cancel();
    rowMoves.current = [];
    // A tab switch remounts the list for the CSS entrance animation;
    // don't also play the JS reorder from the previous tab's positions.
    if (lastTabRef.current !== chip) {
      lastTabRef.current = chip;
      rowOffsets.current = new Map();
    }
    const listTop = list.getBoundingClientRect().top;
    const next = new Map<string, number>();
    const rowById = new Map<string, HTMLElement>();
    // Rows sit inside group cards on the phone, so iterate .search-result-wrap
    // elements inside the ref instead of the ref's direct children.
    const rowElements = isPhone
      ? Array.from(list.querySelectorAll<HTMLElement>(".search-result-wrap"))
      : Array.from(list.children) as HTMLElement[];
    for (const row of rowElements) {
      const id = row.querySelector("[data-result-row]")?.getAttribute("data-result-row");
      if (!id) continue;
      next.set(id, row.getBoundingClientRect().top - listTop);
      rowById.set(id, row);
    }
    const previous = rowOffsets.current;
    rowOffsets.current = next;
    // A deleting row collapses on its own (rowCollapse.ts); a restored one settles in.
    if (reducedMotion || deleting.current.size > 0 || restoredId) return;
    const moves = planRowMoves(previous, next);
    if (moves.length === 0 || typeof list.animate !== "function") return;
    rowMoves.current = moves.map(([id, dy]) => rowById.get(id)!.animate(
      [{ transform: `translate3d(0px, ${dy.toFixed(1)}px, 0px)` }, { transform: "translate3d(0px, 0px, 0px)" }],
      { duration: ROW_MOVE_MS, easing: MOTION_S_CURVE },
    ));
    holdUntilPainted(rowMoves.current);
  }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    for (const animation of rowMoves.current) animation.cancel();
  }, []);
  const deleteCustom = (food: Food, row: HTMLElement | null) => {
    const record: CustomFood | undefined = state.customFoods.find((c) => c.id === food.id);
    if (!record || deleting.current.has(food.id)) return;
    deleting.current.add(food.id);
    haptic("medium");
    void collapseRow(row, reducedMotion).then(() => {
      deleting.current.delete(food.id);
      dispatch({ type: "deleteCustomFood", id: food.id });
      undoToast?.showUndoToast({
        message: record.quickMacro ? t("Custom meal deleted") : t("Custom food deleted"),
        variant: "compact",
        onUndo: () => {
          haptic("selection");
          dispatch({ type: "restoreCustomFood", food: record });
          setRestoredId(record.id);
        },
      });
    });
  };
  /* Barcode not recognized (Fin, 2026-12-17, copy and flow 2026-12-20): the scanner closes and the miss slides up
   * as a toast over Search foods, "Barcode not recognized. Would you like to add food?", with Add food and a close.
   * Add food photographs the nutrition label, then the front of the package, and Mike reads them into an editable
   * food saved under the barcode (PackageScan). Where no label reader is set up it opens the typed Custom food form,
   * barcode filled in. The toast stays until one is tapped, it is swiped away, the scanner opens again or this
   * screen goes. */
  const missToast = useRef<UndoToastHandle | null>(null);
  const [packageMiss, setPackageMiss] = useState<BarcodeMiss | null>(null);
  const createCustom = useCallback((custom: CustomFoodDraft) => {
    saveQuery();
    if (draft) draft.onCreateCustom(custom);
    else dispatch({ type: "openCustom", draft: custom });
  }, [draft, dispatch]);
  const showBarcodeMiss = useCallback((miss: BarcodeMiss) => {
    if (!undoToast) return;
    missToast.current = undoToast.showUndoToast({
      message: t("Barcode not recognized"),
      detail: t("Would you like to add food?"),
      undoLabel: t("Add food"),
      variant: "notice",
      closable: true,
      sticky: true,
      onUndo: () => {
        haptic("selection");
        if (packageScanAvailable()) {
          PackageScan.preload();
          setPackageMiss(miss);
        } else createCustom(customDraftForMiss(miss));
      },
      onDismiss: () => { missToast.current = null; },
    });
  }, [undoToast, createCustom, t]);
  useEffect(() => () => missToast.current?.dismiss(), []);
  useEffect(() => { if (scannerOpen) missToast.current?.dismiss(); }, [scannerOpen]);
  const canDelete = (food: Food) => food.custom === true && (isPhone ? (tab === "my" || tab === "meals") : (tab === "my" || tab === "meals" || desktopTab === "mine" || desktopTab === "meals"));

  /* A variation's one-tap + and its portion sheet: the food is logged and the search stays where it is. */
  const logEntry = (food: Food, entry: DiaryEntry) => {
    setPinned({ key: pinKey, ids: shown.map((f) => f.id) });
    if (query.trim()) recordUsualPick(query, food.id, { meal: entry.meal });
    // Like opening it: a live online food stays on this device so the diary can always read it.
    if (!food.custom && !getCatalogFood(food.id)) rememberBarcodeFood(food);
    dispatch({ type: "logFromSearch", entry });
  };
  const quickAdd = (food: Food, portion: PortionToLog): string => {
    const id = `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    logEntry(food, {
      id,
      date: targetDate,
      foodId: food.id,
      ...portion,
      name: food.name,
      qualifier: food.qualifier,
      meal: destinationMeal,
      addedAt: whenTimestamp(targetDate, state.quickLog.open ? state.quickLog.time ?? "" : ""),
    });
    return id;
  };
  const toggleStar = (food: Food) => {
    if (!food.custom && !getCatalogFood(food.id)) rememberBarcodeFood(food);
    haptic("selection");
    toggleFavourite({ foodId: food.id, name: food.name, qualifier: food.qualifier });
  };
  const searchActions: SearchActions = {
    preloadScan: BarcodeScan.preload,
    scan: () => setScannerOpen(true),
    createFood: () => { saveQuery(); dispatch({ type: "openCustom" }); },
    createMeal: () => setMealSheetOpen(true),
  };
  const changeChip = (next: SearchChip) => {
    setProteinChip(next === "protein");
    dispatch({ type: "setSearchTab", tab: next === "protein" ? "all" : next });
  };
  // The pinned field can be typed in from anywhere in the list; a new search starts at its top.
  const searchedFor = useRef(trimmedQuery);
  useLayoutEffect(() => {
    if (!preview || searchedFor.current === trimmedQuery) return;
    searchedFor.current = trimmedQuery;
    resultsListRef.current?.closest<HTMLElement>(".mike-add-sheet-scroll")?.scrollTo?.(0, 0);
  }, [preview, trimmedQuery]);

  const selectFood = (food: Food, presetGrams?: number, presetAmount?: LoggedAmount) => {
    if (preview && previewOpen.current?.(food)) return;
    saveQuery();
    // Remember what this query was resolved to: typing it again ranks this food first.
    leftResults = {
      query,
      standings: learnedStandings,
      // Back from Food details, the whole list comes back as it was left.
      held: holdKey ? { key: holdKey, ids: shown.map((f) => f.id), count: shown.length } : null,
      submitted: search.submitted,
    };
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
    // The editor receives the SAME effective meal the search just named, so
    // a global Add food / Quick Log / resumed past-day destination cannot
    // silently change between the two surfaces. The meal stays editable there.
    const openDetails = () => dispatch({
      type: "openPortion",
      target: {
        foodId: food.id,
        meal: destinationMeal,
        ...(presetGrams ? { presetGrams } : {}),
        // The search's chosen serving opens food details at the same amount and unit (Figma: 5.5 oz → 5.5 oz).
        // On the phone the detail applies startingAmountFor itself, so the shared basis is dropped.
        ...(presetAmount ? { presetAmount } : !isPhone && basis && !food.custom && !food.customMeal && !presetGrams ? { presetAmount: basis } : {}),
      },
    });
    // On the phone, Food details pushes in over the results on the S-curve (MTG-98).
    if (desktop) openDetails();
    else runSheetRoute("push", openDetails);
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

  /* Phone (Orbit) lists. The first row on screen is the one the keyboard and VoiceOver land on. */
  const firstShownId = (oftenGroups.often[0] ?? customGroups.foods[0] ?? shown[0])?.id;
  const orbitGroup = (heading: string | null, foods: readonly Food[]) =>
    foods.length === 0 ? null : (
      <>
        {heading ? <h2 className="orb-group-heading">{heading}</h2> : null}
        <div className="orb-group-card">
          {foods.map((f) => {
            const usual = usualTop && shown[usualTop.index]?.id === f.id ? usualTop.standing : undefined;
            return (
              <OrbitResultRow
                key={f.id}
                food={f}
                start={startingAmount(f)}
                usual={usual ? usualExplanation(usual.query, usual.count, { fromSeveralQueries: usual.fromSeveralQueries }) : null}
                exclusions={matchingExclusions(f)}
                focusFirst={f.id === firstShownId}
                onDelete={canDelete(f) ? (row) => deleteCustom(f, row) : undefined}
                restored={restoredId === f.id}
                getCatalogFood={getCatalogFood}
              />
            );
          })}
        </div>
      </>
    );
  const orbitCreate = isPhone && tab !== "favorites" ? (
    <div className="orb-create-actions">
      <button type="button" className="orb-create-btn" data-testid="search-create-food" onClick={() => { saveQuery(); dispatch({ type: "openCustom" }); }}>
        {t("Create custom food")}
      </button>
      {tab === "all" ? null : (
        <button type="button" className="orb-create-btn" data-testid="custom-meals-create" onClick={() => setMealSheetOpen(true)}>
          {t("Create custom meal")}
        </button>
      )}
    </div>
  ) : null;

  const phoneHead = !draft && !desktop ? (
        <div className="orb-search-head">
          <button type="button" className="orb-close-btn" aria-label={t("Close")} onClick={requestClose}>
            <Icon name="close" size={24} />
          </button>
          <SearchMealMenu
            meal={destinationMeal}
            meals={diaryMeals.visible.map((m) => ({ id: m.id, name: displayMealName(diaryMeals.nameOf(m.id)) }))}
            nameOf={(id) => displayMealName(diaryMeals.nameOf(id))}
            onChange={(meal) => dispatch({ type: "setSearchMeal", meal })}
            title={t("Add to {meal}", { meal: displayMealName(diaryMeals.nameOf(destinationMeal)) })}
          />
          {targetDate === todayKey() ? (
            <span className="orb-head-spacer" aria-hidden="true" />
          ) : (
            <span className="orb-search-day">{dayName(targetDate)}</span>
          )}
          <p className="sr-only" data-testid="search-destination">
            {t("Log to {meal} · {date}", { meal: displayMealName(diaryMeals.nameOf(destinationMeal)), date: formatShort(targetDate) })}
          </p>
        </div>
      ) : null;
  const searchField = (
      <div className={isPhone ? "orb-search-row" : `search-row${query.length > 0 ? " is-typing" : ""}`}>
        <label className="sr-only" htmlFor="food-search">
          {t("Search foods")}
        </label>
        <div className={`search-field${query.length > 0 ? " has-clear" : ""}`}>
          <span className="search-icon" aria-hidden="true">
            <Icon name="search" size={16} />
          </span>
          <input
            id="food-search"
            ref={inputRef}
            className="search-input"
            type="search"
            placeholder={t("Search foods")}
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            autoComplete="off"
            enterKeyHint="search"
            onKeyDown={desktop ? desktopInputKeyDown : search.onKeyDown}
          />
          {query.length > 0 && (
            <button
              type="button"
              className="search-clear"
              aria-label={t("Clear search")}
              onClick={() => changeQuery("")}
            >
              <Icon name="close" size={16} />
            </button>
          )}
          {query.length === 0 && !desktop && !isPhone ? (
            <button type="button" className="search-clear ins-barcode-in-field" aria-label={t("Scan barcode")} onPointerDown={BarcodeScan.preload} onFocus={BarcodeScan.preload} onClick={() => setScannerOpen(true)}>
              <Icon name="barcode" size={20} />
            </button>
          ) : null}
        </div>
        {isPhone && !preview ? (
          <button type="button" className="orb-barcode-btn" aria-label={t("Scan barcode")} onPointerDown={BarcodeScan.preload} onFocus={BarcodeScan.preload} onClick={() => setScannerOpen(true)}>
            <Icon name="barcode" size={24} />
          </button>
        ) : null}
        {query.length === 0 && desktop ? (
          <button type="button" className="barcode-open search-secondary" aria-label={t("Scan barcode")} onPointerDown={BarcodeScan.preload} onFocus={BarcodeScan.preload} onClick={() => setScannerOpen(true)}>
            <Icon name="barcode" size={24} />
          </button>
        ) : null}
      </div>
  );

  const resultStatus = (
    <>
      {results.length > 0 && onlinePending && needsCatalog ? (
        <p className="food-search-more" role="status" aria-live="polite" data-testid="search-pending-more">
          {t("Searching more foods…")}
        </p>
      ) : null}

      {hidden > 0 && !search.submitted ? (
        <p className="food-search-more search-secondary">
          {t("Showing the first {shown} of {total} matches. Keep typing to narrow it down.", { shown: shown.length, total: results.length })}
        </p>
      ) : null}

      {needsCatalog && !catalogFoods ? (
        <div className="food-search-empty" role="status">
          <p>{catalogError ? t("The food catalogue couldn’t open.") : t("Loading foods…")}</p>
          {catalogError ? (
            <button type="button" className="mike-button mike-button-quiet" onClick={() => {
              setCatalogError(false);
              setCatalogRetry((attempt) => attempt + 1);
            }}>{t("Try again")}</button>
          ) : null}
        </div>
      ) : results.length === 0 && onlinePending ? (
        <div className="food-search-empty" role="status" aria-live="polite" data-testid="search-pending">
          <p className="card-body">{t("Searching…")}</p>
        </div>
      ) : results.length === 0 && onlineFailed ? (
        <section className="food-search-empty" role="status" data-testid="search-unreachable">
          <p className="strong">{t("Couldn’t reach the online food databases.")}</p>
          <p className="card-body">{t("Check your connection and try again, or enter the label from your package.")}</p>
          <button type="button" className="mike-button mike-button-quiet" onClick={() => setOnlineRetry((attempt) => attempt + 1)}>
            {t("Try again")}
          </button>
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              onClick={() => { saveQuery(); dispatch({ type: "openCustom" }); }}
            >
              {t("Create custom food")}
            </button>
          ) : null}
        </section>
      ) : results.length === 0 && tab === "favorites" ? (
        <section className="food-search-empty" data-testid="favorites-empty">
          {favouriteFoods.length === 0 ? (
            <>
              <p className="strong">{t("No favorites yet")}</p>
              <p className="card-body">{preview ? preview.noFavorites : t("Tap the star on any food and it shows up here.")}</p>
            </>
          ) : (
            <p className="strong">{t("No favorites match this search.")}</p>
          )}
        </section>
      ) : !isPhone && results.length === 0 && tab === "meals" ? (
        <section className="food-search-empty" data-testid="custom-meals-empty">
          <p className="strong">{mealFoods.length === 0 ? t("No custom meals yet") : t("No custom meals match this search.")}</p>
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              data-testid="custom-meals-create"
              onClick={() => setMealSheetOpen(true)}
            >
              {t("Create custom meal")}
            </button>
          ) : null}
        </section>
      ) : results.length === 0 ? (
        <section className="food-search-empty" data-testid="search-empty">
          {tab === "my" && custom.length === 0 && !(isPhone && hasQuery) ? (
            <>
              <p className="strong">{t("No custom foods yet")}</p>
              <p className="card-body">{t("Add a food from its nutrition label and it shows up here.")}</p>
            </>
          ) : preview && tab === "meals" && mealFoods.length === 0 && !hasQuery ? (
            <p className="strong">{t("No custom meals yet")}</p>
          ) : (
            <>
              <p className="strong">{t("No foods match this search.")}</p>
              <p className="card-body">
                {t("Try a different name or enter the label from your package.")}
              </p>
            </>
          )}
          {isPhone ? orbitCreate : !draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full search-secondary"
              onClick={() => { saveQuery(); dispatch({ type: "openCustom" }); }}
            >
              {t("Create custom food")}
            </button>
          ) : null}
        </section>
      ) : !isPhone ? (
        <>
          {!draft && tab !== "favorites" ? (
            <button
              type="button"
              className={desktop ? "btn btn-primary btn-full search-secondary" : "ins-create-food search-secondary"}
              {...(tab === "meals" ? { "data-testid": "custom-meals-create" } : { "data-testid": "search-create-food" })}
              onClick={() => (tab === "meals" ? setMealSheetOpen(true) : dispatch({ type: "openCustom" }))}
            >
              {desktop ? null : <Icon name="plus" size={20} />}
              <span>{tab === "meals" ? t("Create custom meal") : t("Create custom food")}</span>
            </button>
          ) : null}
        </>
      ) : null}
    </>
  );

  return (
    <>
      {preview ? (
        <preview.Top chip={chip} onChip={changeChip} hasQuery={hasQuery} head={phoneHead} field={searchField} actions={searchActions} />
      ) : phoneHead}
      {!draft && desktop ? <div className="screen-head">
        <h1 className="heading">{t("Add food")}</h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label={t("Close")}
          onClick={requestClose}
        >
          <Icon name="close" size={20} />
        </button>
      </div> : null}
      {draft || !desktop ? null : (
        <div className="search-dest-group">
          <p className="screen-sub" data-testid="search-destination">
            {/* Name the same effective meal and day the portion editor will
                receive — from the global Add food route, a meal button, Quick
                Log preview, or a resumed past-day draft. */}
            {t("Log to {meal} · {date}", { meal: displayMealName(diaryMeals.nameOf(destinationMeal)), date: formatShort(targetDate) })}
          </p>
        </div>
      )}

      {preview ? null : searchField}

      {isPhone && !preview ? (
        <OrbitSearchTabs
          tab={tab}
          onChange={(next) => dispatch({ type: "setSearchTab", tab: next })}
        />
      ) : null}

      <DeferredScreen>
      {scannerOpen ? (
        <BarcodeScan
          customFoods={state.customFoods}
          desktop={desktop}
          onClose={closeScanner}
          onNotFound={!desktop && undoToast ? (miss) => { setScannerOpen(false); showBarcodeMiss(miss); } : undefined}
          onSelect={(food) => {
            setScannerOpen(false);
            // A query left behind the scanner must not override the package serving.
            // On the phone the detail applies startingAmountFor itself, so no preset grams either.
            selectFood(food, isPhone ? undefined : food.custom ? undefined : food.servings[0]?.grams ?? 100);
          }}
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
      {packageMiss ? (
        <PackageScan
          barcode={missBarcode(packageMiss)}
          fromFirstMeal={!!draft}
          onClose={() => setPackageMiss(null)}
          onTypeIn={(custom) => {
            setPackageMiss(null);
            createCustom(custom);
          }}
          onSaved={(food) => {
            setPackageMiss(null);
            // Like a recognized barcode: the new food opens straight on its portion page.
            selectFood(customToFood(food));
          }}
        />
      ) : null}
      </DeferredScreen>

      {draft ? <button type="button" className="mike-row-action search-secondary" onClick={() => draft.onCreateCustom()}>{t("Create custom food")}</button> : null}

      {desktop ? (
        <div className="desktop-search-tabs" role="tablist" aria-label={t("Food search results")}>
          {([ ["results", msg("Results")], ["recent", msg("Recent")], ["saved", msg("Saved portions")], ["mine", msg("Custom foods")], ["meals", msg("Custom meals")] ] as const).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={desktopTab === value} className={desktopTab === value ? "is-active" : ""} onClick={() => setDesktopTab(value)}>{t(label)}</button>
          ))}
        </div>
      ) : null}

      {state.preferences.exclusions.length > 0 ? (
        <div className="search-allergen-bar search-secondary">
          <p className="search-allergen-disclosure" role="status">
            {hideExcluded
              ? t("Hiding foods with {list}.", { list: state.preferences.exclusions.map((id) => exclusionLabel(id)).join(", ") })
              : t("Full catalog · Foods matching your exclusions are marked.")}
          </p>
          <button
            type="button"
            className={`chip search-hide-excluded${hideExcluded ? " chip-selected" : ""}`}
            aria-pressed={hideExcluded}
            data-testid="search-hide-excluded"
            onClick={() => setHideExcluded((v) => !v)}
          >
            {hideExcluded ? t("Show all") : t("Hide {list}", { list: state.preferences.exclusions.map((id) => exclusionLabel(id)).join(", ") })}
          </button>
        </div>
      ) : null}
      {!isPhone && (!desktop || desktopTab === "results" || desktopTab === "mine" || desktopTab === "meals") ? <div className="search-results-head">
        <p className="search-section-label search-secondary" data-testid="search-basis-label">
          {basis ? t("Results for {amount}", { amount: formatLoggedAmount(basis) }) : desktopTab === "mine" ? t("Custom foods") : desktopTab === "meals" ? t("Custom meals") : t("Food results")}
        </p>
      </div> : null}
      {!isPhone && !desktop && shown.length > 0 ? <MacroColumnHead /> : null}
      {preview ? (
        <div ref={resultsListRef} className="food-search-results orb-results">
          <preview.List
            chip={chip}
            onChip={changeChip}
            hasQuery={hasQuery}
            foods={shown}
            frequent={frequent.current!}
            starred={favouriteIds}
            meal={destinationMeal}
            startingAmount={startingAmount}
            exclusions={matchingExclusions}
            usual={(food) => {
              const usual = usualTop && results[usualTop.index]?.id === food.id ? usualTop.standing : undefined;
              return usual ? usualExplanation(usual.query, usual.count, { fromSeveralQueries: usual.fromSeveralQueries }) : null;
            }}
            restoredId={restoredId}
            actions={searchActions}
            openFood={previewOpen}
            onQuickAdd={quickAdd}
            onLogEntry={logEntry}
            isLogged={(entryId) => state.diary.some((entry) => entry.id === entryId)}
            onToggleStar={toggleStar}
            onDelete={deleteCustom}
            more={search.more()}
            status={resultStatus}
          />
        </div>
      ) : isPhone ? (
        <div ref={resultsListRef} className="food-search-results orb-results">
          <div className="orb-list-anim" key={tab}>
            {tab === "all" ? (
              <>
                {orbitGroup(t("Often at {meal}", { meal: lowerInSentence(displayMealName(diaryMeals.nameOf(destinationMeal))) }), oftenGroups.often)}
                {orbitGroup(hasQuery || oftenGroups.often.length > 0 ? t("All results") : null, oftenGroups.rest)}
              </>
            ) : tab === "favorites" ? (
              orbitGroup(t("Your favorites"), shown)
            ) : (
              <>
                {orbitGroup(t("Foods you made"), customGroups.foods)}
                {orbitGroup(t("Meals you made"), customGroups.meals)}
              </>
            )}
            {search.more()}
            {shown.length > 0 ? orbitCreate : null}
          </div>
        </div>
      ) : (!desktop || desktopTab === "results" || desktopTab === "mine" || desktopTab === "meals" ? (
        <div ref={desktop ? undefined : resultsListRef} className={`food-search-results${desktop ? "" : " ins-results"}`}>
          {shown.map((f, index) => {
            const energy = f.per100g.energy;
            const knownEnergy = typeof energy === "number" && Number.isFinite(energy);
            const usual = index === usualTop?.index ? usualTop.standing : undefined;
            if (!desktop) {
              const rowGrams = basisGrams(basis, f);
              return (
                <InspicadoResultRow
                  key={f.id}
                  food={f}
                  grams={rowGrams}
                  basisText={f.custom ? t("per serving") : basis ? t("for {amount}", { amount: formatLoggedAmount(basis) }) : t("per 100 g")}
                  usual={usual ? usualExplanation(usual.query, usual.count, { fromSeveralQueries: usual.fromSeveralQueries }) : null}
                  exclusions={matchingExclusions(f)}
                  focusFirst={index === 0}
                  onKeyDown={desktopRowKeyDown}
                  getCatalogFood={getCatalogFood}
                  onDelete={canDelete(f) ? (row) => deleteCustom(f, row) : undefined}
                  restored={restoredId === f.id}
                />
              );
            }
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
                    {usual ? <span className="search-usual-badge">{t(USUAL_BADGE_LABEL)}</span> : null}
                  </span>
                  {matchingExclusions(f).length > 0 ? (
                    <span className="food-allergen-pill">{t("Contains {list}", { list: matchingExclusions(f).join(", ") })}</span>
                  ) : null}
                  {f.custom ? (
                    <>
                      <span className="mike-vrow-label">{f.customMeal ? t("Custom meal") : t("Custom food")}</span>
                      {f.customMeal ? null : <CustomFoodRowChip foodId={f.id} />}
                      <span className="food-sub">
                        <CompactMacros per100g={f.per100g} grams={f.servings[0]?.grams ?? 100} />
                      </span>
                    </>
                  ) : (
                    <span className="food-sub">
                      <CompactMacros per100g={f.per100g} grams={100} />
                      <span className="mike-sub-dot" aria-hidden="true">·</span>
                      <span>{t("per\u00A0100\u00A0g")}</span>
                      <span className="sr-only">, {sourceLineFor(f)}</span>
                    </span>
                  )}
                  {usual ? (
                    <span className="search-usual-why">{usualExplanation(usual.query, usual.count, { fromSeveralQueries: usual.fromSeveralQueries })}</span>
                  ) : null}
                </span>
                <span className="food-kcal">
                  <span className="food-kcal-main">
                    <span>{knownEnergy ? String(Math.round(f.custom ? (energy * (f.servings[0]?.grams ?? 100)) / 100 : energy)) : "—"}</span>
                    {knownEnergy ? (
                      f.custom ? (
                        <span className="food-kcal-unit"> kcal<span className="sr-only"> {t("per serving")}</span></span>
                      ) : (
                        <span className="food-kcal-unit"> kcal<span className="sr-only"> {t("per\u00A0100\u00A0g")}</span></span>
                      )
                    ) : null}
                  </span>
                  {f.custom ? null : <span className="food-kcal-source" data-testid="search-result-source">{searchSourceLabel(f)}</span>}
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
              {canDelete(f) ? <CustomDeleteButton food={f} onDelete={(row) => deleteCustom(f, row)} /> : null}
              </div>
            );
          })}
          {search.more()}
        </div>
      ) : null)}

      {desktop && desktopTab === "recent" ? <div className="food-search-results">{desktopRecents.map((entry) => {
        const food = getFood(entry.foodId);
        return food ? <button key={`${entry.foodId}-${entry.addedAt}`} type="button" className="food-row search-result" data-result-row={food.id} onKeyDown={desktopRowKeyDown} onClick={() => selectFood(food, entry.grams, loggedAmountOf(entry))}><span className="food-content"><span className="food-name">{food.name}</span><span className="food-sub">{t("Recent · {amount}", { amount: formatRowAmount(entry) })}</span></span><span className="food-kcal">{food.per100g.energy == null ? "—" : Math.round(food.per100g.energy * entry.grams / 100)} kcal</span></button> : null;
      })}</div> : null}
      {desktop && desktopTab === "saved" ? <div className="food-search-results">{[...state.savedPortions].sort((a,b) => b.savedAt-a.savedAt).map((portion) => {
        const food = getFood(portion.foodId);
        return food ? <button key={portion.id} type="button" className="food-row search-result" data-result-row={food.id} onKeyDown={desktopRowKeyDown} onClick={() => selectFood(food, portion.grams, loggedAmountOf(portion))}><span className="food-content"><span className="food-name">{portion.name || food.name}</span><span className="food-sub">{t("Saved portion · {amount}", { amount: formatRowAmount(portion) })}</span></span><span className="food-kcal">{food.per100g.energy == null ? "—" : Math.round(food.per100g.energy * portion.grams / 100)} kcal</span></button> : null;
      })}</div> : null}

      {preview ? null : resultStatus}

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

      {!isPhone && tab !== "meals" && !basis && (shown.length === 0 || shown.some((f) => !f.custom)) ? (
        <p className="food-search-note search-secondary">{t("Food amounts shown per 100 g.")}</p>
      ) : null}
    </>
  );
}

/** The database a result came from, as the Figma names it: "USDA Foundation", "USDA Legacy", "Open Food Facts". */
export function resultSourceName(food: Food): string {
  const { label } = databaseName(food);
  return label === "USDA SR" ? "USDA Legacy" : label;
}

/** One food result: icon, the whole name, star, then calories, protein, carbs and fat under the list's column names.
 *  Every number is for the row's basis (the search's chosen serving, or 100 g). */
function InspicadoResultRow({
  food,
  grams,
  basisText,
  usual,
  exclusions,
  focusFirst,
  onKeyDown,
  getCatalogFood: catalogFood,
  onDelete,
  restored = false,
}: {
  food: Food;
  grams: number;
  basisText: string;
  usual: string | null;
  exclusions: string[];
  focusFirst: boolean;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  getCatalogFood: (id: string) => Food | undefined;
  /** Custom foods and meals in their own tab: delete at once, with Undo. */
  onDelete?: (row: HTMLElement | null) => void;
  /** Just brought back by Undo: settles in. */
  restored?: boolean;
}) {
  const t = useT();
  const per = food.per100g.energy;
  const energy = typeof per === "number" && Number.isFinite(per) ? (per * grams) / 100 : null;
  const name = foodNameParts(food);
  return (
    <div className="search-result-wrap ins-result-wrap" data-restored={restored ? "true" : undefined} data-deletable={onDelete ? "true" : undefined}>
      <button
        type="button"
        className={`food-row search-result ins-result${usual ? " is-usual" : ""}`}
        data-result-row={food.id}
        onKeyDown={onKeyDown}
        {...(focusFirst ? { "data-mike-focus-result": "" } : {})}
      >
        <span className="ins-result-tile" aria-hidden="true">
          <FoodTile className="search-result-icon" id={food.id} name={food.name} size={44} radius={13} customMeal={food.customMeal} />
        </span>
        <span className="ins-result-main">
          <span className="food-name ins-result-name"><FoodNameText {...name} /></span>
          {/* "Your usual" is a chip on a quiet second line; the "Picked N times for …" reason is read by VoiceOver only. */}
          {usual || food.custom ? (
            <span className="ins-result-sub">
              {usual ? <span className="search-usual-badge" title={usual}>{t(USUAL_BADGE_LABEL)}</span> : null}
              {food.custom ? <span className="mike-vrow-label">{food.customMeal ? t("Custom meal") : t("Custom food")}</span> : null}
            </span>
          ) : null}
          {exclusions.length > 0 ? <span className="food-allergen-pill">{t("Contains {list}", { list: exclusions.join(", ") })}</span> : null}
          {food.custom && !food.customMeal ? <CustomFoodRowChip foodId={food.id} /> : null}
          <MacroColumns
            per100g={food.per100g}
            grams={grams}
            energy={(
              <span className="ins-result-kcal" data-testid="search-result-kcal">
                {energy == null ? "—" : Math.round(energy)}
                <span className="sr-only"> kcal {basisText}</span>
              </span>
            )}
          />
          {usual ? <span className="search-usual-why sr-only">{usual}</span> : null}
          {food.custom ? null : <span className="sr-only" data-testid="search-result-source">{searchSourceLabel(food)}</span>}
        </span>
      </button>
      <FavouriteStar
        foodId={food.id}
        name={food.name}
        qualifier={food.qualifier}
        onWillStar={() => {
          // An online food must stay on this device to resolve after reload.
          if (!food.custom && !catalogFood(food.id)) rememberBarcodeFood(food);
        }}
      />
      {onDelete ? <CustomDeleteButton food={food} onDelete={onDelete} /> : null}
    </div>
  );
}

/** Delete for a custom food or custom meal row: no confirm, the shared Undo toast follows. */
function CustomDeleteButton({ food, onDelete }: { food: Food; onDelete: (row: HTMLElement | null) => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="food-delete"
      data-testid="custom-food-delete"
      aria-label={food.customMeal ? t("Delete custom meal {name}", { name: food.name }) : t("Delete custom food {name}", { name: food.name })}
      onClick={(event) => {
        event.stopPropagation();
        onDelete(event.currentTarget.closest<HTMLElement>(".search-result-wrap"));
      }}
    >
      <Icon name="trash" size={20} />
    </button>
  );
}

/** "Breakfast ⌄": the meal this search logs to, changeable in place (Figma 288:5406). */
function SearchMealMenu({
  meal,
  meals,
  nameOf,
  onChange,
  title,
}: {
  meal: MealId;
  meals: ReadonlyArray<{ id: MealId; name: string }>;
  nameOf: (id: MealId) => string;
  onChange: (meal: MealId) => void;
  /** The visible button text; defaults to the meal name. The phone shows "Add to {meal}". */
  title?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // Mounted through its exit; grows from the centred "Breakfast ⌄" title and shrinks back into it.
  const presence = usePresence<HTMLDivElement>(open);
  return (
    <div className="ins-meal-menu" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="ins-meal-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("Meal: {meal}", { meal: nameOf(meal) })}
        data-testid="search-meal-trigger"
        onClick={() => setOpen((o) => !o)}
      >
        <span>{title ?? nameOf(meal)}</span>
        <Icon name="chevronDown" size={16} className="orb-chevron" />
      </button>
      {presence.mounted ? (
        <>
          <div className="search-filter-scrim mike-pop-scrim" data-state={presence.phase} aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            ref={presence.panelRef}
            className="search-filter-popover ins-meal-popover mike-pop"
            data-state={presence.phase}
            role="menu"
            aria-label={t("Meal")}
            aria-hidden={open ? undefined : true}
          >
            {meals.map((m) => (
              <button
                key={m.id}
                type="button"
                role="menuitemradio"
                aria-checked={m.id === meal}
                className="search-filter-item"
                onClick={() => {
                  haptic("selection");
                  onChange(m.id);
                  setOpen(false);
                }}
              >
                <span>{m.name}</span>
                {m.id === meal ? <Icon name="check" size={16} /> : null}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
