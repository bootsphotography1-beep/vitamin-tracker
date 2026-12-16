import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { loggedAmountFromQuantity } from "../lib/loggedAmount";
import { useDisclosureState } from "../lib/disclosureState";
import { trackEvent } from "../lib/analytics";
import { loadedCatalogFoods } from "../data/catalogAccess";
import type { AppleIntelligenceHistoryTurn } from "../lib/appleIntelligence";
import { FOOD_MAP } from "../data/foods";
import { NUTRIENT_MAP } from "../data/nutrients";
import { getDayContextTags } from "../lib/bodyMetrics";
import { getDayCutoffHour, todayKey } from "../lib/dates";
import { customToFood, useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { whenTimestamp, type LogWhen } from "../lib/logWhen";
import { askMike, mikeLogOnlyReply, type MikeChatContext } from "../lib/mikeChat";
import { mealIdeasEnabled, mikeAnswersEnabled } from "../lib/mikeFeatures";
import { rehydrateSuggestions, serializeSuggestions, suggestionPassesPreferences } from "../lib/mikeChatHistory";
import { isGeneralThread } from "../lib/mikeConversation";
import {
  contextMessages,
  currentChatEpoch,
  isChatEpochStale,
  isChatExpired,
  lastMessageAt,
  msUntilChatExpiry,
  nextChatEpoch,
} from "../lib/mikeChatSession";
import { gatePremiumFeature, recordSuccessfulFeatureUse } from "../lib/premiumGate";
import {
  appendMikeReply,
  appendUserLine,
  attachLogToLine,
  classifyNoteLine,
  precedingMikeTurn,
  clearDayNote,
  formatNoteDateStamp,
  getDayNote,
  lastNoteEntryAt,
  loadNotesStore,
  markLogUndone,
  MIKE_NOTES_CLEARED_EVENT,
  resolveNoteFoodLine,
  saveNotesStore,
  type MikeNotesStore,
  type NoteLogEntry,
  type NoteLoggedItem,
  type NoteUserEntry,
} from "../lib/mikeNotes";
import type { MikeRecipeSuggestion } from "../lib/mikeRecipeAssistant";
import { SpeechCaptureError, startSpeechCapture, type SpeechCaptureSession } from "../lib/nativeSpeech";
import { computeTotals, type MealSlot } from "../lib/nutrition";
import { familyColor, familyOf, familySoft, MEAL_FAMILY, type NutrientFamily } from "../lib/nutrientFamilies";
import type { NutritionProfile } from "../lib/nutrientReference";
import { mealMoment, mikeNow } from "../lib/mikeMealMoment";
import { getMealConfig, resolveLogMeal } from "../lib/diaryMeals";
import { recipeVerdict, toggleRecipeLike } from "../lib/recipeTaste";
import { cue } from "../lib/sfx";
import { resolveEnergyTarget } from "../lib/nutritionTargets";
import { computeRecommendations } from "../lib/recommendations";
import { genericDishFollowUp, inferMealSlotFromText, isLikelyFoodLogUtterance, splitTrailingQuestion } from "../lib/voiceFoodLog";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { useLogRecipe } from "./MealIdeasSection";
import { LIT_PERCENT, mealCoverage } from "./firstmeal/mealCoverage";
import { FoodGlyph, type FoodGlyphName } from "./firstmeal/foodGlyphs";
import { RING_NUTRIENT_ORDER, RING_SIZE, segmentPath } from "./micronutrientRingGeometry";
import { MikeMessageText } from "./MikeMessageText";
import { useReducedMotion } from "./motion/useReducedMotion";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { selectDiaryTargets } from "./diaryNutrientPreviewModel";
import { Icon } from "./ui/Icon";
import { WhenControl } from "./v7/WhenControl";
import "../styles/mike-chat.css";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";

/** The composer prompt: while Mike only logs food it asks for food. */
const placeholder = () => (mikeAnswersEnabled() ? "Message Mike" : "What did you eat?");

/** Builds today's context for Mike: what was eaten, the targets, what is low. */
export function useMikeChatContext(weeklyPlanDay?: MikeChatContext["weeklyPlanDay"]): (justLogged?: readonly DiaryEntry[]) => MikeChatContext {
  const { state } = useAppState();
  const { profile, targets: personalized, effectiveActivity } = useNutritionProfile();
  // Where the energy number comes from matters: a general 2,000 kcal
  // reference is not a personal goal, and track-only has no calorie target.
  const energyResolution = useMemo(
    () => resolveEnergyTarget(profile, effectiveActivity),
    [effectiveActivity, profile],
  );
  // The same targets Today shows: personalised when the profile allows it,
  // else the general 2,000 kcal reference. Mike must know the calories left
  // even before someone fills in their profile (owner, 2026-12-07).
  // Track-only is the exception: there is no target to show at all.
  const targets = useMemo(
    () => energyResolution.basis === "none" ? null : selectDiaryTargets(profile, personalized),
    [energyResolution.basis, personalized, profile],
  );
  const getFood = useFoodResolver(state.customFoods);
  return useCallback((justLogged: readonly DiaryEntry[] = []): MikeChatContext => {
    const today = todayKey();
    // `justLogged`: entries saved a moment ago whose re-render has not landed
    // yet ("I had two eggs, how much protein is that?" answers from them).
    const known = new Set(state.diary.map((entry) => entry.id));
    const todayEntries = [...state.diary, ...justLogged.filter((entry) => !known.has(entry.id))]
      .filter((entry) => entry.date === today);
    const recs = computeRecommendations(
      todayEntries,
      getFood,
      state.customFoods.filter((c) => !c.archived).map(customToFood),
      state.preferences.diet,
      state.preferences.exclusions,
    );
    return {
      foodNames: todayEntries.map((entry) => getFood(entry.foodId)?.name ?? entry.name),
      totals: computeTotals(todayEntries, getFood).totals,
      targets,
      energyBasis: energyResolution.basis,
      lowNutrients: recs.additions.map((addition) => addition.focusNutrient),
      dayContext: getDayContextTags(today),
      weeklyPlanDay,
    };
  }, [energyResolution.basis, getFood, state.customFoods, state.diary, state.preferences, targets, weeklyPlanDay]);
}

function newEntryId(index: number): string {
  return `note-e-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`;
}

/** "2 large egg", "1 slice (43 g)": a unit that already starts with its
 *  own count ("1 slice (43 g)") never gets the quantity twice ("1 1 slice"). */
export function portionText(quantity: number, unit: string): string {
  const clean = unit.trim();
  const own = /^1\s+(.*)$/.exec(clean);
  return `${quantity} ${own ? own[1] : clean}`.trim();
}

function sumKcal(values: readonly (number | null)[]): number | null {
  if (values.length === 0 || values.some((value) => value == null)) return null;
  return Math.round(values.reduce<number>((sum, value) => sum + (value ?? 0), 0));
}

/** One line per logged food: "Grapes · 100 g · 69 kcal". */
function LoggedReceipt({
  log,
  items,
  onEdit,
  onUndo,
  testId = "mc-receipt",
}: {
  log: NoteLogEntry;
  items: readonly NoteLoggedItem[];
  onEdit: (item: NoteLoggedItem) => void;
  onUndo: () => void;
  /** Only the newest receipt keeps the "mc-receipt" id. */
  testId?: string;
}) {
  const summary = items
    .map((item) => [item.name.split(",")[0], item.portion, item.kcal == null ? null : `${item.kcal} kcal`].filter(Boolean).join(" · "))
    .join(", ");
  return (
    <div className="mc-receipt" data-testid={testId}>
      <span className="mc-receipt-check" aria-hidden="true"><Icon name="check" size={16} /></span>
      <div className="mc-receipt-body">
        <p className="mc-receipt-title">Logged to {labelMeal(log.log.meal)}</p>
        <p className="mc-receipt-items">{summary}</p>
      </div>
      {items.length === 1 ? (
        <button type="button" className="mc-receipt-action" data-testid="mc-receipt-edit" onClick={() => onEdit(items[0])}>Edit</button>
      ) : null}
      <button type="button" className="mc-receipt-action" data-testid="mc-receipt-undo" onClick={onUndo}>Undo</button>
    </div>
  );
}

type NotesRecipe = {
  suggestion: MikeRecipeSuggestion;
  id: string;
  title: string;
  image?: string;
  ingredients: string[];
  steps: readonly string[];
  meal: MealSlot;
  time?: number;
  calories?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  fiber?: number;
  source?: { name: string; url: string };
  estimated: boolean;
  estimatedCoverage: boolean;
  coverage: ReturnType<typeof mealCoverage>;
  family: NutrientFamily;
};

function describeCard(suggestion: MikeRecipeSuggestion, profile: NutritionProfile): NotesRecipe {
  const curated = suggestion.kind === "curated" ? suggestion.evaluated : undefined;
  const online = suggestion.kind === "online" ? suggestion : undefined;
  const recipe = suggestion.kind === "curated" ? suggestion.evaluated.recipe : suggestion;
  const totals = curated
    ? computeTotals(curated.recipe.ingredients.map((ingredient) => ({ ...ingredient, meal: curated.recipe.meal })),
      (id) => FOOD_MAP[id]).totals
    : Object.fromEntries((online?.micronutrients ?? []).map(({ id, amount }) => [id, { sum: amount }]));
  const coverage = mealCoverage(totals, profile);
  const meal = curated?.recipe.meal ?? online?.mealSlots?.[0] ??
    (suggestion.kind === "ai" ? suggestion.mealSlot : undefined) ??
    (online && (online.estimatedCalories ?? 0) >= 600 ? "dinner" : mealMoment(mikeNow()).slot);
  const familyCounts = new Map<NutrientFamily, number>();
  coverage.percents.forEach((percent, index) => {
    if (percent == null || percent < LIT_PERCENT) return;
    const family = familyOf(RING_NUTRIENT_ORDER[index]);
    familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1);
  });
  const family = [...familyCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? MEAL_FAMILY[meal];
  return {
    suggestion,
    id: recipe.id,
    title: recipe.title,
    image: curated?.recipe.image || online?.image,
    ingredients: suggestion.kind === "curated"
      ? [...suggestion.evaluated.recipe.ingredients.map((ingredient) => ingredient.display), ...suggestion.evaluated.recipe.seasonings]
      : suggestion.ingredients,
    steps: recipe.steps,
    meal,
    time: recipe.prepMinutes,
    calories: curated?.kcal ?? online?.estimatedCalories,
    protein: curated?.protein ?? online?.proteinGrams,
    carbs: curated?.carbohydrates ?? online?.carbGrams,
    fat: curated?.totalFat ?? online?.fatGrams,
    fiber: curated?.fiber ?? online?.fiberGrams,
    source: online?.sourceUrl ? { name: online.sourceName, url: online.sourceUrl } : undefined,
    estimated: online?.nutritionBasis === "calculated",
    estimatedCoverage: online?.estimatedMicronutrients === true,
    coverage,
    family,
  };
}

const FOOD_DRAWINGS: [RegExp, FoodGlyphName][] = [
  [/strawberr/i, "strawberry"], [/almond/i, "almonds"], [/avocado/i, "avocado"], [/egg/i, "egg"],
  [/sweet potato/i, "sweetPotato"], [/broccoli/i, "broccoli"], [/banana/i, "banana"], [/orange/i, "orange"],
];

function RecipeArt({ recipe }: { recipe: NotesRecipe }) {
  const [failed, setFailed] = useState(false);
  const ingredients = `${recipe.title} ${recipe.ingredients.join(" ")}`;
  const drawings = FOOD_DRAWINGS.filter(([pattern]) => pattern.test(ingredients)).slice(0, 3);
  return recipe.image && !failed
    ? <img className="mc-recipe-photo" src={recipe.image} alt="" onError={() => setFailed(true)} />
    : <div className="mc-recipe-plate" aria-hidden="true">
      {drawings.length ? drawings.map(([, glyph]) => <FoodGlyph key={glyph} glyph={glyph} size={44} />)
        : <Icon name={recipe.meal} size={24} />}
    </div>;
}

function Coverage({ recipe }: { recipe: NotesRecipe }) {
  const { percents, lit } = recipe.coverage;
  return (
    <div className="mc-coverage">
      <svg viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} width="27" height="27" aria-hidden="true">
        {percents.map((value, index) => (
          <path key={index} d={segmentPath(index, percents.length)} fill="none" strokeWidth="9"
            stroke={value != null && value >= LIT_PERCENT ? familyColor(familyOf(RING_NUTRIENT_ORDER[index])) : "currentColor"}
            opacity={value != null && value >= LIT_PERCENT ? 1 : 0.2} />
        ))}
      </svg>
      {percents.some((value) => value != null) ? `Lights ${lit} of your 28` : "Nutrient coverage unavailable"}
    </div>
  );
}

