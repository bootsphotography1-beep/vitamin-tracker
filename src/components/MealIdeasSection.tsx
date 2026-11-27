import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { FOOD_MAP } from "../data/foods";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { AppleIntelligenceHistoryTurn } from "../lib/appleIntelligence";
import { matchesRecipePreferences, type EvaluatedMealRecipe } from "../lib/mealRecipes";
import { onlineRecipeMatchesPreferences, recipeMatchesLookingFor, type MikeRecipeSuggestion } from "../lib/mikeRecipeAssistant";
import { askMike, isMikeRecipeRequest, type MikeChatContext } from "../lib/mikeChat";
import type { NutritionProfile } from "../lib/nutrientReference";

import type { DiaryEntry } from "../lib/storage";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { trackEvent } from "../lib/analytics";
import { Button } from "./ui/Button";
import { MikeSelect } from "./ui/MikeSelect";
import { MealIcon } from "./ui/MealIcon";
import { MikeMascot } from "./motion/MikeMascot";
import "../styles/mike-recipes.css";

const SHORT_NUTRIENT_NAME: Partial<Record<NutrientId, string>> = {
  vitaminA: "Vit A",
  vitaminC: "Vit C",
  vitaminD: "Vit D",
  vitaminE: "Vit E",
  vitaminK: "Vit K",
  vitaminB6: "Vit B6",
  vitaminB12: "Vit B12",
  folateDfe: "Folate",
  riboflavin: "Vit B2",
};

function shortNutrientLabel(id: NutrientId): string {
  return SHORT_NUTRIENT_NAME[id] ?? NUTRIENT_MAP[id].label;
}

/** Shared 16/9 cover frame: real food photography with a subtle bottom scrim
 *  carrying high-contrast pills that stay legible over any image. */
