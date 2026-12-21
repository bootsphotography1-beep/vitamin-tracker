import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useDisclosureState } from "../lib/disclosureState";
import { createPortal } from "react-dom";
import { FOOD_MAP } from "../data/foods";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { NUTRIENT_MAP, type NutrientId, type Unit } from "../data/nutrients";
import type { AppleIntelligenceHistoryTurn } from "../lib/appleIntelligence";
import { matchesRecipePreferences, type EvaluatedMealRecipe } from "../lib/mealRecipes";
import type { MealId } from "../lib/diaryMeals";
import {
  FOOD_MODE_OPTIONS,
  didFoodModeSwitch,
  foodModePromptHint,
} from "../lib/foodModes";
import { type MikeRecipeSuggestion } from "../lib/mikeRecipeAssistant";
import { askMike, FOOD_SCALE_PROMPT, isMikeRecipeRequest, type MikeChatContext } from "../lib/mikeChat";
import {
  currentChatEpoch,
  isChatEpochStale,
  isChatExpired,
  msUntilChatExpiry,
  nextChatEpoch,
} from "../lib/mikeChatSession";
import {
  MAX_CHAT_MESSAGES,
  MAX_CHAT_SESSIONS,
  MIKE_CHAT_CLEARED_EVENT,
  autoTitleFromPrompt,
  createSession,
  formatChatTimestamp,
  loadActiveSessionId,
  loadSessions,
  mikeChatGeneration,
  rehydrateSessionMessages,
  saveActiveSessionId,
  saveSessions,
  serializeSuggestions,
  suggestionPassesPreferences,
  type MikeChatMessage,
  type MikeChatSession,
  type PersistedChatMessage,
  type PersistedVoiceLog,
} from "../lib/mikeChatHistory";
import type { NutritionProfile } from "../lib/nutrientReference";
import { loadedCatalogFoods } from "../data/catalogAccess";
import {
  isLikelyFoodLogUtterance,
  parseAndResolveVoiceLog,
} from "../lib/voiceFoodLog";
import {
  SpeechCaptureError,
  startSpeechCapture,
  type SpeechCaptureSession,
} from "../lib/nativeSpeech";
import { VoiceFoodLogCard } from "./VoiceFoodLogCard";

import type { DiaryEntry } from "../lib/storage";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { trackEvent } from "../lib/analytics";
import { firstFoodPhoto } from "../lib/foodPhotos";
import { haptic } from "../lib/haptics";
import { readTaste, recipeVerdict, recordRecipeFeedback, type TasteVerdict } from "../lib/recipeTaste";
import { mikeRecipesEnabled } from "../lib/mikeFeatures";
import { resolveReference } from "./reference/referenceState";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { MikeSelect } from "./ui/MikeSelect";
import { Toast } from "./Toast";
import { MikeMascot } from "./motion/MikeMascot";
import { MikeBrainThinking, MikeBrainIcon } from "./motion/MikeBrainThinking";
import { useReducedMotion } from "./motion/useReducedMotion";
import { recordChatSent } from "../lib/gettingStartedModel";
import { formatNumber, msg, t, useT } from "../i18n";
import { useExitGhost } from "./motion/exitGhost";

interface PlanChatActions {
  day: NonNullable<MikeChatContext["weeklyPlanDay"]>;
  onAdd: (item: EvaluatedMealRecipe, cravingNote?: string) => void;
  onDone: () => void;
}

const SHORT_NUTRIENT_NAME: Partial<Record<NutrientId, string>> = {
  vitaminA: msg("Vit A"),
  vitaminC: msg("Vit C"),
  vitaminD: msg("Vit D"),
  vitaminE: msg("Vit E"),
  vitaminK: msg("Vit K"),
  vitaminB6: msg("Vit B6"),
  vitaminB12: msg("Vit B12"),
  folateDfe: msg("Folate"),
  riboflavin: msg("Vit B2"),
};

function shortNutrientLabel(id: NutrientId): string {
  const label = SHORT_NUTRIENT_NAME[id] ?? NUTRIENT_MAP[id].label;
  return t(label);
}

const LOOKING_FOR_OPTIONS = [...FOOD_MODE_OPTIONS];

const VOICE_FIRST_STARTER_PROMPTS = [
  { label: msg("Log my breakfast"), text: "Log my breakfast", icon: "sunrise" },
  { label: msg("I had chicken, rice and broccoli"), text: "I had chicken, rice and broccoli", icon: "leaf" },
  { label: msg("What am I low on today?"), text: "What am I low on today?", icon: "heart" },
  { label: msg("How do I use a food scale?"), text: FOOD_SCALE_PROMPT, icon: "scale" },
] as const;

function starterPrompts() {
  return VOICE_FIRST_STARTER_PROMPTS;
}

const CHAT_ANCHOR_GAP = 12;
/** Pop (~180 ms of it), then the card collapses over 320 ms: see bone-mono/mike.css. */
const REACTION_COLLAPSE_MS = 500;

/** Neutral fallback for a food with no photo. Never a coloured dot. */
function FoodGlyph({ className }: { className: string }) {
  return (
    <span className={`${className} mike-food-glyph`} aria-hidden="true">
      <Icon name="target" size={20} />
    </span>
  );
}

function RecipeThumbnail({ src }: { src: string | null }) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [src]);
  if (!src || imageFailed) return <FoodGlyph className="mike-suggestion-thumb" />;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className="mike-suggestion-thumb"
      onError={() => setImageFailed(true)}
    />
  );
}

/** Reduce an ingredient line ("200 g firm tofu") to a searchable food name
 *  for the Diary search box — no measuring units or quantities. */
function primaryIngredientOf(ingredients: readonly string[]): string {
  const raw = ingredients.find((line) => line.trim())?.trim() ?? "";
  const cleaned = raw
    .replace(/^[^a-z0-9]+/i, "")
    .replace(/^\d+(?:[./]\d+)?\s*(?:g|kg|ml|l|oz|lb|cups?|tbsp|tsp|cloves?|cans?|slices?|pieces?)?\s*/i, "")
    .replace(/^(?:of|about|a|an|the)\s+/i, "")
    .trim();
  return cleaned || raw;
}

function recipeAmount(amount: number | undefined, unit: Unit): string {
  if (amount == null) return "—";
  return `${formatNumber(unit === "kcal" ? Math.round(amount) : amount, { maximumFractionDigits: 2 })} ${unit}`;
}