function RecipeHeart({ recipe, liked, onLike }: { recipe: NotesRecipe; liked: boolean; onLike: (recipe: NotesRecipe) => void }) {
  return <button type="button" className="mc-icon-btn mc-heart" aria-label={`Like ${recipe.title}`} aria-pressed={liked}
    onClick={() => onLike(recipe)}>
    <Icon name="heart" size={20} />
  </button>;
}

function RecipeCarousel({ cards, isLiked, onLike, onOpen }: {
  cards: NotesRecipe[];
  isLiked: (id: string) => boolean;
  onLike: (recipe: NotesRecipe) => void;
  onOpen: (recipe: NotesRecipe) => void;
}) {
  const [index, setIndex] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  const snapTimer = useRef<number>();
  const reduced = useReducedMotion();
  useEffect(() => () => window.clearTimeout(snapTimer.current), []);
  return (
    <div className="mc-carousel">
      <div className="mc-cards" ref={rail} role="region" aria-label="Recipe suggestions"
        onScroll={({ currentTarget }) => {
          window.clearTimeout(snapTimer.current);
          snapTimer.current = window.setTimeout(() => {
            const first = currentTarget.firstElementChild as HTMLElement | null;
            const distance = Math.abs(currentTarget.scrollLeft);
            const next = Array.from(currentTarget.children).reduce((nearest, card, i, siblings) => {
              const offset = (element: Element) => Math.abs((element as HTMLElement).offsetLeft - (first?.offsetLeft ?? 0));
              return Math.abs(offset(card) - distance) < Math.abs(offset(siblings[nearest]) - distance) ? i : nearest;
            }, 0);
            if (next !== index) {
              setIndex(next);
              cue("tick");
            }
          }, 90);
        }}>
        {cards.map((recipe) => (
          <article key={recipe.id} className="mc-card" style={{ "--mc-recipe-wash": familySoft(recipe.family) } as CSSProperties}
            data-testid={`mc-recipe-${recipe.id}`}>
            <button type="button" className="mc-card-open" aria-label={`Open ${recipe.title}`} onClick={() => onOpen(recipe)}>
              <div className="mc-card-art"><RecipeArt recipe={recipe} /></div>
              <div className="mc-card-copy">
                <h3>{recipe.title}</h3>
                <div className="mc-card-chips">
                  {recipe.calories != null ? <span style={{ background: familySoft("coral") }}>{recipe.estimated ? "≈ " : ""}{recipe.calories} kcal</span> : null}
                  {recipe.protein != null ? <span style={{ background: familySoft("sky") }}>{recipe.protein} g protein</span> : null}
                  {recipe.time != null ? <span style={{ background: familySoft("sun") }}>{recipe.time} min</span> : null}
                </div>
                <Coverage recipe={recipe} />
              </div>
              <span className="mc-open-glyph" aria-hidden="true"><Icon name="external" size={16} /></span>
            </button>
            <RecipeHeart recipe={recipe} liked={isLiked(recipe.id)} onLike={onLike} />
          </article>
        ))}
      </div>
      {cards.length > 1 ? <div className="mc-card-dots">
        {cards.map((recipe, i) => <button key={recipe.id} type="button" aria-label={`Show ${recipe.title}`}
          aria-current={index === i ? "true" : undefined} onClick={() => {
            const track = rail.current;
            const card = track?.children[i] as HTMLElement | undefined;
            const first = track?.firstElementChild as HTMLElement | null;
            if (card && first) track?.scrollTo({ left: card.offsetLeft - first.offsetLeft, behavior: reduced ? "instant" : "smooth" });
          }} />)}
      </div> : null}
    </div>
  );
}