function RecipeMedia({ src, alt, badges }: { src: string; alt: string; badges: ReactNode }) {
  const [imageFailed, setImageFailed] = useState(false);
  // A new source gets a fresh chance to load (React reuses this element).
  useEffect(() => setImageFailed(false), [src]);
  return (
    <span className="mike-recipe-media">
      {src && !imageFailed ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="mike-recipe-photo"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <span className="mike-recipe-media-fallback" aria-hidden="true" />
      )}
      <span className="mike-recipe-media-scrim">{badges}</span>
    </span>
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

interface ChatMessage {
  id: string;
  role: "user" | "mike";
  text: string;
  suggestions?: MikeRecipeSuggestion[];
  thoughts?: string[];
  thinkingMs?: number;
}

/** One compact, expandable recipe card inside an "Ask Mike" reply. Handles
 *  USDA-verified curated meals (1-tap logging), live web recipes, and safe
 *  on-device Apple Intelligence drafts (never presented as USDA nutrition). */
function RecipeSuggestionCard({
  suggestion,
  expanded,
  justLogged,
  featured,
  onToggle,
  onLog,
  onFindInDiary,
}: {
  suggestion: MikeRecipeSuggestion;
  expanded: boolean;
  justLogged: boolean;
  featured: boolean;
  onToggle: () => void;
  onLog: (item: EvaluatedMealRecipe) => void;
  onFindInDiary: (query: string) => void;
}) {
  const curated = suggestion.kind === "curated";
  const ai = suggestion.kind === "ai";
  const id = curated ? suggestion.evaluated.recipe.id : suggestion.id;
  const title = curated ? suggestion.evaluated.recipe.title : suggestion.title;
  const imageSrc = curated ? suggestion.evaluated.recipe.image : suggestion.kind === "online" ? suggestion.image : "";
  const ingredients = curated
    ? suggestion.evaluated.recipe.ingredients.map((ing) => ing.display)
    : suggestion.ingredients;
  const steps = curated ? suggestion.evaluated.recipe.steps : suggestion.steps;
  const badges: ReactNode = curated ? (
    <>
      <span className="mike-recipe-meal-badge">
        <MealIcon meal={suggestion.evaluated.recipe.meal} size={14} />
        <span>{labelMeal(suggestion.evaluated.recipe.meal)}</span>
      </span>
      <span className="mike-recipe-time">{suggestion.evaluated.recipe.prepMinutes} min</span>
    </>
  ) : suggestion.kind === "online" ? (
    <>
      <span className="mike-recipe-meal-badge">Web recipe</span>
      {(suggestion.area || suggestion.category || suggestion.prepMinutes) ? (
        <span className="mike-recipe-time">
          {[
            suggestion.area,
            suggestion.category,
            suggestion.prepMinutes != null ? `${suggestion.prepMinutes} min total` : null,
          ].filter(Boolean).join(" · ")}
        </span>
      ) : null}
    </>
  ) : null;

  return (
    <article
      className={`card mike-suggestion-card${featured ? " is-featured" : ""}${expanded ? " is-expanded" : ""}${ai ? " mike-suggestion-card--ai" : ""}`}
      data-testid={curated ? `curated-recipe-${id}` : ai ? `ai-recipe-${id}` : `online-recipe-${id}`}
    >
      <button
        type="button"
        className="mike-suggestion-trigger"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        {ai ? (
          <span className="mike-ai-recipe-banner">
            <span className="mike-ai-recipe-label">Mike's idea</span>
            <span className="mike-ai-recipe-time">{suggestion.prepMinutes} min</span>
          </span>
        ) : (
          <RecipeMedia src={imageSrc} alt={title} badges={badges} />
        )}
        <span className="mike-suggestion-body">
          {featured ? <span className="mike-pick">Mike’s pick</span> : null}
          {curated && suggestion.evaluated.matchedFocus.length > 0 ? (
            <span className="mike-recipe-meta-row">
              <span className="mike-recipe-boost-badge">
                Boosts {suggestion.evaluated.matchedFocus.slice(0, 2).map(shortNutrientLabel).join(" & ")}
              </span>
            </span>
          ) : null}
          <span className="mike-recipe-title-row">
            <span role="heading" aria-level={4} className="mike-recipe-name">{title}</span>
            <span className={`mike-chevron${expanded ? "" : " is-collapsed"}`} aria-hidden="true">
              ⌃
            </span>
          </span>
          {curated ? (
            <>
              <span className="mike-recipe-macros">
                <span>{suggestion.evaluated.kcal} kcal</span>
                <span aria-hidden="true">·</span>
                <span>{suggestion.evaluated.protein} g protein</span>
                <span aria-hidden="true">·</span>
                <span>{suggestion.evaluated.fiber} g fiber</span>
              </span>
              {suggestion.evaluated.highlights.length > 0 ? (
                <span className="mike-recipe-micros" aria-label="Standout nutrients">
                  {suggestion.evaluated.highlights.map((h) => (
                    <span key={h.id} className="mike-recipe-micro-tag">
                      {shortNutrientLabel(h.id)} {h.pctOfReference}%
                    </span>
                  ))}
                </span>
              ) : null}
            </>
          ) : suggestion.kind === "online" && suggestion.estimatedCalories != null ? (
            // A web source's own estimate — never presented as USDA nutrition.
            <span className="mike-recipe-macros">
              <span>≈ {suggestion.estimatedCalories} kcal per serving</span>
              <span aria-hidden="true">·</span>
              <span>source estimate</span>
            </span>
          ) : null}
        </span>
      </button>
      {expanded ? (
        <div className="mike-recipe-details">
          <div className="mike-recipe-block">
            <h5 className="mike-recipe-subheading">Ingredients</h5>
            <ul className="mike-recipe-ingredients">
              {ingredients.map((ing, idx) => (
                <li key={`${idx}-${ing}`}>{ing}</li>
              ))}
            </ul>
          </div>
          <div className="mike-recipe-block">
            <h5 className="mike-recipe-subheading">{curated ? "How to make it" : "Cooking steps"}</h5>
            <ol className="mike-recipe-steps">
              {steps.map((step, idx) => (
                <li key={`${idx}-${step}`}>{step}</li>
              ))}
            </ol>
          </div>
          {suggestion.kind === "online" ? (
            <p className="mike-recipe-footnote">
              {suggestion.sourceName}
              {suggestion.estimatedCalories != null
                ? " · source estimate per serving"
                : " · calorie estimate unavailable"}
            </p>
          ) : null}
          {curated ? (
            <div className="mike-recipe-actions">
              <Button
                variant={justLogged ? "secondary" : "primary"}
                data-testid={`suggestion-log-${id}`}
                onClick={() => onLog(suggestion.evaluated)}
              >
                {justLogged
                  ? `Logged to ${labelMeal(suggestion.evaluated.recipe.meal)} · Log again`
                  : `Log meal to ${labelMeal(suggestion.evaluated.recipe.meal)}`}
              </Button>
            </div>
          ) : (
            <div className="mike-recipe-actions">
              <button
                type="button"
                className="mike-recipe-find"
                data-testid={`suggestion-find-${id}`}
                onClick={() => onFindInDiary(primaryIngredientOf(ingredients))}
              >
                Find ingredients in Diary
              </button>
              {suggestion.kind === "online" && suggestion.sourceUrl ? (
                <a
                  className="mike-recipe-source"
                  href={suggestion.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View source recipe <span aria-hidden="true">↗</span>
                </a>
              ) : null}
              {ai ? (
                <p className="mike-ai-recipe-footnote">
                  Search ingredients in Diary to log exact USDA nutrition.
                </p>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </article>
  );
}

function AskMikeRecipesPanel({
  diet,
  exclusions,
  profile,
  getChatContext,
  onLogRecipe,
}: {
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
  profile: NutritionProfile;
  getChatContext: () => MikeChatContext;
  onLogRecipe: (item: EvaluatedMealRecipe) => void;
}) {
  const { dispatch } = useAppState();
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingRecipes, setLoadingRecipes] = useState(false);
  const [thoughts, setThoughts] = useState<string[]>([]);
  const lookingForId = useId();
  const [lookingFor, setLookingFor] = useState("anything");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // One set per chat turn: a "Logged" state must never leak into another turn.
  const [loggedIds, setLoggedIds] = useState<Set<string>>(() => new Set());
  const abortRef = useRef<AbortController | null>(null);
  const aliveRef = useRef(true);
  const threadRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [messages, busy]);

  const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const runQuery = (raw: string) => {
    const prompt = raw.trim();
    if (!prompt) return;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setThoughts([]);
    setInput("");
    setMessages((prev) => [...prev, { id: nextId("u"), role: "user", text: prompt }]);

    // Recent turns supply context for follow-up questions.
    const history: AppleIntelligenceHistoryTurn[] = messages
      .slice(-12)
      .map((message) => ({ role: message.role, text: message.text }));

    setLoadingRecipes(isMikeRecipeRequest(prompt, history, lookingFor));
    const context = getChatContext();
    const previousRecipeIds = messages.flatMap(({ suggestions }) => (suggestions ?? []).map((suggestion) =>
      suggestion.kind === "curated" ? suggestion.evaluated.recipe.id : suggestion.id,
    ));
    askMike({
      prompt,
      diet,
      exclusions,
      profile,
      focusNutrients: context.lowNutrients,
      history,
      previousRecipeIds,
      signal: controller.signal,
      context,
      lookingFor,
      onThought: (thought) => {
        if (aliveRef.current && !controller.signal.aborted && abortRef.current === controller) {
          setThoughts((current) => [...current, thought]);
        }
      },
    })
      .then((reply) => {
        if (!aliveRef.current || controller.signal.aborted) return;
        setMessages((prev) => [
          ...prev,
          { id: nextId("m"), role: "mike", text: reply.reply, suggestions: reply.suggestions, thoughts: reply.thoughts, thinkingMs: reply.thinkingMs },
        ]);
        trackEvent("recipe_assistant_asked", {
          used_apple_intelligence: Boolean(reply.usedAppleIntelligence),
          searched_online: reply.searchedOnline,
          suggestion_count: reply.suggestions.length,
          diet,
        });
      })
      .catch((err: unknown) => {
        if (!aliveRef.current || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setMessages((prev) => [
          ...prev,
          {
            id: nextId("e"),
            role: "mike",
            text: "I couldn't finish that reply. Try again.",
          },
        ]);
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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    runQuery(input);
  };

  /** Stop an in-flight search immediately and hand the composer back. */
  const cancelQuery = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setLoadingRecipes(false);
    setThoughts([]);
  };

  const clearConversation = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setLoadingRecipes(false);
    setMessages([]);
    setInput("");
    setExpandedId(null);
    setLoggedIds(new Set());
  };

  const latestRecipeReply = messages[messages.length - 1]?.role === "mike" ? messages[messages.length - 1] : undefined;
  const visibleSuggestions =
    latestRecipeReply?.suggestions?.filter((suggestion) => {
      if (!recipeMatchesLookingFor(suggestion, lookingFor)) return false;
      if (suggestion.kind === "curated") {
        return matchesRecipePreferences(suggestion.evaluated.recipe, diet, exclusions);
      }
      return onlineRecipeMatchesPreferences(
        suggestion.title,
        suggestion.kind === "online" ? suggestion.category : (suggestion.mealSlot ?? "Recipe"),
        suggestion.ingredients,
        diet,
        exclusions,
        suggestion.steps,
      );
    }) ?? [];

  return (
    <section className="card mike-ask-card" data-testid="ask-mike-recipes" aria-labelledby="mike-ask-heading">
      <div className="mike-ask-head">
        <span className="mike-ask-mascot" aria-hidden="true">
          <MikeMascot size={38} variant="stage" pose="smile" />
        </span>
        <h3 id="mike-ask-heading" className="mike-ask-title">Talk to Mike</h3>
        {messages.length > 0 ? (
          <button type="button" className="mike-ask-clear" onClick={clearConversation}>Clear chat</button>
        ) : null}
      </div>

      <div className="mike-ask-looking-for">
        <label htmlFor={lookingForId}>What are you looking for?</label>
        <MikeSelect
          id={lookingForId}
          testId="eat-better-looking-for"
          ariaLabel="What are you looking for?"
          value={lookingFor}
          onChange={setLookingFor}
          options={[
            { value: "anything", label: "Anything" },
            { value: "breakfast", label: "Breakfast" },
            { value: "lunch", label: "Lunch" },
            { value: "dinner", label: "Dinner" },
            { value: "snack", label: "Snack" },
            { value: "high protein", label: "High protein" },
            { value: "quick & easy", label: "Quick & easy" },
            { value: "vitamin boost", label: "Vitamin boost" },
          ]}
        />
      </div>

      <div ref={threadRef} className="mike-ask-thread" role="log" aria-label="Conversation with Mike">
        <div className="mike-ask-msg mike-ask-msg--mike">
          <div className="mike-ask-bubble">Hi, I’m Mike. Want to check your diary or find something to cook?</div>
        </div>
        {messages.map((message) => (
          <div key={message.id} className={`mike-ask-msg mike-ask-msg--${message.role}`}>
            {message.thoughts?.length ? (
              <details
                className="mike-thoughts-details"
                onToggle={(event) => {
                  if (event.currentTarget.open && threadRef.current) {
                    const thread = threadRef.current;
                    requestAnimationFrame(() => {
                      thread.scrollTop = thread.scrollHeight;
                    });
                  }
                }}
              >
                <summary data-testid="mike-thoughts-toggle">
                  {message.thinkingMs != null
                    ? message.thinkingMs < 100
                      ? "Thought for <0.1s"
                      : `Thought for ${(message.thinkingMs / 1000).toFixed(1)}s`
                    : "Mike’s thoughts"}
                </summary>
                <ThoughtList thoughts={message.thoughts} />
              </details>
            ) : null}
            <div className="mike-ask-bubble">
              <span className="sr-only">{message.role === "mike" ? "Mike: " : "You: "}</span>
              {message.text}
            </div>
          </div>
        ))}
      </div>


      {busy ? (
        <div className="mike-ask-thinking">
          <div className="mike-ask-loading">
            <span className="mike-loading-indicator" aria-hidden="true" />
            <strong>Thinking</strong>
            <button type="button" className="mike-ask-cancel" data-testid="ask-mike-cancel" onClick={cancelQuery}>Stop</button>
          </div>
          <ThoughtList thoughts={thoughts} live />
        </div>
      ) : null}

      <form className="mike-ask-form" onSubmit={handleSubmit}>
        <textarea
          aria-label="Talk to Mike"
          className="mike-ask-input"
          placeholder="Talk to Mike about meals, nutrition, or recipes…"
          value={input}
          rows={2}
          enterKeyHint="send"
          maxLength={600}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            runQuery(input);
          }}
        />
        <button type="submit" className="mike-ask-submit" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>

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
      ) : latestRecipeReply && visibleSuggestions.length > 0 ? (
        <div key={latestRecipeReply.id} className="mike-ask-suggestions" aria-label="Matching meal ideas">
          {visibleSuggestions.map((suggestion, index) => {
            const suggestionId = suggestion.kind === "curated" ? suggestion.evaluated.recipe.id : suggestion.id;
            const expandKey = `${latestRecipeReply.id}:${suggestionId}`;
            return (
              <RecipeSuggestionCard
                key={expandKey}
                suggestion={suggestion}
                featured={index === 0}
                expanded={expandedId === expandKey}
                justLogged={loggedIds.has(expandKey)}
                onToggle={() => setExpandedId(expandedId === expandKey ? null : expandKey)}
                onLog={(item) => {
                  onLogRecipe(item);
                  setLoggedIds((prev) => new Set(prev).add(expandKey));
                }}
                onFindInDiary={(query) => {
                  dispatch({ type: "openSearch" });
                  dispatch({ type: "setSearchQuery", query });
                }}
              />
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function ThoughtList({ thoughts, live = false }: { thoughts: string[]; live?: boolean }) {
  return (
    <ul className="mike-thought-list" aria-live={live ? "polite" : undefined} aria-relevant={live ? "additions" : undefined}>
      {thoughts.map((thought, index) => <li key={`${index}:${thought}`}>{thought}</li>)}
    </ul>
  );
}

export function MealIdeasSection({
  profile,
  getChatContext,
}: {
  profile: NutritionProfile;
  getChatContext: () => MikeChatContext;
}) {
  const { state, dispatch } = useAppState();
  const logRecipe = (item: EvaluatedMealRecipe) => {
    const now = Date.now();
    const entries: DiaryEntry[] = [];
    item.recipe.ingredients.forEach((ing, idx) => {
      const food = FOOD_MAP[ing.foodId];
      if (!food) return;
      entries.push({
        id: `entry-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        date: state.selectedDate,
        foodId: food.id,
        grams: ing.grams,
        name: food.name,
        qualifier: food.qualifier,
        meal: item.recipe.meal,
        addedAt: now + idx,
      });
    });
    if (entries.length === 0) return;
    dispatch({ type: "saveEntries", entries });
    dispatch({
      type: "toast",
      toast: {
        kind: "success",
        message: `Logged ${item.recipe.title} to ${labelMeal(item.recipe.meal)}`,
        undoIds: entries.map((e) => e.id),
      },
    });
    trackEvent("recipe_meal_logged", {
      recipe_id: item.recipe.id,
      meal_slot: item.recipe.meal,
      diet: state.preferences.diet,
      ingredient_count: entries.length,
    });
  };

  return (
    <div className="mike-recipes-section" data-testid="meal-ideas-section">
      <AskMikeRecipesPanel
        diet={state.preferences.diet}
        exclusions={state.preferences.exclusions}
        profile={profile}
        getChatContext={getChatContext}
        onLogRecipe={logRecipe}
      />
    </div>
  );
}