/** A chat recipe card with nutrient values only when the source reports them. */
export function RecipeSuggestionCard({
  suggestion,
  profile,
  expanded,
  justLogged,
  featured,
  onToggle,
  onLog,
  onFindInDiary,
  planAction,
  onVerdict,
  reveal,
}: {
  suggestion: MikeRecipeSuggestion;
  profile: NutritionProfile;
  expanded: boolean;
  justLogged: boolean;
  featured: boolean;
  onToggle: () => void;
  onLog: (item: EvaluatedMealRecipe) => void;
  onFindInDiary: (query: string) => void;
  planAction?: { label: string; onAdd: (item: EvaluatedMealRecipe) => void };
  /** Called after a Like / Not for me is stored (the chat refreshes its taste chips). */
  onVerdict?: (verdict: TasteVerdict) => void;
  /** Reveal order for a card that arrives with a fresh reply; undefined = no entrance. */
  reveal?: number;
}) {
  const t = useT();
  const reducedMotion = useReducedMotion();
  const curated = suggestion.kind === "curated" ? suggestion.evaluated : undefined;
  const online = suggestion.kind === "online" ? suggestion : undefined;
  const recipe = suggestion.kind === "curated" ? suggestion.evaluated.recipe : suggestion;
  const displayTitle = curated ? t(recipe.title) : recipe.title;
  const [stepsOpen, setStepsOpen] = useDisclosureState<boolean>("meal-suggestion-steps", false);
  const [verdict, setVerdict] = useState<TasteVerdict | null>(() => recipeVerdict(recipe.id));
  // "Not for me" plays pill pop -> card collapse -> note. A card that is already
  // turned down when it mounts (or any reduced-motion run) shows the note at once.
  const [collapsing, setCollapsing] = useState(false);
  const [popped, setPopped] = useState<TasteVerdict | null>(null);
  // "New for you" is judged when the card appears, so liking it does not change its kicker.
  const [likedBefore] = useState(() => readTaste().likedIds.includes(recipe.id));
  const collapseTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (collapseTimer.current != null) window.clearTimeout(collapseTimer.current);
  }, []);
  const giveFeedback = (next: TasteVerdict) => {
    haptic("selection");
    const ingredientsForTaste = suggestion.kind === "curated"
      ? suggestion.evaluated.recipe.ingredients.map((ingredient) => ingredient.display)
      : suggestion.ingredients;
    recordRecipeFeedback({ id: recipe.id, title: recipe.title, ingredients: ingredientsForTaste }, next);
    if (collapseTimer.current != null) {
      window.clearTimeout(collapseTimer.current);
      collapseTimer.current = null;
    }
    if (next === "dislike" && !reducedMotion) {
      setPopped("dislike");
      setCollapsing(true);
      collapseTimer.current = window.setTimeout(() => {
        collapseTimer.current = null;
        setCollapsing(false);
      }, REACTION_COLLAPSE_MS);
    } else {
      setCollapsing(false);
      setPopped(next);
    }
    setVerdict(next);
    onVerdict?.(next);
  };
  const ingredients = suggestion.kind === "curated"
    ? suggestion.evaluated.recipe.ingredients.map((ingredient) => ingredient.display)
    : suggestion.ingredients;
  const mealLabel = curated
    ? t(labelMeal(curated.recipe.meal))
    : online
      ? online.rating != null ? t("{rating}★ · {source}", { rating: online.rating.toFixed(1), source: online.sourceName }) : online.sourceName
      : t("Mike's idea");
  const calories = curated?.kcal ?? online?.estimatedCalories;
  const protein = curated?.protein ?? online?.proteinGrams;
  const carbs = curated?.carbohydrates ?? online?.carbGrams;
  const fat = curated?.totalFat ?? online?.fatGrams;
  const fiber = curated?.fiber ?? online?.fiberGrams;
  const calculated = online?.nutritionBasis === "calculated";
  const calorieLabel = calculated ? t("≈ {amount}", { amount: recipeAmount(calories, "kcal") }) : recipeAmount(calories, "kcal");
  const macros = [
    { label: t("Calories"), value: calorieLabel },
    { label: t("Protein"), value: recipeAmount(protein, "g") },
    { label: t("Carbs"), value: recipeAmount(carbs, "g") },
    { label: t("Fat"), value: recipeAmount(fat, "g") },
    { label: t("Fiber"), value: recipeAmount(fiber, "g") },
  ];
  const micros = curated?.highlights ?? online?.micronutrients ?? [];
  const sourceNote = online ? [
    online.sourceName,
    online.rating != null && online.ratingCount != null
      ? t("{rating}★ ({count})", { rating: online.rating.toFixed(1), count: formatNumber(online.ratingCount) })
      : undefined,
    online.nutritionBasis === "published" ? t("Per serving, from the recipe") : undefined,
    calculated ? t("Per serving, calculated from USDA") : undefined,
  ].filter(Boolean).join(" · ") : undefined;
  const cardKind = curated ? "curated" : online ? "online" : "ai";
  const recipePhoto = curated?.recipe.image || online?.image || firstFoodPhoto([recipe.title, ...ingredients]);

  if (verdict === "dislike" && !collapsing) {
    return (
      <article className="mike-suggestion-card is-dismissed" data-testid={`${cardKind}-recipe-${recipe.id}`}>
        <p className="mike-taste-dismissed">
          {t("Got it, fewer like this.")}
          <button type="button" className="text-link" onClick={() => giveFeedback("like")}>{t("Undo")}</button>
        </p>
      </article>
    );
  }

  // The kicker names why this card is here; the badge shows its strongest nutrient.
  const topHighlight = [...micros]
    .filter((micro) => micro.pctOfReference != null)
    .sort((a, b) => (b.pctOfReference ?? 0) - (a.pctOfReference ?? 0))[0];
  const highlightName = topHighlight ? shortNutrientLabel(topHighlight.id) : null;
  const kicker = featured
    ? likedBefore ? t("Mike’s pick · {meal}", { meal: mealLabel }) : t("Mike’s pick · New for you")
    : highlightName && topHighlight?.pctOfReference != null
      ? t("High in {nutrient} · {pct}%", {
          nutrient: /^[A-Z][a-z]+$/.test(highlightName) ? highlightName.toLowerCase() : highlightName,
          pct: topHighlight.pctOfReference,
        })
      : mealLabel;
  const showBadge = featured && highlightName && topHighlight?.pctOfReference != null;
  const popClass = (which: TasteVerdict) => (popped === which ? " bm-pop" : "");
  const revealStyle = reveal == null ? undefined : { "--bm-i": reveal } as CSSProperties;

  return (
    <article
      className={`mike-suggestion-card${featured ? " is-featured" : ""}${expanded ? " is-expanded" : ""}${collapsing ? " is-collapsing" : ""}${reveal == null ? "" : " bm-reveal"}`}
      style={revealStyle}
      data-testid={`${cardKind}-recipe-${recipe.id}`}
    >
      <div className="mike-card-inner">
      <button type="button" className="mike-suggestion-trigger" aria-expanded={expanded} onClick={onToggle}>
        <RecipeThumbnail src={recipePhoto || null} />
        <span className="mike-suggestion-body">
          <span className="mike-suggestion-kicker">
            {/* The meal no longer shows in the kicker; keep it for screen readers. */}
            <span className="sr-only">{mealLabel}. </span>
            {featured ? <span className="mike-pick">{kicker}</span> : kicker}
          </span>
          <span className="mike-recipe-name">{displayTitle}</span>
          <span className="mike-suggestion-meta mike-recipe-macros">
            {calories != null ? <span>{curated ? calorieLabel : t("{calories} per serving", { calories: calorieLabel })}</span> : null}
            {protein != null ? <span>{t("{amount} protein", { amount: recipeAmount(protein, "g") })}</span> : null}
            {recipe.prepMinutes == null ? null : <span>{t("{minutes} min", { minutes: recipe.prepMinutes })}</span>}
            {calculated ? <span>{t("calculated")}</span> : null}
          </span>
          {showBadge ? (
            <span className="mike-nutrient-badge" data-testid="recipe-nutrient-badge">{t("{name} {pct}%", { name: highlightName, pct: topHighlight!.pctOfReference })}</span>
          ) : null}
        </span>
        <span className="mike-suggestion-chevron"><Icon name="arrow" size={16} /></span>
      </button>
      <div className="mike-taste-bar" role="group" aria-label={t("Your take on {title}", { title: displayTitle })}>
        <button
          type="button"
          className={`mike-taste-btn${verdict === "like" ? " is-on" : ""}${popClass("like")}`}
          aria-pressed={verdict === "like"}
          data-testid={`recipe-like-${recipe.id}`}
          onClick={() => giveFeedback("like")}
          onAnimationEnd={(event) => { if (event.target === event.currentTarget) setPopped(null); }}
        >
          <Icon name="heart" size={16} filled={verdict === "like"} />
          {verdict === "like" ? t("Liked") : t("Like")}
        </button>
        <button
          type="button"
          className={`mike-taste-btn mike-taste-no${popClass("dislike")}`}
          data-testid={`recipe-dislike-${recipe.id}`}
          onClick={() => giveFeedback("dislike")}
          onAnimationEnd={(event) => { if (event.target === event.currentTarget && !collapsing) setPopped(null); }}
        >
          <Icon name="close" size={16} />
          {t("Not for me")}
        </button>
        <button
          type="button"
          className="mike-recipe-toggle"
          aria-expanded={expanded}
          aria-label={expanded ? t("Hide recipe for {title}", { title: displayTitle }) : t("Show recipe for {title}", { title: displayTitle })}
          data-testid={`recipe-toggle-${recipe.id}`}
          onClick={onToggle}
        >
          {t("Recipe")} <Icon name="arrow" size={16} />
        </button>
      </div>
      {curated && planAction ? (
        <div className="mike-suggestion-plan-action">
          <Button
            type="button"
            variant="secondary"
            data-testid={`suggestion-add-to-plan-${recipe.id}`}
            onClick={() => planAction.onAdd(curated)}
          >
            {planAction.label}
          </Button>
          <Button
            type="button"
            variant={justLogged ? "secondary" : "primary"}
            data-testid={`suggestion-log-${recipe.id}`}
            onClick={() => onLog(curated)}
          >
            {justLogged ? t("Logged · Log again") : t("Log meal")}
          </Button>
        </div>
      ) : null}
      {expanded ? (
        <div className="mike-recipe-details">
          <dl className="mike-recipe-macros-grid" data-testid="recipe-macros-grid">
            {macros.map(({ label, value }) => (
              <div key={label} className="mike-recipe-macro-cell">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {sourceNote ? <p className="mike-recipe-footnote">{sourceNote}</p> : null}
          <div className="mike-recipe-block" data-testid="recipe-micros-section">
            {micros.length ? (
              <>
                <h5 className="mike-recipe-subheading">{t("Micronutrients")}</h5>
                <ul className="mike-recipe-micros">
                  {micros.map(({ id, amount, pctOfReference }) => {
                    const reference = curated ? resolveReference(id, profile).kind ?? "DV" : "DV";
                    return (
                      <li key={id} className="mike-recipe-micro-tag">
                        {shortNutrientLabel(id)} {recipeAmount(amount, NUTRIENT_MAP[id].unit)}
                        {pctOfReference == null ? "" : t(" · {pct}% {ref}", { pct: pctOfReference, ref: reference })}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : <p className="mike-recipe-footnote">{t("Micronutrients not reported by this source.")}</p>}
          </div>
          <div className="mike-recipe-actions" data-testid="recipe-link-actions">
            {curated ? !planAction && (
              <Button
                variant={justLogged ? "secondary" : "primary"}
                data-testid={`suggestion-log-${recipe.id}`}
                onClick={() => onLog(curated)}
              >
                {justLogged ? t("Logged to {meal} · Log again", { meal: mealLabel }) : t("Log meal to {meal}", { meal: mealLabel })}
              </Button>
            ) : (
              <>
                {online?.sourceUrl ? (
                  <a
                    className="mike-recipe-source"
                    data-testid={`suggestion-link-${recipe.id}`}
                    href={online.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("Open recipe")} <Icon name="external" size={16} />
                  </a>
                ) : null}
                <button
                  type="button"
                  className="mike-recipe-find"
                  data-testid={`suggestion-find-${recipe.id}`}
                  onClick={() => onFindInDiary(primaryIngredientOf(ingredients))}
                >
                  {t("Find foods to log")}
                </button>
              </>
            )}
            {!online ? (
              <details className="mike-recipe-steps-disclosure" open={stepsOpen} onToggle={(event) => {
                if (event.currentTarget.open !== stepsOpen) setStepsOpen(event.currentTarget.open);
              }}>
                <summary>{t("View recipe steps")}</summary>
                <div className="mike-recipe-block">
                  <h5 className="mike-recipe-subheading">{t("Ingredients")}</h5>
                  <ul className="mike-recipe-ingredients">
                    {ingredients.map((ingredient, index) => <li key={`${index}-${ingredient}`}>{ingredient}</li>)}
                  </ul>
                </div>
                <div className="mike-recipe-block">
                  <h5 className="mike-recipe-subheading">{t("How to make it")}</h5>
                  <ol className="mike-recipe-steps">
                    {recipe.steps.map((step, index) => <li key={`${index}-${step}`}>{curated ? t(step) : step}</li>)}
                  </ol>
                </div>
              </details>
            ) : null}
          </div>
        </div>
      ) : null}
      </div>
    </article>
  );
}

function cardsForMessage(
  message: MikeChatMessage,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): MikeRecipeSuggestion[] {
  if (!message.suggestions || message.suggestions.length === 0) return [];
  return message.suggestions.filter((suggestion) => suggestionPassesPreferences(suggestion, diet, exclusions));
}

interface ChatStreamProps {
  profile: NutritionProfile;
  messages: MikeChatMessage[];
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
  loggedIds: ReadonlySet<string>;
  busy: boolean;
  loadingRecipes: boolean;
  thoughts: string[];
  streamRef: React.RefObject<HTMLDivElement>;
  onLog: (item: EvaluatedMealRecipe, key: string) => void;
  onUpdateVoiceLog: (messageId: string, nextVoiceLog: PersistedVoiceLog) => void;
  onFindInDiary: (query: string, meal?: MealId) => void;
  onCancel: () => void;
  plan: PlanChatActions | undefined;
}

function ChatStream({
  profile,
  messages,
  diet,
  exclusions,
  loggedIds,
  busy,
  loadingRecipes,
  thoughts,
  streamRef,
  onLog,
  onUpdateVoiceLog,
  onFindInDiary,
  onCancel,
  plan,
}: ChatStreamProps) {
  const t = useT();
  const [expandedId, setExpandedId] = useDisclosureState<string | null>("meal-suggestion-card", null);
  return (
    <div
      ref={streamRef}
      className="mike-ask-thread"
      role="log"
      aria-label={t("Conversation with Mike")}
    >
      {messages.length === 0 && !busy ? (
        <div className="mike-chat-intro">
          {mikeRecipesEnabled() ? (
            <>
              <h2>{t("What sounds good?")}</h2>
              <p>{t("Find a meal that fits your day.")}</p>
            </>
          ) : (
            <>
              <h2>{t("What's on your mind?")}</h2>
              <p>{t("Ask about your day, a nutrient, or how you feel.")}</p>
            </>
          )}
        </div>
      ) : null}
      {messages.map((message, messageIndex) => {
        const cards = message.role === "mike"
          ? cardsForMessage(message, diet, exclusions).filter((suggestion) => !plan || suggestion.kind === "curated")
          : [];
        const cravingNote = plan
          ? messages.slice(0, messageIndex).reverse().find((turn) => turn.role === "user")?.text
          : undefined;
        return (
          <div key={message.id} className={`mike-ask-msg mike-ask-msg--${message.role}`}>
            {message.role === "mike" && message.thoughts?.length ? (
              <details className="mike-thoughts-details">
                <summary data-testid="mike-thoughts-toggle">
                  <MikeBrainIcon size={16} />
                  {message.thinkingMs != null
                    ? message.thinkingMs < 100
                      ? t("Thought for <0.1s")
                      : t("Thought for {seconds}s", { seconds: (message.thinkingMs / 1000).toFixed(1) })
                    : t("Mike’s thoughts")}
                </summary>
                <ul className="mike-thought-list">
                  {message.thoughts.map((thought, index) => (
                    <li key={`${index}:${thought}`}>{thought}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            <div className="mike-ask-bubble">
              <span className="sr-only">{message.role === "mike" ? t("Mike:") : t("You:")} </span>
              {message.text}
            </div>
            {message.role === "mike" && message.voiceLog ? (
              <VoiceFoodLogCard
                voiceLog={message.voiceLog}
                onUpdate={(next) => onUpdateVoiceLog(message.id, next)}
                onSearchQuery={(query, meal) => onFindInDiary(query, meal)}
              />
            ) : null}
            {cards.length > 0 ? (
              <div className="mike-ask-suggestions" role="group" aria-label={t("Matching meal ideas")}>
                {cards.map((suggestion, index) => {
                  const suggestionId =
                    suggestion.kind === "curated" ? suggestion.evaluated.recipe.id : suggestion.id;
                  const expandKey = `${message.id}:${suggestionId}`;
                  return (
                    <RecipeSuggestionCard
                      key={expandKey}
                      suggestion={suggestion}
                      profile={profile}
                      featured={index === 0}
                      expanded={expandedId === expandKey}
                      justLogged={loggedIds.has(expandKey)}
                      onToggle={() => setExpandedId(expandedId === expandKey ? null : expandKey)}
                      onLog={(item) => onLog(item, expandKey)}
                      onFindInDiary={onFindInDiary}
                      planAction={plan ? {
                        label: plan.day.replaceTitle
                          ? t("Swap into {day}", { day: t(plan.day.dayLabel) })
                          : t("Add to {day} plan", { day: t(plan.day.dayLabel) }),
                        onAdd: (item) => plan.onAdd(item, cravingNote),
                      } : undefined}
                    />
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
      {busy ? <MikeBrainThinking thoughts={thoughts} onCancel={onCancel} /> : null}
      {busy && loadingRecipes ? (
        <div className="eat-better-skeletons" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="eat-better-skeleton" data-testid="eat-better-skeleton">
              <div className="eat-better-skeleton-photo" />
              <div className="eat-better-skeleton-title" />
              <div className="eat-better-skeleton-pills" />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface ChatComposerProps {
  className: string;
  input: string;
  busy: boolean;
  listening?: boolean;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLTextAreaElement>;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onFocus?: () => void;
  onMicStart?: () => void;
  onMicStop?: () => void;
  onMicCancel?: () => void;
  children?: ReactNode;
}

function ChatComposer({
  className,
  input,
  busy,
  listening = false,
  placeholder,
  inputRef,
  onChange,
  onSubmit,
  onFocus,
  onMicStart,
  onMicStop,
  onMicCancel,
  children,
}: ChatComposerProps) {
  const t = useT();
  const formClass = listening ? `${className} is-listening` : className;
  const actionButtons = (
    <>
      <button
        type="button"
        className={`mike-mic-btn${listening ? " is-listening" : ""}`}
        data-testid="mike-voice-mic"
        aria-label={listening ? t("Listening") : t("Speak to Mike")}
        aria-pressed={listening}
        disabled={busy && !listening}
        onClick={() => {
          if (listening) onMicStop?.();
          else onMicStart?.();
        }}
      >
        <span className="mike-mic-ring" aria-hidden="true" />
        <Icon name="mic" size={16} />
      </button>
      {listening ? (
        <div className="mike-voice-listen-actions">
          <button
            type="button"
            className="mike-voice-cancel-btn"
            data-testid="mike-voice-cancel"
            onClick={() => onMicCancel?.()}
          >
            {t("Cancel")}
          </button>
          <button
            type="button"
            className="mike-voice-stop-btn"
            data-testid="mike-voice-stop"
            onClick={() => onMicStop?.()}
          >
            {t("Stop")}
          </button>
        </div>
      ) : (
        <button type="submit" className="mike-ask-submit" disabled={busy || !input.trim()} aria-label={t("Send")}>
          <Icon name="arrowUp" size={16} />
        </button>
      )}
    </>
  );

  return (
    <form className={formClass} onSubmit={(event) => {
      event.preventDefault();
      if (!listening) onSubmit();
    }}>
      <textarea
        aria-label={t("Talk to Mike")}
        className={`mike-ask-input${listening ? " is-listening" : ""}`}
        placeholder={placeholder ?? t("Tell Mike what you ate, or ask a question…")}
        value={input}
        rows={2}
        enterKeyHint="send"
        maxLength={600}
        ref={inputRef}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
        onKeyDown={(event) => {
          if (listening || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onSubmit();
        }}
      />
      {children ? (
        <div className="mike-chat-composer-actions">
          {children}
          {actionButtons}
        </div>
      ) : (
        <div className="mike-chat-composer-actions mike-chat-composer-actions--compact">
          {actionButtons}
        </div>
      )}
    </form>
  );
}

interface HistoryDrawerProps {
  id: string;
  sessions: MikeChatSession[];
  activeId: string | null;
  onOpen: (session: MikeChatSession) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  onClose: () => void;
}

function HistoryDrawer({ id, sessions, activeId, onOpen, onDelete, onNew, onClose }: HistoryDrawerProps) {
  const t = useT();
  const visible = sessions.filter((session) => session.messages.length > 0);

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const scrimExitRef = useExitGhost<HTMLDivElement>("fade");
  const drawerExitRef = useExitGhost<HTMLElement>("drawer");
  return (
    <>
      <div ref={scrimExitRef} className="mike-chat-drawer-scrim" onClick={onClose} aria-hidden="true" />
      <aside
        ref={drawerExitRef}
        id={id}
        className="mike-chat-history-drawer"
        data-testid="mike-chat-history-drawer"
        aria-label={t("Saved chats")}
      >
        <div className="mike-chat-drawer-head">
          <h2 className="mike-chat-drawer-title">{t("Saved chats")}</h2>
          <button
            type="button"
            className="mike-chat-drawer-new"
            data-testid="mike-chat-drawer-new"
            onClick={onNew}
          >
            {t("New chat")}
          </button>
          <button
            type="button"
            className="mike-chat-drawer-close"
            aria-label={t("Close chat history")}
            data-testid="mike-chat-drawer-close"
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        {visible.length === 0 ? (
          <p className="mike-chat-drawer-empty">{t("No saved chats yet.")}</p>
        ) : (
          <ul className="mike-chat-drawer-list">
            {visible.map((session) => (
              <li
                key={session.id}
                className={`mike-chat-drawer-row${session.id === activeId ? " is-active" : ""}`}
              >
                <button
                  type="button"
                  className="mike-chat-drawer-item"
                  data-testid={`mike-chat-session-${session.id}`}
                  aria-current={session.id === activeId || undefined}
                  onClick={() => onOpen(session)}
                >
                  <span className="mike-chat-drawer-item-title">{session.title}</span>
                  <span className="mike-chat-drawer-item-meta">
                    {t("{count, plural, one {# message} other {# messages}} · {time}", {
                      count: session.messages.length,
                      time: formatChatTimestamp(session.updatedAt),
                    })}
                  </span>
                </button>
                <button
                  type="button"
                  className="mike-chat-drawer-delete"
                  aria-label={t("Delete chat {title}", { title: session.title })}
                  data-testid={`mike-chat-delete-${session.id}`}
                  onClick={() => onDelete(session.id)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </>
  );
}

function AskMikeRecipesPanel({
  diet,
  exclusions,
  profile,
  getChatContext,
  onLogRecipe,
  plan,
}: {
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
  profile: NutritionProfile;
  getChatContext: () => MikeChatContext;
  onLogRecipe: (item: EvaluatedMealRecipe) => string[];
  plan?: PlanChatActions;
}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const reducedMotion = useReducedMotion();
  const chatOpen = state.mikeChatOpen;

  const [sessions, setSessions] = useState<MikeChatSession[]>(() => loadSessions());
  const [activeSession, setActiveSession] = useState<MikeChatSession | null>(() => {
    const id = loadActiveSessionId();
    if (!id) return null;
    const found = loadSessions().find((session) => session.id === id);
    return found && found.messages.length > 0 ? found : null;
  });
  const [input, setInput] = useState("");
  const inputRef = useRef(input);
  inputRef.current = input;
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [loadingRecipes, setLoadingRecipes] = useState(false);
  const [thoughts, setThoughts] = useState<string[]>([]);
  // One set per chat turn: a "Logged" state must never leak into another turn.
  const [loggedEntries, setLoggedEntries] = useState<Record<string, string[]>>({});
  const loggedIds = useMemo(() => {
    const diaryIds = new Set(state.diary.map(({ id }) => id));
    return new Set(Object.entries(loggedEntries)
      .filter(([, ids]) => ids.length > 0 && ids.every((id) => diaryIds.has(id)))
      .map(([key]) => key));
  }, [loggedEntries, state.diary]);
  const [lookingFor, setLookingFor] = useState<string>(activeSession?.lookingFor ?? "anything");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [overlayMounted, setOverlayMounted] = useState(false);
  const [overlayPhase, setOverlayPhase] = useState<"entering" | "exiting" | null>(null);
  const showOverlay = chatOpen || overlayMounted;

  const restingLookingForId = useId();
  const fullscreenLookingForId = useId();
  const historyDrawerId = useId();

  const abortRef = useRef<AbortController | null>(null);
  const speechRef = useRef<SpeechCaptureSession | null>(null);
  const aliveRef = useRef(true);
  const streamRef = useRef<HTMLDivElement>(null);
  const anchoredStreamRef = useRef<HTMLElement | null>(null);
  const appliedScrollRef = useRef(0);
  const overlayRef = useRef<HTMLDialogElement>(null);
  const fullscreenInputRef = useRef<HTMLTextAreaElement>(null);
  const restingHistoryRef = useRef<HTMLButtonElement>(null);
  const resumeRef = useRef<HTMLButtonElement>(null);
  const activeSessionRef = useRef<MikeChatSession | null>(activeSession);
  /** A saved chat the person opened from the drawer is being read: it stays
   *  on screen, and only sending from it starts a fresh thread. */
  const readingSavedRef = useRef(false);
  const lastSavedSessionsRef = useRef(sessions);
  const lookingForRef = useRef<string>(lookingFor);
  const openIntentRef = useRef<"chat" | "history">("chat");
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  useEffect(() => {
    lookingForRef.current = lookingFor;
  }, [lookingFor]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      void speechRef.current?.cancel();
      speechRef.current = null;
    };
  }, []);

  /* Leaving the Mike tab wipes the saved chat. A chat still mounted when that
   * happens drops its copy too, so nothing is shown or written back. */
  useEffect(() => {
    const onCleared = () => {
      abortRef.current?.abort();
      abortRef.current = null;
      void speechRef.current?.cancel();
      speechRef.current = null;
      const empty: MikeChatSession[] = [];
      // Storage is already cleared: keep the save effect from writing [] back.
      lastSavedSessionsRef.current = empty;
      setSessions(empty);
      activeSessionRef.current = null;
      readingSavedRef.current = false;
      setActiveSession(null);
      lookingForRef.current = "anything";
      setLookingFor("anything");
      setInput("");
      setBusy(false);
      setLoadingRecipes(false);
      setThoughts([]);
      setListening(false);
      setSpeechError(null);
      setLoggedEntries({});
      setDrawerOpen(false);
    };
    window.addEventListener(MIKE_CHAT_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(MIKE_CHAT_CLEARED_EVENT, onCleared);
  }, []);

  useLayoutEffect(() => {
    if (lastSavedSessionsRef.current === sessions) return;
    lastSavedSessionsRef.current = sessions;
    saveSessions(sessions);
  }, [sessions]);

  /* The live conversation is always derived from the stored session, so a
   * diet or allergy change re-filters every saved chat fail-closed without
   * ever losing the original cards. */
  const liveMessages = useMemo<MikeChatMessage[]>(() => {
    if (!activeSession) return [];
    let focus: NutrientId[] = [];
    try {
      focus = [...getChatContext().lowNutrients];
    } catch {
      focus = [];
    }
    return rehydrateSessionMessages(activeSession, profile, diet, exclusions, focus);
  }, [activeSession, profile, diet, exclusions, getChatContext]);

  // Follow progress and replies until the person scrolls back to an earlier turn.
  useLayoutEffect(() => {
    if (!chatOpen) return;
    const stream = streamRef.current;
    if (!stream) return;
    if (anchoredStreamRef.current !== stream) {
      anchoredStreamRef.current = stream;
      appliedScrollRef.current = stream.scrollTop;
    }
    const latest = busy ? stream.querySelector(".mike-brain-popup") : stream.lastElementChild;
    if (!(latest instanceof HTMLElement) || stream.scrollTop < appliedScrollRef.current - CHAT_ANCHOR_GAP) return;
    // The positioned stream owns this offset, which stays stable during the popup animation.
    const maxScroll = stream.scrollHeight - stream.clientHeight;
    stream.scrollTop = Math.max(0, Math.min(maxScroll, latest.offsetTop - CHAT_ANCHOR_GAP));
    appliedScrollRef.current = stream.scrollTop;
  }, [chatOpen, activeSession?.messages, busy, thoughts]);

  /* Enter / exit phases of the full-screen overlay. */
  useLayoutEffect(() => {
    if (chatOpen) {
      setOverlayMounted(true);
      if (reducedMotion) {
        setOverlayPhase(null);
        return;
      }
      setOverlayPhase("entering");
      const timer = window.setTimeout(() => setOverlayPhase(null), 480);
      return () => window.clearTimeout(timer);
    }
    if (!overlayMounted) return;
    setDrawerOpen(false);
    if (reducedMotion) {
      setOverlayMounted(false);
      setOverlayPhase(null);
      return;
    }
    setOverlayPhase("exiting");
    const timer = window.setTimeout(() => {
      setOverlayMounted(false);
      setOverlayPhase(null);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [chatOpen, overlayMounted, reducedMotion]);

  const focusComposer = useCallback(() => {
    const el = fullscreenInputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  useLayoutEffect(() => {
    if (!chatOpen) return;
    const app = document.getElementById("root");
    app?.setAttribute("inert", "");
    if (openIntentRef.current === "chat") focusComposer();
    return () => app?.removeAttribute("inert");
  }, [chatOpen, focusComposer]);

  useLayoutEffect(() => {
    if (chatOpen && drawerOpen) {
      overlayRef.current?.querySelector<HTMLElement>(".mike-chat-drawer-close")?.focus({ preventScroll: true });
    }
  }, [chatOpen, drawerOpen]);

  useLayoutEffect(() => {
    if (showOverlay || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    const target = openIntentRef.current === "chat" ? resumeRef.current ?? restingHistoryRef.current : restingHistoryRef.current;
    target?.focus({ preventScroll: true });
  }, [showOverlay]);

  const nextId = useCallback(
    (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    [],
  );

  const mergeSession = useCallback(
    (previous: MikeChatSession[], session: MikeChatSession): MikeChatSession[] =>
      [session, ...previous.filter((entry) => entry.id !== session.id)]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_CHAT_SESSIONS),
    [],
  );

  /** Append one turn to the active chat and persist it. */
  const appendMessage = useCallback(
    (message: PersistedChatMessage) => {
      const base = activeSessionRef.current ?? createSession(lookingForRef.current);
      const title =
        base.messages.length === 0 && message.role === "user"
          ? autoTitleFromPrompt(message.text)
          : base.title;
      const next: MikeChatSession = {
        ...base,
        title,
        updatedAt: Date.now(),
        messages: [...base.messages, message].slice(-MAX_CHAT_MESSAGES),
      };
      activeSessionRef.current = next;
      readingSavedRef.current = false;
      setActiveSession(next);
      saveActiveSessionId(next.id);
      setSessions((previous) => mergeSession(previous, next));
    },
    [mergeSession],
  );

  /** An idle chat ends at 30 minutes: open a brand-new empty session. The old
   *  session stays saved in history and can still be opened from the drawer;
   *  only the in-memory thread and its in-flight reply are dropped. */
  const resetIdleChat = useCallback((): boolean => {
    const active = activeSessionRef.current;
    if (!active?.messages.length || !isChatExpired(active.updatedAt, Date.now())) return false;
    abortRef.current?.abort();
    abortRef.current = null;
    // A reply that began before the reset belongs to the thread that ended.
    nextChatEpoch();
    void speechRef.current?.cancel();
    speechRef.current = null;
    const session = createSession(lookingForRef.current);
    activeSessionRef.current = session;
    readingSavedRef.current = false;
    setActiveSession(session);
    saveActiveSessionId(session.id);
    // The composer keeps whatever was typed but not sent: it is not part of
    // the thread that ended.
    setLoggedEntries({});
    setBusy(false);
    setLoadingRecipes(false);
    setThoughts([]);
    setListening(false);
    setSpeechError(null);
    return true;
  }, []);

  const runQuery = useCallback(
    (raw: string) => {
      const prompt = raw.trim();
      if (!prompt) return;
      // Check immediately before sending: an expired thread passes no old
      // message, recipe card or previous recipe id to askMike.
      const wasIdle = resetIdleChat();
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      appliedScrollRef.current = 0;
      // A reply belongs to the chat that asked for it. A wipe, an idle reset,
      // a stop or an unmount makes it stale; stale replies are never appended.
      const generation = mikeChatGeneration();
      const epoch = currentChatEpoch();
      const isStale = () => !aliveRef.current || controller.signal.aborted
        || mikeChatGeneration() !== generation || isChatEpochStale(epoch);

      /* A new turn re-engages the chat's own scrolling: whatever the person
       * did with the thread before sending is their business again. */
      appliedScrollRef.current = streamRef.current?.scrollTop ?? 0;

      setBusy(true);
      setThoughts([]);
      setInput("");
      setSpeechError(null);

      const activeLookingFor = lookingForRef.current;
      // The state copy is still the old thread on the send that follows an
      // expiry, so use an empty thread explicitly in that case.
      const threadMessages = wasIdle ? [] : liveMessages;
      // Recent turns supply context for follow-up questions, tagged with their food mode.
      const history: AppleIntelligenceHistoryTurn[] = threadMessages
        .slice(-12)
        .map((message) => ({
          role: message.role,
          text: message.text,
          ...(message.lookingFor ? { lookingFor: message.lookingFor } : {}),
        }));
      const previousLookingFor = [...threadMessages].reverse().find((message) => message.lookingFor)?.lookingFor;
      const modeSwitched = didFoodModeSwitch(activeLookingFor, previousLookingFor);
      const previousRecipeIds = threadMessages.flatMap(({ suggestions }) =>
        (suggestions ?? []).map((suggestion) =>
          suggestion.kind === "curated" ? suggestion.evaluated.recipe.id : suggestion.id,
        ),
      );
      const latestMikeTurn = threadMessages.filter((message) => message.role === "mike").at(-1);
      const previousSuggestions =
        modeSwitched || !latestMikeTurn ? [] : cardsForMessage(latestMikeTurn, diet, exclusions);

      appendMessage({ id: nextId("u"), role: "user", text: prompt, lookingFor: activeLookingFor });
      recordChatSent();

      const dispatchAskMike = (askPrompt: string = prompt) => {
        setLoadingRecipes(Boolean(plan) || isMikeRecipeRequest(prompt, history, activeLookingFor, modeSwitched));
        const context = getChatContext();
        askMike({
          prompt: askPrompt,
          diet,
          exclusions,
          profile,
          focusNutrients: context.lowNutrients,
          history,
          previousRecipeIds,
          previousSuggestions,
          signal: controller.signal,
          context,
          lookingFor: activeLookingFor,
          previousLookingFor,
          modeSwitched,
          onThought: (thought) => {
            if (!isStale() && abortRef.current === controller) {
              setThoughts((current) => [...current, thought]);
            }
          },
        })
          .then((reply) => {
            if (isStale()) return;
            appendMessage({
              id: nextId("m"),
              role: "mike",
              text: reply.reply,
              lookingFor: activeLookingFor,
              suggestions: serializeSuggestions(reply.suggestions),
              thoughts: reply.thoughts,
              thinkingMs: reply.thinkingMs,
            });
            trackEvent("recipe_assistant_asked", {
              used_apple_intelligence: Boolean(reply.usedAppleIntelligence),
              searched_online: reply.searchedOnline,
              suggestion_count: reply.suggestions.length,
            });
          })
          .catch((err: unknown) => {
            if (isStale()) return;
            if (err instanceof DOMException && err.name === "AbortError") return;
            appendMessage({
              id: nextId("e"),
              role: "mike",
              text: t("I couldn't finish that reply. Try again."),
            });
          })
          .finally(() => {
            if (abortRef.current === controller) {
              abortRef.current = null;
              if (aliveRef.current) {
                setBusy(false);
                setLoadingRecipes(false);
              }
            }
          });
      };

      const explicitLogVerb =
        /^(?:log\b|record\b|add\b|track\b|(?:i|we)\s+(?:just\s+)?(?:had|ate|drank|finished)\b|just\s+(?:had|ate|drank)\b)/i.test(prompt);
      const wantsRecipes = isMikeRecipeRequest(prompt, history, activeLookingFor, modeSwitched);

      if (!plan && (explicitLogVerb || (!wantsRecipes && isLikelyFoodLogUtterance(prompt)))) {
        const startedAt = performance.now();
        setLoadingRecipes(false);
        setThoughts([t("Matching foods to your diary database…")]);
        void (async () => {
          try {
            const voicePlan = await parseAndResolveVoiceLog(prompt, {
              customFoods: state.customFoods,
              ...(loadedCatalogFoods() ? { catalogFoods: loadedCatalogFoods() } : {}),
              signal: controller.signal,
            });
            if (isStale()) return;
            if (voicePlan.intent === "unclear") {
              // An absurd amount is asked about, never logged.
              appendMessage({
                id: nextId("m"),
                role: "mike",
                text: voicePlan.reply,
                lookingFor: activeLookingFor,
                thoughts: [t("Checked the amount before logging.")],
                thinkingMs: performance.now() - startedAt,
              });
              if (abortRef.current === controller) {
                abortRef.current = null;
                if (aliveRef.current) setBusy(false);
              }
              return;
            }
            if (voicePlan.intent !== "log_food") {
              dispatchAskMike();
              return;
            }
            const voiceLog: PersistedVoiceLog | undefined =
              voicePlan.items.length > 0
                ? {
                    mealSlot: voicePlan.mealSlot,
                    items: voicePlan.items.map((item) => ({
                      id: item.id,
                      spoken: item.spoken,
                      query: item.query,
                      quantity: item.quantity,
                      unit: item.unit,
                      unitGrams: item.unitGrams,
                      grams: item.grams,
                      checked: item.checked,
                      ...(item.food ? { foodId: item.food.id, foodName: item.food.name } : {}),
                      ...(item.sourceLabel ? { sourceLabel: item.sourceLabel } : {}),
                    })),
                  }
                : undefined;
            appendMessage({
              id: nextId("m"),
              role: "mike",
              text: voicePlan.reply,
              lookingFor: activeLookingFor,
              ...(voiceLog ? { voiceLog } : {}),
              thoughts: [t("Matched spoken foods against verified USDA and your saved foods.")],
              thinkingMs: performance.now() - startedAt,
            });
            if (voicePlan.question) {
              dispatchAskMike(voicePlan.question);
              return;
            }
            if (abortRef.current === controller) {
              abortRef.current = null;
              if (aliveRef.current) setBusy(false);
            }
          } catch (err: unknown) {
            if (isStale()) return;
            if (err instanceof DOMException && err.name === "AbortError") return;
            dispatchAskMike();
          }
        })();
        return;
      }

      dispatchAskMike();
    },
    [
      appendMessage,
      diet,
      exclusions,
      getChatContext,
      liveMessages,
      nextId,
      plan,
      profile,
      state.customFoods,
      resetIdleChat,
      t,
    ],
  );

  const handleSubmit = useCallback(() => {
    if (!busy) runQuery(input);
  }, [busy, input, runQuery]);

  /** Stop an in-flight search immediately and hand the composer back. */
  const cancelQuery = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setLoadingRecipes(false);
    setThoughts([]);
  }, []);

  const openFullScreen = useCallback(
    (intent: "chat" | "history" = "chat") => {
      openIntentRef.current = intent;
      if (intent === "history") setDrawerOpen(true);
      dispatch({ type: "openMikeChat" });
    },
    [dispatch],
  );

  const closeDrawer = () => {
    setDrawerOpen(false);
    requestAnimationFrame(() => {
      overlayRef.current?.querySelector<HTMLElement>(".mike-chat-fs-btn")?.focus({ preventScroll: true });
    });
  };

  const closeChat = () => {
    restoreFocusRef.current = true;
    dispatch({ type: "closeMikeChat" });
    plan?.onDone();
  };

  const handleOverlayKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (drawerOpen) closeDrawer();
      else closeChat();
      return;
    }
    if (event.key !== "Tab") return;
    const overlay = event.currentTarget;
    const scope = drawerOpen ? overlay.querySelector(".mike-chat-history-drawer") : overlay;
    const focusable = Array.from(scope?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex='0']",
    ) ?? []).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable.at(-1);
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !scope?.contains(active))) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && (active === last || !scope?.contains(active))) {
      event.preventDefault();
      first?.focus();
    }
  };

  /** Start a fresh chat; every previous chat stays saved. */
  const startNewChat = useCallback(() => {
    cancelQuery();
    const session = createSession(lookingForRef.current);
    activeSessionRef.current = session;
    readingSavedRef.current = false;
    setActiveSession(session);
    setInput("");
    setLoggedEntries({});
    saveActiveSessionId(session.id);
    setDrawerOpen(false);
    requestAnimationFrame(focusComposer);
  }, [cancelQuery, focusComposer]);

  /* The 30-minute idle window is checked on resume (mount, a visible tab or a
   * focused window) and re-armed whenever the active session gets a message.
   * A saved chat opened from the drawer stays readable; sending from it still
   * starts a fresh thread. */
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      if (readingSavedRef.current) return;
      resetIdleChat();
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [resetIdleChat]);

  const activeUpdatedAt = activeSession?.updatedAt ?? null;
  useEffect(() => {
    if (readingSavedRef.current) return undefined;
    const delay = msUntilChatExpiry(activeUpdatedAt, Date.now());
    if (delay === null) return undefined;
    if (delay === 0) {
      resetIdleChat();
      return undefined;
    }
    const timer = window.setTimeout(() => {
      if (readingSavedRef.current) return;
      resetIdleChat();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [activeUpdatedAt, resetIdleChat]);

  // Opened from elsewhere with a question (the food scale guide lives in
  // chat now): start a fresh chat and ask it straight away.
  const pendingPrompt = state.mikeChatPrompt;
  useEffect(() => {
    if (!chatOpen || !pendingPrompt) return;
    dispatch({ type: "consumeMikeChatPrompt" });
    startNewChat();
    runQuery(pendingPrompt);
  }, [chatOpen, pendingPrompt, dispatch, startNewChat, runQuery]);

  const activePlanDate = plan?.day.dateKey;
  useLayoutEffect(() => {
    if (!activePlanDate) return;
    setLookingFor("anything");
    lookingForRef.current = "anything";
    startNewChat();
  }, [activePlanDate, startNewChat]);

  /** Open a saved chat again, restoring its filter and its recipe cards. */
  const openSavedChat = useCallback(
    (session: MikeChatSession) => {
      cancelQuery();
      appliedScrollRef.current = 0;
      activeSessionRef.current = session;
      // Reading history is not resuming it: the idle timer never takes a
      // saved chat off screen, and the next send still starts a fresh thread.
      readingSavedRef.current = true;
      setActiveSession(session);
      setLookingFor(session.lookingFor);
      lookingForRef.current = session.lookingFor;
      setInput("");
      setLoggedEntries({});
      saveActiveSessionId(session.id);
      setDrawerOpen(false);
      requestAnimationFrame(focusComposer);
    },
    [cancelQuery, focusComposer],
  );

  const deleteSavedChat = useCallback(
    (id: string) => {
      overlayRef.current?.querySelector<HTMLElement>(".mike-chat-drawer-close")?.focus({ preventScroll: true });
      const remaining = sessions.filter((session) => session.id !== id);
      setSessions(remaining);
      if (activeSessionRef.current?.id !== id) return;
      cancelQuery();
      appliedScrollRef.current = 0;
      const next = remaining.find((session) => session.messages.length > 0) ?? null;
      activeSessionRef.current = next;
      readingSavedRef.current = false;
      setActiveSession(next);
      const nextLookingFor = next?.lookingFor ?? "anything";
      setLookingFor(nextLookingFor);
      lookingForRef.current = nextLookingFor;
      setInput("");
      setLoggedEntries({});
      saveActiveSessionId(next?.id ?? null);
    },
    [cancelQuery, sessions],
  );

  const handleLookingForChange = useCallback(
    (value: string) => {
      setLookingFor(value);
      lookingForRef.current = value;
      const base = activeSessionRef.current;
      if (!base) return;
      // Preserve the prior mode on any legacy untagged messages before switching
      // `session.lookingFor`, so the next turn always detects the mode switch.
      const messages =
        base.lookingFor !== value && base.messages.some((message) => !message.lookingFor)
          ? base.messages.map((message) => (message.lookingFor ? message : { ...message, lookingFor: base.lookingFor }))
          : base.messages;
      const next: MikeChatSession = { ...base, lookingFor: value, messages, updatedAt: Date.now() };
      activeSessionRef.current = next;
      setActiveSession(next);
      if (next.messages.length) setSessions((previous) => mergeSession(previous, next));
    },
    [mergeSession],
  );

  const handleInputChange = useCallback(
    (value: string) => {
      setInput(value);
      if (speechError) setSpeechError(null);
      if (!chatOpen) openFullScreen("chat");
    },
    [chatOpen, openFullScreen, speechError],
  );

  const startVoiceCapture = useCallback(async () => {
    if (listening || busy) return;
    if (!chatOpen) openFullScreen("chat");
    setSpeechError(null);
    haptic("light");
    setListening(true);
    try {
      const session = await startSpeechCapture({
        onPartial: (transcript) => {
          if (aliveRef.current) setInput(transcript);
        },
        onError: (msg) => {
          if (aliveRef.current) {
            setSpeechError(msg);
            setListening(false);
          }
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
      const message =
        error instanceof SpeechCaptureError || error instanceof Error
          ? error.message
          : t("Voice dictation isn’t available right now — type what you ate instead.");
      setSpeechError(message);
    }
  }, [busy, chatOpen, listening, openFullScreen, t]);

  const stopVoiceCapture = useCallback(async () => {
    haptic("light");
    const active = speechRef.current;
    speechRef.current = null;
    setListening(false);
    let captured = inputRef.current;
    if (active) {
      try {
        const finalText = await active.stop();
        if (finalText.trim()) captured = finalText;
      } catch {
        // keep partial input
      }
    }
    const clean = captured.trim();
    if (clean) {
      runQuery(clean);
    } else {
      requestAnimationFrame(focusComposer);
    }
  }, [focusComposer, runQuery]);

  const cancelVoiceCapture = useCallback(async () => {
    const active = speechRef.current;
    speechRef.current = null;
    setListening(false);
    setSpeechError(null);
    setInput("");
    if (active) {
      try {
        await active.cancel();
      } catch {
        // ignore
      }
    }
    requestAnimationFrame(focusComposer);
  }, [focusComposer]);

  const updateMessageVoiceLog = useCallback(
    (messageId: string, nextVoiceLog: PersistedVoiceLog) => {
      const base = activeSessionRef.current;
      if (!base) return;
      const next: MikeChatSession = {
        ...base,
        updatedAt: Date.now(),
        messages: base.messages.map((msg) =>
          msg.id === messageId ? { ...msg, voiceLog: nextVoiceLog } : msg,
        ),
      };
      activeSessionRef.current = next;
      setActiveSession(next);
      setSessions((previous) => mergeSession(previous, next));
    },
    [mergeSession],
  );

  const findInDiary = useCallback(
    (query: string, meal?: MealId) => {
      dispatch({ type: "closeMikeChat" });
      dispatch({ type: "openSearch", ...(meal ? { meal } : {}) });
      dispatch({ type: "setSearchQuery", query });
    },
    [dispatch],
  );

  const handleLog = useCallback(
    (item: EvaluatedMealRecipe, key: string) => {
      const ids = onLogRecipe(item);
      if (ids.length > 0) {
        haptic("success");
        setLoggedEntries((previous) => ({ ...previous, [key]: ids }));
      }
    },
    [onLogRecipe],
  );

  const savedCount = useMemo(
    () => sessions.filter((session) => session.messages.length > 0).length,
    [sessions],
  );

  const resumeSession = activeSession && activeSession.messages.length > 0 ? activeSession : null;
  const chatTitle = resumeSession?.title ?? t("Talk to Mike");
  const emptyChat = !busy && liveMessages.length === 0;

  const chatStream = (
    <ChatStream
      profile={profile}
      messages={liveMessages}
      diet={diet}
      exclusions={exclusions}
      loggedIds={loggedIds}
      busy={busy}
      loadingRecipes={loadingRecipes}
      thoughts={thoughts}
      streamRef={streamRef}
      onLog={handleLog}
      onUpdateVoiceLog={updateMessageVoiceLog}
      onFindInDiary={findInDiary}
      plan={plan}
      onCancel={() => {
        cancelQuery();
        focusComposer();
      }}
    />
  );

  return (
    <>
      <section className="card mike-ask-card" data-testid="ask-mike-recipes" aria-label={t("Talk to Mike")}>
        {showOverlay ? (
          /* The full-screen overlay owns the conversation while it is open. */
          <div className="mike-ask-collapsed" aria-hidden="true">
            <span className="mike-ask-mascot">
              <MikeMascot size={38} variant="stage" pose="smile" />
            </span>
            <span className="mike-ask-title">{t("Talk to Mike")}</span>
          </div>
        ) : (
          <>
            <div className="mike-ask-head">
              <span className="mike-ask-mascot" aria-hidden="true">
                <MikeMascot size={38} variant="stage" pose="smile" />
              </span>
              <h3 className="mike-ask-title">{t("Talk to Mike")}</h3>
              <button
                type="button"
                ref={restingHistoryRef}
                className="mike-ask-chats"
                data-testid="mike-chat-history-toggle"
                onClick={() => openFullScreen("history")}
              >
                {savedCount > 0 ? t("Chats ({count})", { count: savedCount }) : t("Chats")}
              </button>
            </div>

            {mikeRecipesEnabled() ? (
            <div className="mike-ask-looking-for">
              <label htmlFor={restingLookingForId}>{t("What are you looking for?")}</label>
              <MikeSelect
                id={restingLookingForId}
                testId="eat-better-looking-for"
                ariaLabel={t("What are you looking for?")}
                value={lookingFor}
                onChange={handleLookingForChange}
                options={LOOKING_FOR_OPTIONS}
              />
            </div>
            ) : null}

            {resumeSession ? (
              <button
                type="button"
                ref={resumeRef}
                className="mike-chat-resume"
                data-testid="mike-chat-continue"
                onClick={() => openFullScreen("chat")}
              >
                <span className="mike-chat-resume-title">{resumeSession.title}</span>
                <span className="mike-chat-resume-meta">
                  {t("{count, plural, one {# message} other {# messages}}", { count: resumeSession.messages.length })}
                </span>
                <span className="mike-chat-resume-cta">{t("Continue chat")}</span>
              </button>
            ) : (
              <div className="mike-ask-thread" role="log" aria-label={t("Conversation with Mike")}>
                <div className="mike-ask-msg mike-ask-msg--mike">
                </div>
              </div>
            )}

            <ChatComposer
              className="mike-ask-form"
              input={input}
              busy={busy}
              listening={listening}
              onChange={handleInputChange}
              onSubmit={handleSubmit}
              onMicStart={() => void startVoiceCapture()}
              onMicStop={() => void stopVoiceCapture()}
              onMicCancel={() => void cancelVoiceCapture()}
              onFocus={() => {
                if (!chatOpen) openFullScreen("chat");
              }}
            />
          </>
        )}
      </section>

      {showOverlay
        ? createPortal(
            <dialog
              open
              ref={overlayRef}
              className={`mike-chat-fullscreen${overlayPhase ? ` is-${overlayPhase}` : ""}`}
              data-testid="mike-chat-fullscreen"
              aria-modal="true"
              aria-label={t("Mike chat")}
              {...(!chatOpen ? { inert: "" } : {})}
              aria-hidden={!chatOpen || undefined}
              onKeyDown={handleOverlayKeyDown}
            >
              <div className={`mike-chat-content${emptyChat ? " is-empty" : ""}`} {...(drawerOpen ? { inert: "" } : {})}>
                <header className="mike-chat-fs-header">
                  <div className="mike-chat-fs-left">
                    {!plan ? <button
                      type="button"
                      className="mike-chat-fs-btn"
                      data-testid="mike-chat-history-toggle"
                      aria-expanded={drawerOpen}
                      aria-controls={drawerOpen ? historyDrawerId : undefined}
                      onClick={() => setDrawerOpen(true)}
                    >
                      <Icon name="history" size={16} />
                      {savedCount > 0 ? t("Chats ({count})", { count: savedCount }) : t("Chats")}
                    </button> : null}
                    <button
                      type="button"
                      className="mike-chat-fs-btn mike-chat-fs-new"
                      data-testid="mike-chat-new"
                      aria-label={t("New chat")}
                      onClick={startNewChat}
                    >
                      <Icon name="plus" size={20} />
                    </button>
                  </div>
                  <div className="mike-chat-fs-title">
                    <span className="mike-chat-fs-mascot" aria-hidden="true">
                      <MikeMascot size={30} variant="stage" pose="smile" />
                    </span>
                    <span className="mike-chat-fs-title-text">{chatTitle}</span>
                  </div>
                  <button
                    type="button"
                    className="mike-chat-fs-close"
                    aria-label={t("Close Mike chat")}
                    data-testid="mike-chat-close"
                    onClick={closeChat}
                  >
                    <Icon name="close" size={20} />
                  </button>
                </header>

                {plan ? (
                  <div className="mike-chat-plan-banner" data-testid="mike-chat-plan-banner">
                    <span>
                      {plan.day.remainingKcal < 0
                        ? t("Adapting {day} · {planned} / {target} kcal ({diff} kcal over)", {
                            day: t(plan.day.dayLabel),
                            planned: plan.day.plannedKcal.toLocaleString(),
                            target: plan.day.targetKcal.toLocaleString(),
                            diff: Math.abs(plan.day.remainingKcal).toLocaleString(),
                          })
                        : t("Adapting {day} · {planned} / {target} kcal ({diff} kcal left)", {
                            day: t(plan.day.dayLabel),
                            planned: plan.day.plannedKcal.toLocaleString(),
                            target: plan.day.targetKcal.toLocaleString(),
                            diff: Math.abs(plan.day.remainingKcal).toLocaleString(),
                          })}
                    </span>
                    <button type="button" onClick={closeChat}>{t("Done")}</button>
                  </div>
                ) : null}

                {chatStream}

                <div className="mike-chat-compose-band">
                  {chatOpen ? <Toast inMikeChat /> : null}
                  {speechError ? (
                    <p className="mike-voice-error" role="status" data-testid="mike-voice-error">
                      {speechError}
                    </p>
                  ) : null}
                  <ChatComposer
                    className="mike-chat-fs-composer"
                    input={input}
                    busy={busy}
                    listening={listening}
                    placeholder={
                      mikeRecipesEnabled() && lookingFor !== "anything"
                        ? foodModePromptHint(lookingFor)
                        : t("Tell Mike what you ate, or ask a question…")
                    }
                    inputRef={fullscreenInputRef}
                    onChange={handleInputChange}
                    onSubmit={handleSubmit}
                    onMicStart={() => void startVoiceCapture()}
                    onMicStop={() => void stopVoiceCapture()}
                    onMicCancel={() => void cancelVoiceCapture()}
                  >
                    {mikeRecipesEnabled() ? <MikeSelect
                      id={fullscreenLookingForId}
                      testId="eat-better-looking-for"
                      ariaLabel={t("What are you looking for?")}
                      value={lookingFor}
                      onChange={handleLookingForChange}
                      options={LOOKING_FOR_OPTIONS}
                      compact
                    /> : null}
                  </ChatComposer>
                </div>

                {emptyChat ? (
                  <ul className="mike-chat-prompts" aria-label={t("Starter prompts")}>
                    {starterPrompts().map(({ label, text, icon }) => (
                      <li key={text}>
                        <button type="button" onClick={() => {
                          setInput(text);
                          focusComposer();
                        }}>
                          <Icon name={icon} size={16} />
                          {t(label)}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {drawerOpen ? (
                <HistoryDrawer
                  id={historyDrawerId}
                  sessions={sessions}
                  activeId={activeSession?.id ?? null}
                  onOpen={openSavedChat}
                  onDelete={deleteSavedChat}
                  onNew={startNewChat}
                  onClose={closeDrawer}
                />
              ) : null}
            </dialog>,
            document.body,
          )
        : null}
    </>
  );
}

export function MealIdeasSection({
  profile,
  getChatContext,
  plan,
}: {
  profile: NutritionProfile;
  getChatContext: () => MikeChatContext;
  plan?: PlanChatActions;
}) {
  const { state } = useAppState();
  const logRecipe = useLogRecipe();

  return (
    <div className="mike-recipes-section" data-testid="meal-ideas-section">
      <AskMikeRecipesPanel
        diet={state.preferences.diet}
        exclusions={state.preferences.exclusions}
        profile={profile}
        getChatContext={getChatContext}
        onLogRecipe={(item) => logRecipe(item, plan?.day.dateKey, { inMikeChat: true })}
        plan={plan}
      />
    </div>
  );
}

export function useLogRecipe() {
  const t = useT();
  const { state, dispatch } = useAppState();
  const { diet, exclusions } = state.preferences;
  return useCallback((item: EvaluatedMealRecipe, dateKey = state.selectedDate, options?: { inMikeChat: boolean }) => {
    if (!matchesRecipePreferences(item.recipe, diet, exclusions)) return [];
    const now = Date.now();
    const entries: DiaryEntry[] = [];
    item.recipe.ingredients.forEach((ing, idx) => {
      const food = FOOD_MAP[ing.foodId];
      if (!food) return;
      entries.push({
        id: `entry-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        date: dateKey,
        foodId: food.id,
        grams: ing.grams,
        // Recipe ingredients are stored by weight, so grams are their logged unit.
        amount: ing.grams,
        unit: "g",
        name: food.name,
        qualifier: food.qualifier,
        meal: item.recipe.meal,
        addedAt: now + idx,
      });
    });
    if (entries.length === 0) return [];
    dispatch({
      type: "saveEntries",
      entries,
      chatConfirmation: options?.inMikeChat
        ? t("Logged {title} to {meal}", { title: t(item.recipe.title), meal: t(labelMeal(item.recipe.meal)) })
        : undefined,
    });
    trackEvent("recipe_meal_logged", {
      meal_slot: item.recipe.meal,
      ingredient_count: entries.length,
    });
    return entries.map(({ id }) => id);
  }, [diet, dispatch, exclusions, state.selectedDate, t]);
}