function RecipeDetail({ recipe, liked, onLike, onClose, onLog, logged, pending, error }: {
  recipe: NotesRecipe;
  liked: boolean;
  onLike: (recipe: NotesRecipe) => void;
  onClose: () => void;
  onLog: () => void;
  logged: boolean;
  pending: boolean;
  error: string | null;
}) {
  const [stepsOpen, setStepsOpen] = useDisclosureState<boolean>("recipe-detail-steps", false);
  const dialog = useRef<HTMLDialogElement>(null);

  // React removes this dialog in one commit; a copy plays the exit (motion/exitGhost.ts). Declared before the
  // effects below so it can see the dialog while it is still open.
  const exitRef = useExitGhost<HTMLDialogElement>("sheet");
  const dialogNodeRef = useMergedRefs<HTMLDialogElement>(dialog, exitRef);
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    const back = closeButton.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (node && typeof node.showModal === "function") node.showModal();
    else node?.setAttribute("open", "");
    // The focus moves here for assistive tech, but it is not a keyboard focus:
    // WebKit still reports it as :focus-visible, so the ring is held back until
    // the first key press (keyboard users get the ring as usual).
    const releaseRing = () => back?.removeAttribute("data-programmatic-focus");
    if (back) {
      back.setAttribute("data-programmatic-focus", "");
      back.focus();
    }
    window.addEventListener("keydown", releaseRing, { capture: true, once: true });
    return () => {
      window.removeEventListener("keydown", releaseRing, { capture: true });
      if (node && typeof node.close === "function") node.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  const callouts = RING_NUTRIENT_ORDER.flatMap((id, index) => {
    const percent = recipe.coverage.percents[index];
    return percent != null && percent >= LIT_PERCENT ? [{ id, percent, label: NUTRIENT_MAP[id].label }] : [];
  }).sort((a, b) => b.percent - a.percent).slice(0, 3);
  const stats = [
    { label: "Calories", value: recipe.calories, unit: "kcal", family: "coral" },
    { label: "Protein", value: recipe.protein, unit: "g", family: "sky" },
    { label: "Carbs", value: recipe.carbs, unit: "g", family: "sun" },
    { label: "Fiber", value: recipe.fiber, unit: "g", family: "leaf" },
  ] as const;
  const meal = recipe.meal === "snacks" ? "snack" : recipe.meal;
  return (
    <dialog ref={dialogNodeRef} className="mc-detail" aria-labelledby="mc-detail-title" data-testid="mc-recipe-detail"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="mc-detail-scroll">
        <header className="mc-detail-hero" style={{ "--mc-recipe-wash": familySoft(recipe.family) } as CSSProperties}>
          <RecipeArt recipe={recipe} />
          <button ref={closeButton} className="mc-icon-btn mc-back" type="button" aria-label="Back to Mike" onClick={onClose}>
            <Icon name="chevronLeft" size={24} />
          </button>
          <RecipeHeart recipe={recipe} liked={liked} onLike={onLike} />
          {callouts.map(({ id, label, percent }, index) => (
            <span className={`mc-callout mc-callout-${index}`} key={id}
              style={{ "--mc-stat-color": familyColor(familyOf(id)) } as CSSProperties}>
              {label} {Math.round(percent)}%
            </span>
          ))}
        </header>
        <div className="mc-detail-copy">
          <h2 id="mc-detail-title">{recipe.title}</h2>
          <p className="mc-detail-meta">{recipe.source?.name ?? "Mike’s recipes"}{recipe.time != null ? ` · ${recipe.time} min` : ""} · Per serving</p>
          <dl className="mc-stats">
            {stats.map((stat) => (
              <div key={stat.label} style={{ background: familySoft(stat.family), "--mc-stat-color": familyColor(stat.family) } as CSSProperties}>
                <dt>{stat.label}</dt>
                <dd>{stat.value == null ? "—" : `${stat.value} ${stat.unit}`}</dd>
              </div>
            ))}
          </dl>
          {recipe.fat != null ? <p className="mc-detail-meta">{recipe.fat} g fat per serving</p> : null}
          {recipe.estimated || recipe.estimatedCoverage ? (
            <p className="mc-detail-meta">{recipe.estimated ? "Nutrition estimated from ingredients" : "Nutrient coverage estimated from ingredients"}</p>
          ) : null}
          <div className="mc-detail-coverage"><Coverage recipe={recipe} /></div>
          <h3>Ingredients</h3>
          <ul>{recipe.ingredients.map((ingredient, index) => <li key={index}>{ingredient}</li>)}</ul>
          {recipe.source ? (
            <a className="mc-source" href={recipe.source.url} target="_blank" rel="noreferrer">
              Open recipe on {recipe.source.name} <Icon name="external" size={16} />
            </a>
          ) : recipe.steps.length > 0 ? (
            <details open={stepsOpen} onToggle={(event) => {
              if (event.currentTarget.open !== stepsOpen) setStepsOpen(event.currentTarget.open);
            }}><summary>How to make it</summary>
              <ol>{recipe.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
            </details>
          ) : null}
        </div>
      </div>
      {recipe.calories != null ? <footer className="mc-detail-footer">
        {error ? <p role="status">{error}</p> : null}
        <button type="button" className="mc-log-recipe" disabled={logged || pending} onClick={onLog}>
          {logged ? `Logged to ${meal}` : `Log to ${meal} · ${recipe.calories} kcal`}
        </button>
      </footer> : null}
    </dialog>
  );
}

export function MikeChatPage() {
  const { state, dispatch } = useAppState();
  // Null outside a PremiumProvider (standalone tests): the free fallback below
  // keeps the gate working without one.
  const premium = usePremiumOptional();
  const { profile } = useNutritionProfile();
  const getChatContext = useMikeChatContext();
  const logRecipe = useLogRecipe();
  const reduced = useReducedMotion();
  const storeRef = useRef<MikeNotesStore | null>(null);
  if (storeRef.current === null) storeRef.current = loadNotesStore();
  const store = storeRef.current;
  const [revisionTick, setRevision] = useState(0);
  // Read at render time by the idle helpers; refreshed on mount, on resume and
  // when the boundary timer fires so the thread split follows the clock.
  const [now, setNow] = useState(() => Date.now());
  const [draft, setDraft] = useState("");
  const [logWhen, setLogWhen] = useState<Partial<LogWhen>>({});
  const [voiceDraft, setVoiceDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [thought, setThought] = useState<string | null>(null);
  const [, setTasteRevision] = useState(0);
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const [recipeLogs, setRecipeLogs] = useState<Record<string, string[]>>({});
  const [pendingLog, setPendingLog] = useState<{ id: string; entries: string[] } | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const speechRef = useRef<SpeechCaptureSession | null>(null);
  const idleTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const today = todayKey(getDayCutoffHour());
  const quickLog = state.quickLog.open ? state.quickLog : null;
  const when: LogWhen = {
    meal: logWhen.meal ?? (quickLog?.mealExplicit ? quickLog.meal : inferMealSlotFromText(splitTrailingQuestion(draft).food, mikeNow())),
    date: logWhen.date ?? quickLog?.date ?? today,
    time: logWhen.time ?? quickLog?.time ?? "",
  };
  const showWhen = listening || (Boolean(draft.trim()) && (voiceDraft || isLikelyFoodLogUtterance(draft)));
  const day = getDayNote(store, today);
  const diaryIds = useMemo(() => new Set(state.diary.map((entry) => entry.id)), [state.diary]);
  const { diet, exclusions } = state.preferences;
  const active = contextMessages(day.entries, { now });
  const latestUser = [...active].reverse().find((entry) => entry.kind === "user");
  const latestOutput = active.slice(latestUser ? active.indexOf(latestUser) + 1 : 0);
  const latestReply = [...latestOutput].reverse().find((entry) => entry.kind === "mike");
  const receipt = latestOutput.find((entry): entry is NoteLogEntry =>
    entry.kind === "log" && !entry.log.undone && entry.log.items.some((item) => diaryIds.has(item.entryId)));
  const savedRecipes = mealIdeasEnabled() ? day.latestRecipes : undefined;
  const suggestions = useMemo(() => rehydrateSuggestions(savedRecipes?.cards, profile, diet, exclusions),
    [diet, exclusions, profile, savedRecipes]);
  const cards = useMemo(() => savedRecipes?.replyId === latestReply?.id
    ? suggestions.map((item) => describeCard(item, profile)) : [], [latestReply?.id, profile, savedRecipes, suggestions]);
  const detail = cards.find((card) => card.id === expandedCard);
  const detailLogged = detail ? recipeLogs[detail.id]?.some((id) => diaryIds.has(id)) ?? false : false;

  const commit = useCallback(() => {
    if (store !== storeRef.current) return;
    saveNotesStore(store);
    if (aliveRef.current) setRevision((value) => value + 1);
  }, [store]);

  /**
   * Ends the active thread only. Notes, diary entries and saved history are
   * never touched; a reply already in flight is invalidated by the epoch bump.
   */
  const resetChatThread = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    setBusy(false);
    setExpandedCard(null);
    setThought(null);
    if (idleTimer.current != null) {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
    nextChatEpoch();
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    const refresh = () => {
      const current = Date.now();
      setNow(current);
      // A page reopened after the window ended must not bring the old thread
      // back, even before its boundary timer gets a chance to fire.
      const notes = storeRef.current;
      if (notes && isChatExpired(lastNoteEntryAt(notes, todayKey(getDayCutoffHour())), current)) {
        resetChatThread();
      }
    };
    const onVisibility = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refresh);
    refresh(); // mount: a thread already idle when opened ends right here
    return () => {
      aliveRef.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refresh);
      abortRef.current?.abort();
      abortRef.current = null;
      if (idleTimer.current != null) window.clearTimeout(idleTimer.current);
      idleTimer.current = null;
      void speechRef.current?.cancel();
      speechRef.current = null;
    };
  }, [resetChatThread]);

  // Account deletion / sign-out wipes the notes store: drop the in-memory copy.
  useEffect(() => {
    const onCleared = () => {
      resetChatThread();
      void speechRef.current?.cancel();
      speechRef.current = null;
      storeRef.current = { version: 1, migratedChatHistory: true, days: {} };
      setDraft("");
      setLogWhen({});
      setVoiceDraft(false);
      setListening(false);
      setSpeechError(null);
      setRevision((value) => value + 1);
    };
    window.addEventListener(MIKE_NOTES_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(MIKE_NOTES_CLEARED_EVENT, onCleared);
  }, [resetChatThread]);

  // Re-arm on every new message (revision changes the day's last timestamp)
  // and on every clock refresh. At the inclusive boundary the thread ends.
  // Today's thread, whichever day is on screen: a reply pending while a past
  // day is open must still be invalidated at the boundary.
  const lastChatAt = lastMessageAt(getDayNote(store, today).entries);
  useEffect(() => {
    if (lastChatAt == null) return;
    // Read the clock now, not the render-time `now` state: a re-arm after a
    // slow reply or a commit must not stretch the window past 30:00.000.
    if (isChatExpired(lastChatAt, Date.now())) return;
    const remaining = msUntilChatExpiry(lastChatAt, Date.now());
    if (remaining == null) return;
    const fire = () => {
      idleTimer.current = null;
      const current = Date.now();
      if (!isChatExpired(lastChatAt, current)) {
        // Fired early (clock adjustment): wait out the rest of the window.
        idleTimer.current = window.setTimeout(fire, msUntilChatExpiry(lastChatAt, current) ?? 0);
        return;
      }
      resetChatThread();
      setNow(current);
    };
    idleTimer.current = window.setTimeout(fire, remaining);
    return () => {
      if (idleTimer.current != null) {
        window.clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };
  }, [lastChatAt, resetChatThread, revisionTick]);

  // A notes page: as lines and replies are added, keep the writing line in view.
  useEffect(() => {
    const line = inputRef.current;
    if (line && typeof line.scrollIntoView === "function") line.scrollIntoView({ block: "nearest" });
  }, [revisionTick, busy]);

  const addMikeReply = useCallback((date: string, text: string, replyToId: string, cards: MikeRecipeSuggestion[] = [], isClarification = false) => {
    appendMikeReply(store, date, text, { replyToId, isClarification, suggestions: serializeSuggestions(cards) });
    commit();
  }, [commit, store]);

  const submitLine = useCallback(async (raw: string, destination?: LogWhen) => {
    const text = raw.trim();
    if (!text || busyRef.current) return;
    const date = todayKey(getDayCutoffHour());
    const sentAt = Date.now();
    setNow(sentAt);
    // Last check before writing: at the inclusive boundary the previous
    // conversation is over, so end it before this line joins the store.
    const expired = isChatExpired(lastNoteEntryAt(store, date), sentAt);
    if (expired) resetChatThread();
    const epoch = currentChatEpoch();
    busyRef.current = true;
    setBusy(true);
    setExpandedCard(null);
    setLogError(null);
    haptic("light");
    const line = appendUserLine(store, date, text);
    setDraft("");
    setLogWhen({});
    setVoiceDraft(false);
    commit();
    const controller = new AbortController();
    abortRef.current = controller;
    // Everything after an await belongs to the thread this send started in: an
    // idle reset aborts the controller AND bumps the epoch, so a late reply can
    // never write into the new thread.
    const live = () => !controller.signal.aborted && !isChatEpochStale(epoch);
    const current = stateRef.current;
    let justLogged: DiaryEntry[] = [];
    const answer = async (questionText: string) => {
      // Logging only (owner, 2026-12-09): no AI answer, so no Premium gate and
      // no usage count, just Mike's local logging-only reply.
      if (!mikeAnswersEnabled()) {
        if (live()) addMikeReply(date, mikeLogOnlyReply(questionText), line.id, [], true);
        return;
      }
      // Only the AI answer path is gated; logging food by text stays free.
      const gate = premium
        ? await premium.checkFeatureAccess("ask_mike")
        : await gatePremiumFeature("ask_mike", { isPremium: false });
      if (!live()) return;
      if (!gate.allowed) {
        if (gate.webMessage && live()) {
          addMikeReply(date, gate.webMessage, line.id, [], true);
        }
        return;
      }
      setThought("Thinking…");
      const context = getChatContext(justLogged);
      // Only the open thread may become context. After a reset both the
      // history and the recipe cards handed to askMike are empty.
      const thread = contextMessages(getDayNote(store, date).entries, { now: Date.now() });
      const history: AppleIntelligenceHistoryTurn[] = thread
        .filter((entry) => entry.id !== line.id && (entry.kind === "user" || entry.kind === "mike"))
        .slice(-16)
        .map((entry) => ({
          role: entry.kind === "user" ? "user" as const : "mike" as const,
          text: (entry as NoteUserEntry).text,
        }));
      const previousSuggestions = thread.some((entry) => entry.id === savedRecipes?.replyId) ? suggestions : [];
      const reply = await askMike({
        prompt: questionText,
        diet: current.preferences.diet,
        exclusions: current.preferences.exclusions,
        profile,
        focusNutrients: context.lowNutrients,
        history,
        previousRecipeIds: previousSuggestions.map((suggestion) =>
          suggestion.kind === "curated" ? suggestion.evaluated.recipe.id : suggestion.id),
        previousSuggestions,
        signal: controller.signal,
        conversation: true,
        webFirst: true,
        context,
        onThought: (next) => { if (aliveRef.current && live()) setThought(next); },
      });
      // An idle reset while the answer was in flight ends that thread: nothing
      // from it may be appended to the new one.
      if (!live()) return;
      // Count only after askMike succeeded (no exception, not aborted).
      if (premium) premium.recordFeatureUse("ask_mike");
      else recordSuccessfulFeatureUse("ask_mike");
      const cards = mealIdeasEnabled() ? reply.suggestions.filter((suggestion) =>
        suggestionPassesPreferences(suggestion, current.preferences.diet, current.preferences.exclusions)) : [];
      addMikeReply(date, reply.reply, line.id, cards);
    };
    try {
      const kind = classifyNoteLine(text, {
        customFoods: current.customFoods,
        conversation: true,
        // A short reply to Mike's coaching question ("Mornings.") is chat.
        // Only the open thread can be answered: an old question from before an
        // idle reset must not turn the first line of the new thread into a reply.
        generalThread: isGeneralThread(contextMessages(getDayNote(store, date).entries, { now: Date.now() })
          .filter((entry) => entry.id !== line.id && (entry.kind === "user" || entry.kind === "mike"))
          .map((entry) => ({ role: entry.kind === "user" ? "user" as const : "mike" as const, text: (entry as NoteUserEntry).text }))),
        previousMike: precedingMikeTurn(
          { ...getDayNote(store, date), entries: contextMessages(getDayNote(store, date).entries, { now: Date.now() }) },
          line.id,
        ),
      });
      // The route only: never the typed text.
      trackEvent("mike_message_sent", {
        route: kind.kind,
        characters_bucket: text.length < 20 ? "short" : text.length < 120 ? "medium" : "long",
      });
      if (kind.kind === "food") {
        setThought("Looking that up…");
        const catalog = loadedCatalogFoods();
        const resolved = await resolveNoteFoodLine(kind.foodText ?? text, {
          customFoods: current.customFoods,
          ...(catalog ? { catalogFoods: catalog } : {}),
          signal: controller.signal,
        });
        if (!live()) return;
        if (resolved.kind === "logged") {
          const logDate = destination?.date ?? date;
          const meal = destination?.meal ?? resolved.mealSlot;
          const loggedAt = destination ? whenTimestamp(logDate, destination.time, sentAt) : Date.now();
          const entries: DiaryEntry[] = resolved.items.map((item, index) => ({
            id: newEntryId(index),
            date: logDate,
            foodId: item.food!.id,
            grams: item.grams,
            // The amount as said ("5.5 oz", "2 large eggs"), grams only as the nutrition basis.
            ...(loggedAmountFromQuantity(item.quantity, item.unit) ?? {}),
            name: item.food!.name,
            qualifier: item.food!.qualifier,
            meal,
            addedAt: loggedAt + index,
          }));
          dispatch({ type: "saveEntries", entries });
          justLogged = entries;
          haptic("success");
          const items: NoteLoggedItem[] = resolved.items.map((item, index) => ({
            entryId: entries[index].id,
            foodId: item.food!.id,
            name: item.food!.name,
            portion: portionText(item.quantity, item.unit),
            kcal: item.calories == null ? null : Math.round(item.calories),
          }));
          attachLogToLine(store, date, line.id, {
            meal,
            totalKcal: sumKcal(items.map((item) => item.kcal)),
            entryIds: entries.map((entry) => entry.id),
            items,
          });
          commit();
          // "a sandwich and a coffee": the coffee is logged; the sandwich is asked about, never dropped silently.
          const missing = resolved.unmatched?.[0];
          if (missing && live()) {
            addMikeReply(date, genericDishFollowUp(missing.query) ?? `I couldn’t find “${missing.spoken}”, so I left it out. What was it?`, line.id, [], true);
          }
          // A question riding on a logged line only gets an answer while Mike answers.
          if (kind.question && live() && mikeAnswersEnabled()) await answer(kind.question);
        } else if (resolved.kind === "not_food") {
          // Nothing it matched shares a word with the line: it was chat.
          await answer(text);
        } else if (live()) {
          addMikeReply(date, resolved.followUp, line.id, [], true);
        }
      } else if (kind.kind === "question") {
        await answer(text);
      } else if (live()) {
        addMikeReply(date, kind.followUp, line.id, [], true);
      }
    } catch (error) {
      if (!live() || (error instanceof DOMException && error.name === "AbortError")) return;
      addMikeReply(date, "I couldn't finish that reply. Try again.", line.id);
    } finally {
      // Only this send may clear the composer state. After a reset abortRef is
      // null (or belongs to a newer send), so busy/thought of the new thread
      // are left alone.
      if (abortRef.current === controller) {
        abortRef.current = null;
        busyRef.current = false;
        if (aliveRef.current) {
          setBusy(false);
          setThought(null);
        }
      }
    }
  }, [addMikeReply, cards, commit, dispatch, getChatContext, latestReply, premium, profile, reduced, resetChatThread, savedRecipes, store, suggestions]);

  // A question handed over from elsewhere (Help's "Ask Mike", Quick Log).
  const pendingPrompt = state.mikeChatPrompt;
  useEffect(() => {
    if (!state.mikeChatOpen) return;
    dispatch({ type: "closeMikeChat" });
    if (!pendingPrompt) {
      inputRef.current?.focus();
      return;
    }
    dispatch({ type: "consumeMikeChatPrompt" });
    void submitLine(pendingPrompt);
  }, [dispatch, pendingPrompt, state.mikeChatOpen, submitLine]);

  const clearNote = useCallback(() => {
    haptic("selection");
    resetChatThread();
    if (clearDayNote(store, today)) commit();
    setDraft("");
    setLogWhen({});
    setVoiceDraft(false);
    inputRef.current?.focus();
  }, [commit, resetChatThread, store, today]);

  const undoLog = useCallback((log: NoteLogEntry) => {
    haptic("light");
    if (log.log.entryIds.length > 0) {
      dispatch({ type: "toast", toast: { kind: "info", message: "", undoIds: [...log.log.entryIds] } });
      dispatch({ type: "undoToast" });
    }
    markLogUndone(store, today, log.id);
    commit();
  }, [commit, dispatch, store, today]);

  const editPortion = useCallback((log: NoteLogEntry, item: NoteLoggedItem) => {
    dispatch({ type: "openPortion", target: { entryId: item.entryId, foodId: item.foodId, meal: log.log.meal } });
  }, [dispatch]);

  const isLiked = (id: string) => recipeVerdict(id) === "like";
  const likeCard = (recipe: NotesRecipe) => {
    haptic("light");
    toggleRecipeLike(recipe);
    setTasteRevision((value) => value + 1);
  };

  const logCard = (recipe: NotesRecipe) => {
    if (pendingLog || detailLogged || recipe.calories == null ||
        !suggestionPassesPreferences(recipe.suggestion, diet, exclusions)) return;
    setLogError(null);
    if (recipe.suggestion.kind === "curated") {
      const entries = logRecipe(recipe.suggestion.evaluated, today);
      if (entries.length) setPendingLog({ id: recipe.id, entries });
      return;
    }
    // The Diary’s quick-macro entry stores a whole serving with its source
    // nutrition and saves the food and diary entry in one write.
    const addedAt = Date.now();
    const foodId = `quick-${newEntryId(0)}`;
    const food: CustomFood = {
      id: foodId, name: recipe.title, servingGrams: 100, servingLabel: "1 serving", quickMacro: true, createdAt: addedAt,
      perServing: { energy: recipe.calories, protein: recipe.protein, carbohydrates: recipe.carbs, totalFat: recipe.fat, fiber: recipe.fiber },
    };
    const entry: DiaryEntry = {
      id: newEntryId(1), date: today, meal: resolveLogMeal(getMealConfig(), recipe.meal), foodId, name: recipe.title, addedAt, grams: food.servingGrams, amount: 1, unit: "serving",
    };
    setPendingLog({ id: recipe.id, entries: [entry.id] });
    dispatch({ type: "saveQuickMacroEntry", food, entry });
  };

  useEffect(() => {
    if (!pendingLog) return;
    if (pendingLog.entries.every((id) => diaryIds.has(id))) {
      haptic("success");
      setRecipeLogs((logged) => ({ ...logged, [pendingLog.id]: pendingLog.entries }));
      setPendingLog(null);
    } else if (state.storageError) {
      setLogError("I couldn’t save that serving. Try again.");
      setPendingLog(null);
    }
  }, [diaryIds, pendingLog, state.storageError]);

  const startDictation = useCallback(async () => {
    if (listening) return;
    setSpeechError(null);
    haptic("light");
    setListening(true);
    try {
      const session = await startSpeechCapture({
        onPartial: (transcript) => {
          if (!aliveRef.current) return;
          setVoiceDraft(true);
          setDraft(transcript);
        },
        onError: (message) => {
          if (!aliveRef.current) return;
          setSpeechError(message);
          setListening(false);
        },
      });
      if (!aliveRef.current) {
        await session.cancel();
        return;
      }
      speechRef.current = session;
    } catch (error) {
      if (!aliveRef.current) return;
      setListening(false);
      setSpeechError(error instanceof SpeechCaptureError || error instanceof Error
        ? error.message
        : "Voice isn’t available right now. Type instead.");
    }
  }, [listening]);

  const stopDictation = useCallback(async () => {
    haptic("light");
    const active = speechRef.current;
    speechRef.current = null;
    setListening(false);
    if (active) {
      try {
        const finalText = await active.stop();
        if (aliveRef.current && finalText.trim()) {
          setVoiceDraft(true);
          setDraft(finalText.trim());
        }
      } catch {
        // keep the partial transcript
      }
    }
    inputRef.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (draft.trim() && !listening) void submitLine(draft, showWhen ? when : undefined);
    }
  };

  // Tapping blank page puts the caret on the writing line, like Notes.
  const focusLine = (event: MouseEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) inputRef.current?.focus();
  };
  const latestReceiptId = receipt?.id;

  return (
    <div className="mc-page mc-notes-page" data-testid="mike-chat-page" onClick={focusLine}>
      <header className="mc-note-header">
        <p className="mc-date">{formatNoteDateStamp(today)}</p>
        <div className="mc-note-tools">
          <button type="button" className={`mc-icon-btn mc-mic${listening ? " is-listening" : ""}`}
            aria-label={listening ? "Stop dictation" : "Dictate"} aria-pressed={listening}
            data-testid="mc-mic" onClick={() => { void (listening ? stopDictation() : startDictation()); }}>
            <Icon name="mic" size={20} />
          </button>
          {active.length > 0 || draft ? (
            <button type="button" className="mc-icon-btn" aria-label="Clear note" data-testid="mc-new-chat" onClick={clearNote}>
              <Icon name="edit" size={20} />
            </button>
          ) : null}
        </div>
      </header>

      <div className="mc-notes" data-testid="mc-thread" aria-live="polite" onClick={focusLine}>
        {active.length === 0 && !busy ? (
          <p className="mc-empty" data-testid="mc-empty">{mikeAnswersEnabled() && mealIdeasEnabled() ? "Tell me what you ate, or ask me what to cook." : "Tell me what you ate and I’ll add it to your diary."}</p>
        ) : null}
        {/* The open thread: after 30 idle minutes the page starts fresh (the day's notes stay saved). */}
        {active.map((entry) => {
          if (entry.kind === "user") {
            return <p key={entry.id} className="mc-line mc-line-user" data-testid={entry.id === latestUser?.id ? "mc-user-message" : undefined}>{entry.text}</p>;
          }
          if (entry.kind === "log") {
            const items = entry.log.items.filter((item) => diaryIds.has(item.entryId));
            if (entry.log.undone || items.length === 0) return null;
            return (
              <LoggedReceipt key={entry.id} log={entry} items={items}
                testId={entry.id === latestReceiptId ? "mc-receipt" : "mc-receipt-earlier"}
                onEdit={(item) => editPortion(entry, item)} onUndo={() => undoLog(entry)} />
            );
          }
          const isLatest = entry.id === latestReply?.id;
          return (
            <div key={entry.id} className="mc-line mc-line-mike mc-mike" data-testid={isLatest ? "mc-mike-message" : undefined}>
              <MikeMessageText text={entry.text} className="mc-mike-text" />
              {isLatest && cards.length ? <RecipeCarousel cards={cards} isLiked={isLiked} onLike={likeCard} onOpen={(recipe) => {
                haptic("light");
                setLogError(null);
                setExpandedCard(recipe.id);
              }} /> : null}
            </div>
          );
        })}
        {busy ? (
          <div className="mc-line mc-thinking" role="status" data-testid="mc-thinking">
            <span className="mc-thinking-dots" aria-hidden="true"><span /><span /><span /></span>
            <span>{thought ?? "Thinking…"}</span>
          </div>
        ) : null}
        {showWhen ? <WhenControl testId="mc-when" value={when} onChange={(next) => setLogWhen((current) => ({ ...current, ...next }))} /> : null}
        <div className="mc-grow mc-line-input" data-value={`${draft || placeholder()} `}>
          <textarea
            ref={inputRef}
            className="mc-input"
            rows={1}
            value={draft}
            placeholder={placeholder()}
            aria-label="Write to Mike"
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="on"
            data-testid="mc-input"
            onChange={(event) => {
              setDraft(event.target.value);
              if (!event.target.value.trim()) {
                setLogWhen({});
                setVoiceDraft(false);
              }
              if (speechError) setSpeechError(null);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        {speechError ? <p className="mc-hint" role="status">{speechError}</p> : null}
      </div>
      {detail ? <RecipeDetail key={detail.id} recipe={detail} liked={isLiked(detail.id)} onLike={likeCard} onClose={() => {
        haptic("light");
        setExpandedCard(null);
      }} onLog={() => logCard(detail)} logged={detailLogged}
        pending={pendingLog?.id === detail.id} error={logError} /> : null}
    </div>
  );
}
