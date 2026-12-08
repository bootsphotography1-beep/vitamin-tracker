import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { loadedCatalogFoods } from "../data/catalogAccess";
import type { AppleIntelligenceHistoryTurn } from "../lib/appleIntelligence";
import type { EvaluatedMealRecipe } from "../lib/mealRecipes";
import { getDayContextTags } from "../lib/bodyMetrics";
import { getDayCutoffHour, todayKey } from "../lib/dates";
import { customToFood, useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { askMike, type MikeChatContext } from "../lib/mikeChat";
import { suggestionPassesPreferences } from "../lib/mikeChatHistory";
import { gatePremiumFeature, recordSuccessfulFeatureUse } from "../lib/premiumGate";
import {
  appendMikeReply,
  appendUserLine,
  attachLogToLine,
  classifyNoteLine,
  clearDayNote,
  formatNoteDateStamp,
  getDayNote,
  hasNoteContent,
  lastSevenDays,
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
import { computeTotals } from "../lib/nutrition";
import { computeRecommendations } from "../lib/recommendations";
import type { DiaryEntry } from "../lib/storage";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { RecipeSuggestionCard, useLogRecipe } from "./MealIdeasSection";
import { useReducedMotion } from "./motion/useReducedMotion";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { selectDiaryTargets } from "./diaryNutrientPreviewModel";
import { Icon } from "./ui/Icon";
import "../styles/mike-chat.css";

/** About 30 words a second. */
const STREAM_WORD_MS = 33;
const PLACEHOLDER = "Message Mike";
const STARTERS = [
  "What should I eat now?",
  "How many calories do I have left?",
  "What am I low on today?",
] as const;

/** Builds today's context for Mike: what was eaten, the targets, what is low. */
export function useMikeChatContext(weeklyPlanDay?: MikeChatContext["weeklyPlanDay"]): () => MikeChatContext {
  const { state } = useAppState();
  const { profile, targets: personalized } = useNutritionProfile();
  // The same targets Today shows: personalised when the profile allows it,
  // else the general 2,000 kcal reference. Mike must know the calories left
  // even before someone fills in their profile (owner, 2026-12-07).
  const targets = useMemo(() => selectDiaryTargets(profile, personalized), [personalized, profile]);
  const getFood = useFoodResolver(state.customFoods);
  return useCallback((): MikeChatContext => {
    const today = todayKey();
    const todayEntries = state.diary.filter((entry) => entry.date === today);
    const recs = computeRecommendations(
      todayEntries,
      getFood,
      state.customFoods.map(customToFood),
      state.preferences.diet,
      state.preferences.exclusions,
    );
    return {
      foodNames: todayEntries.map((entry) => getFood(entry.foodId)?.name ?? entry.name),
      totals: computeTotals(todayEntries, getFood).totals,
      targets,
      lowNutrients: recs.additions.map((addition) => addition.focusNutrient),
      dayContext: getDayContextTags(today),
      weeklyPlanDay,
    };
  }, [getFood, state.customFoods, state.diary, state.preferences, targets, weeklyPlanDay]);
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

function dayLabel(dateKey: string, today: string): string {
  return dateKey === today ? "Today" : formatNoteDateStamp(dateKey);
}

function firstLine(store: MikeNotesStore, dateKey: string): string {
  const first = getDayNote(store, dateKey).entries.find((entry): entry is NoteUserEntry => entry.kind === "user");
  return first?.text ?? "Logged food";
}

function SendGlyph() {
  return (
    <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}

/** One line per logged food: "Grapes · 100 g · 69 kcal". */
function LoggedReceipt({
  log,
  items,
  onEdit,
  onUndo,
}: {
  log: NoteLogEntry;
  items: readonly NoteLoggedItem[];
  onEdit: (item: NoteLoggedItem) => void;
  onUndo: () => void;
}) {
  const summary = items
    .map((item) => [item.name.split(",")[0], item.portion, item.kcal == null ? null : `${item.kcal} kcal`].filter(Boolean).join(" · "))
    .join(", ");
  return (
    <div className="mc-receipt" data-testid="mc-receipt">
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
  const [, setRevision] = useState(0);
  const [clock, setClock] = useState(0);
  const [viewing, setViewing] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [thought, setThought] = useState<string | null>(null);
  const [streaming, setStreaming] = useState<{ id: string; text: string } | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, MikeRecipeSuggestion[]>>({});
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const [loggedCards, setLoggedCards] = useState<ReadonlySet<string>>(() => new Set());
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const speechRef = useRef<SpeechCaptureSession | null>(null);
  const streamTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  void clock;
  const today = todayKey(getDayCutoffHour());
  const days = useMemo(() => lastSevenDays(today), [today]);
  const selected = viewing && viewing !== today && days.includes(viewing) ? viewing : today;
  const isToday = selected === today;
  const day = getDayNote(store, selected);
  const diaryIds = useMemo(() => new Set(state.diary.map((entry) => entry.id)), [state.diary]);
  const pastDays = days.filter((key) => key !== today && hasNoteContent(store.days[key])).reverse();
  const { diet, exclusions } = state.preferences;

  const commit = useCallback(() => {
    if (store !== storeRef.current) return;
    saveNotesStore(store);
    if (aliveRef.current) setRevision((value) => value + 1);
  }, [store]);

  useEffect(() => {
    aliveRef.current = true;
    const refresh = () => setClock((value) => value + 1);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      aliveRef.current = false;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      abortRef.current?.abort();
      abortRef.current = null;
      if (streamTimer.current != null) window.clearInterval(streamTimer.current);
      void speechRef.current?.cancel();
      speechRef.current = null;
    };
  }, []);

  // Account deletion / sign-out wipes the notes store: drop the in-memory copy.
  useEffect(() => {
    const onCleared = () => {
      abortRef.current?.abort();
      abortRef.current = null;
      busyRef.current = false;
      storeRef.current = { version: 1, migratedChatHistory: true, days: {} };
      setSuggestions({});
      setStreaming(null);
      setBusy(false);
      setThought(null);
      setViewing(null);
      setRevision((value) => value + 1);
    };
    window.addEventListener(MIKE_NOTES_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(MIKE_NOTES_CLEARED_EVENT, onCleared);
  }, []);

  // The chat fills the scroller, so the composer rests at the bottom of the
  // screen even when the thread is short (and follows the keyboard).
  useLayoutEffect(() => {
    const page = pageRef.current;
    const viewport = page?.closest<HTMLElement>(".scroll-viewport");
    if (!page || !viewport) return;
    const fit = () => {
      const top = page.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
      page.style.setProperty("--mc-fill", `${Math.max(0, viewport.clientHeight - top)}px`);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => endRef.current?.scrollIntoView?.({ block: "end", behavior: reduced ? "auto" : "smooth" }));
  }, [reduced]);

  useEffect(() => {
    if (isToday) scrollToEnd();
  }, [day.entries.length, busy, isToday, scrollToEnd]);

  const streamReply = useCallback((entryId: string, text: string) => {
    if (streamTimer.current != null) window.clearInterval(streamTimer.current);
    const words = text.match(/\S+\s*/g) ?? [];
    if (reduced || words.length <= 1) {
      setStreaming(null);
      return;
    }
    let shown = 0;
    setStreaming({ id: entryId, text: "" });
    streamTimer.current = window.setInterval(() => {
      shown += 1;
      if (!aliveRef.current) return;
      if (shown >= words.length) {
        if (streamTimer.current != null) window.clearInterval(streamTimer.current);
        streamTimer.current = null;
        setStreaming(null);
        return;
      }
      setStreaming({ id: entryId, text: words.slice(0, shown).join("") });
    }, STREAM_WORD_MS);
  }, [reduced]);

  const addMikeReply = useCallback((date: string, text: string, replyToId: string, cards: MikeRecipeSuggestion[] = [], isClarification = false) => {
    const reply = appendMikeReply(store, date, text, { replyToId, isClarification });
    if (cards.length > 0) setSuggestions((current) => ({ ...current, [reply.id]: cards }));
    commit();
    streamReply(reply.id, text);
  }, [commit, store, streamReply]);

  const submitLine = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || busyRef.current) return;
    const date = todayKey(getDayCutoffHour());
    busyRef.current = true;
    setBusy(true);
    setViewing(null);
    setHistoryOpen(false);
    haptic("light");
    const line = appendUserLine(store, date, text);
    setDraft("");
    commit();
    const controller = new AbortController();
    abortRef.current = controller;
    const current = stateRef.current;
    const answer = async (questionText: string) => {
      // Only the AI answer path is gated; logging food by text stays free.
      const gate = premium
        ? await premium.checkFeatureAccess("ask_mike")
        : await gatePremiumFeature("ask_mike", { isPremium: false });
      if (controller.signal.aborted) return;
      if (!gate.allowed) {
        if (gate.webMessage) {
          addMikeReply(date, gate.webMessage, line.id, [], true);
        }
        return;
      }
      setThought("Thinking…");
      const context = getChatContext();
      const history: AppleIntelligenceHistoryTurn[] = getDayNote(store, date).entries
        .filter((entry) => entry.id !== line.id && (entry.kind === "user" || entry.kind === "mike"))
        .slice(-12)
        .map((entry) => ({
          role: entry.kind === "user" ? "user" as const : "mike" as const,
          text: (entry as NoteUserEntry).text,
        }));
      const previous = [...getDayNote(store, date).entries].reverse()
        .find((entry) => entry.kind === "mike" && suggestions[entry.id]?.length);
      const previousSuggestions = previous ? suggestions[previous.id] ?? [] : [];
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
        context,
        onThought: (next) => { if (aliveRef.current) setThought(next); },
      });
      if (controller.signal.aborted) return;
      // Count only after askMike succeeded (no exception, not aborted).
      if (premium) premium.recordFeatureUse("ask_mike");
      else recordSuccessfulFeatureUse("ask_mike");
      const cards = reply.suggestions.filter((suggestion) =>
        suggestionPassesPreferences(suggestion, current.preferences.diet, current.preferences.exclusions));
      addMikeReply(date, reply.reply, line.id, cards);
    };
    try {
      const kind = classifyNoteLine(text, { customFoods: current.customFoods });
      if (kind.kind === "food") {
        setThought("Looking that up…");
        const catalog = loadedCatalogFoods();
        const resolved = await resolveNoteFoodLine(kind.foodText ?? text, {
          customFoods: current.customFoods,
          ...(catalog ? { catalogFoods: catalog } : {}),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (resolved.kind === "logged") {
          const now = Date.now();
          const entries: DiaryEntry[] = resolved.items.map((item, index) => ({
            id: newEntryId(index),
            date,
            foodId: item.food!.id,
            grams: item.grams,
            name: item.food!.name,
            qualifier: item.food!.qualifier,
            meal: resolved.mealSlot,
            addedAt: now + index,
          }));
          dispatch({ type: "saveEntries", entries });
          haptic("success");
          const items: NoteLoggedItem[] = resolved.items.map((item, index) => ({
            entryId: entries[index].id,
            foodId: item.food!.id,
            name: item.food!.name,
            portion: portionText(item.quantity, item.unit),
            kcal: item.calories == null ? null : Math.round(item.calories),
          }));
          attachLogToLine(store, date, line.id, {
            meal: resolved.mealSlot,
            totalKcal: sumKcal(items.map((item) => item.kcal)),
            entryIds: entries.map((entry) => entry.id),
            items,
          });
          commit();
          if (kind.question && !controller.signal.aborted) await answer(kind.question);
        } else if (resolved.kind === "not_food") {
          // Nothing it matched shares a word with the line: it was chat.
          await answer(text);
        } else {
          addMikeReply(date, resolved.followUp, line.id, [], true);
        }
      } else if (kind.kind === "question") {
        await answer(text);
      } else {
        addMikeReply(date, kind.followUp, line.id, [], true);
      }
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
      addMikeReply(date, "I couldn't finish that reply. Try again.", line.id);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        busyRef.current = false;
        if (aliveRef.current) {
          setBusy(false);
          setThought(null);
        }
      }
    }
  }, [addMikeReply, commit, dispatch, getChatContext, premium, profile, store, suggestions]);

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

  const newChat = useCallback(() => {
    haptic("selection");
    abortRef.current?.abort();
    setViewing(null);
    setHistoryOpen(false);
    setSuggestions({});
    setExpandedCard(null);
    if (clearDayNote(store, today)) commit();
    inputRef.current?.focus();
  }, [commit, store, today]);

  const openDay = useCallback((dateKey: string) => {
    haptic("selection");
    setViewing(dateKey === today ? null : dateKey);
    setHistoryOpen(false);
  }, [today]);

  const undoLog = useCallback((log: NoteLogEntry) => {
    haptic("light");
    if (log.log.entryIds.length > 0) {
      dispatch({ type: "toast", toast: { kind: "info", message: "", undoIds: [...log.log.entryIds] } });
      dispatch({ type: "undoToast" });
    }
    markLogUndone(store, selected, log.id);
    commit();
  }, [commit, dispatch, selected, store]);

  const editPortion = useCallback((log: NoteLogEntry, item: NoteLoggedItem) => {
    dispatch({ type: "openPortion", target: { entryId: item.entryId, foodId: item.foodId, meal: log.log.meal } });
  }, [dispatch]);

  const logCard = useCallback((item: EvaluatedMealRecipe, key: string) => {
    const ids = logRecipe(item, today);
    if (ids.length > 0) {
      haptic("success");
      setLoggedCards((current) => new Set(current).add(key));
    }
  }, [logRecipe, today]);

  const findInDiary = useCallback((query: string) => {
    dispatch({ type: "openSearch" });
    dispatch({ type: "setSearchQuery", query });
  }, [dispatch]);

  const startDictation = useCallback(async () => {
    if (listening) return;
    setSpeechError(null);
    haptic("light");
    setListening(true);
    try {
      const session = await startSpeechCapture({
        onPartial: (transcript) => { if (aliveRef.current) setDraft(transcript); },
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
        if (aliveRef.current && finalText.trim()) setDraft(finalText.trim());
      } catch {
        // keep the partial transcript
      }
    }
    inputRef.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitLine(draft);
    }
  };

  const visibleEntries = day.entries.filter((entry) =>
    entry.kind !== "log" || (!entry.log.undone && entry.log.items.some((item) => diaryIds.has(item.entryId))));
  const empty = visibleEntries.length === 0;
  const canSend = draft.trim().length > 0 && !busy;

  return (
    <div ref={pageRef} className="mc-page" data-testid="mike-chat-page">
      <div className="mc-toolbar">
        <button
          type="button"
          className="mc-icon-btn"
          aria-label="Chat history"
          aria-expanded={historyOpen}
          data-testid="mc-history-btn"
          onClick={() => { haptic("selection"); setHistoryOpen((open) => !open); }}
        >
          <Icon name="history" size={20} />
        </button>
        <p className="mc-toolbar-title">{isToday ? "Nutrition coach" : dayLabel(selected, today)}</p>
        <button type="button" className="mc-icon-btn" aria-label="New chat" data-testid="mc-new-chat" onClick={newChat}>
          <Icon name="edit" size={20} />
        </button>
      </div>

      {historyOpen ? (
        <nav className="mc-history" aria-label="Recent chats" data-testid="mc-history">
          <button type="button" className={`mc-history-row${isToday ? " is-current" : ""}`} onClick={() => openDay(today)}>
            <span className="mc-history-day">Today</span>
            <span className="mc-history-preview">{hasNoteContent(store.days[today]) ? firstLine(store, today) : "New chat"}</span>
          </button>
          {pastDays.map((key) => (
            <button
              key={key}
              type="button"
              className={`mc-history-row${selected === key ? " is-current" : ""}`}
              data-testid={`mc-history-${key}`}
              onClick={() => openDay(key)}
            >
              <span className="mc-history-day">{dayLabel(key, today)}</span>
              <span className="mc-history-preview">{firstLine(store, key)}</span>
            </button>
          ))}
          {pastDays.length === 0 ? <p className="mc-history-empty">Chats from the last 7 days show here.</p> : null}
        </nav>
      ) : null}


      <div className="mc-thread" data-testid="mc-thread" aria-live="polite">
        {empty && isToday ? (
          <div className="mc-empty" data-testid="mc-empty">
            <p className="mc-empty-title">What’s on your plate?</p>
            <p className="mc-empty-text">Ask me anything about food, or tell me what you ate and I’ll log it.</p>
            <div className="mc-starters">
              {STARTERS.map((starter) => (
                <button key={starter} type="button" className="mc-starter" onClick={() => void submitLine(starter)}>{starter}</button>
              ))}
            </div>
          </div>
        ) : null}

        {visibleEntries.map((entry) => {
          if (entry.kind === "user") {
            return (
              <div key={entry.id} className="mc-user" data-testid="mc-user-message">
                <p className="mc-user-bubble">{entry.text}</p>
              </div>
            );
          }
          if (entry.kind === "mike") {
            const text = streaming?.id === entry.id ? streaming.text : entry.text;
            const cards = (suggestions[entry.id] ?? []).filter((card) => suggestionPassesPreferences(card, diet, exclusions));
            const done = streaming?.id !== entry.id;
            return (
              <div key={entry.id} className="mc-mike" data-testid="mc-mike-message" aria-busy={!done || undefined}>
                <p className="mc-mike-text">{text}</p>
                {done && cards.length > 0 ? (
                  <div className="mc-cards">
                    {cards.map((card, index) => {
                      const key = `${entry.id}:${card.kind === "curated" ? card.evaluated.recipe.id : card.id}`;
                      return (
                        <RecipeSuggestionCard
                          key={key}
                          suggestion={card}
                          profile={profile}
                          expanded={expandedCard === key}
                          justLogged={loggedCards.has(key)}
                          featured={index === 0}
                          onToggle={() => setExpandedCard((open) => open === key ? null : key)}
                          onLog={(item) => logCard(item, key)}
                          onFindInDiary={findInDiary}
                        />
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          }
          const items = entry.log.items.filter((item) => diaryIds.has(item.entryId));
          return (
            <LoggedReceipt
              key={entry.id}
              log={entry}
              items={items}
              onEdit={(item) => editPortion(entry, item)}
              onUndo={() => undoLog(entry)}
            />
          );
        })}

        {busy && isToday ? (
          <div className="mc-thinking" role="status" data-testid="mc-thinking">
            <span className="mc-thinking-dots" aria-hidden="true"><span /><span /><span /></span>
            <span>{thought ?? "Thinking…"}</span>
          </div>
        ) : null}
        <div ref={endRef} className="mc-end" />
      </div>

        <div className="mc-composer-wrap">
          {!isToday ? (
            <button type="button" className="mc-back-today" onClick={() => openDay(today)}>Back to today’s chat</button>
          ) : null}
          {speechError ? <p className="mc-hint" role="status">{speechError}</p> : null}
          <div className={`mc-composer${listening ? " is-listening" : ""}`}>
            <button type="button" className="mc-plus" aria-label="Add food" data-testid="mc-add-food" onClick={() => dispatch({ type: "openQuickLog" })}>
              <Icon name="plus" size={20} />
            </button>
            <div className="mc-grow" data-value={`${draft || PLACEHOLDER} `}>
              <textarea
                ref={inputRef}
                className="mc-input"
                rows={1}
                value={draft}
                placeholder={PLACEHOLDER}
                aria-label="Message Mike"
                enterKeyHint="send"
                autoComplete="off"
                autoCorrect="on"
                data-testid="mc-input"
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (speechError) setSpeechError(null);
                }}
                onKeyDown={onKeyDown}
              />
            </div>
            {draft.trim() ? null : (
              <button
                type="button"
                className={`mc-mic${listening ? " is-listening" : ""}`}
                aria-label={listening ? "Stop dictation" : "Dictate"}
                aria-pressed={listening}
                data-testid="mc-mic"
                onClick={() => { void (listening ? stopDictation() : startDictation()); }}
              >
                <Icon name="mic" size={20} />
              </button>
            )}
            <button
              type="button"
              className="mc-send"
              aria-label="Send"
              disabled={!canSend}
              data-testid="mc-send"
              onClick={() => void submitLine(draft)}
            >
              <SendGlyph />
            </button>
          </div>
        </div>
    </div>
  );
}
