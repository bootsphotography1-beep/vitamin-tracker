import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { trackEvent } from "../../lib/analytics";
import { NUTRIENT_MAP } from "../../data/nutrients";
import type { AppleIntelligenceHistoryTurn } from "../../lib/appleIntelligence";
import { getDayCutoffHour, todayKey } from "../../lib/dates";
import { customToFood, useFoodResolver } from "../../lib/foods";
import { askMike } from "../../lib/mikeChat";
import {
  contextMessages,
  currentChatEpoch,
  isChatEpochStale,
  isChatExpired,
  lastMessageAt,
  msUntilChatExpiry,
  nextChatEpoch,
} from "../../lib/mikeChatSession";
import { aiRoute } from "../../lib/mikeRecipeAssistant";
import { computeTotals, percentOfDailyValue, type MealSlot, type NutrientTotal } from "../../lib/nutrition";
import { ideaHeading, servingText } from "../../lib/planCopy";
import { computeRecommendations, type FoodAddition, type FoodSwap } from "../../lib/recommendations";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { useAppState, type PortionTarget } from "../../state/AppStateContext";
import { useAuthOptional } from "../../state/AuthContext";
import { usePremiumOptional } from "../../state/PremiumContext";
import { useRemindersOptional } from "../../state/ReminderContext";
import { gatePremiumFeature, recordSuccessfulFeatureUse } from "../../lib/premiumGate";
import { useMikeChatContext } from "../MikeChatPage";
import { MikeMessageText } from "../MikeMessageText";
import { Icon } from "../ui/Icon";
import { thisPlace } from "../SyncStatus";
import { mealIdeasEnabled } from "../../lib/mikeFeatures";
import "../../styles/desktop-mike.css";

/* Desktop Mike (W-09): the recommendations page and the docked Ask Mike panel.
 * Reuses the existing engines: computeRecommendations (gaps and swaps),
 * computeTotals / percentOfDailyValue (day sums), askMike (chat) and the
 * reminder plan (meal ideas). Nothing here writes to the diary. "+ add"
 * only opens the existing portion editor with the food and grams filled in;
 * the person still confirms there. Every prop is optional so W-11 can route
 * these without wiring; tests pass stubs for `ask`, `online` and `cloudAvailable`. */

export interface MikeAnswer {
  reply: string;
  usedCloudAi?: boolean;
  usedAppleIntelligence?: boolean;
}

export type MikeAsk = (request: {
  prompt: string;
  history: readonly AppleIntelligenceHistoryTurn[];
  signal: AbortSignal;
}) => Promise<MikeAnswer>;

const OFFLINE_NOTE = "You’re offline. Ask Mike needs a connection. The gap list still works.";
/** Web says "this browser"; the iPhone/iPad app says "this app". */
function cloudUnavailableNote(): string {
  const where = thisPlace() === "this device" ? "in this app" : "in this browser";
  return `Cloud Ask Mike isn’t available ${where}: it isn’t set up here, or you need to sign in. Replies come from this device.`;
}
const REACH_ERROR = "Couldn’t reach Mike. Check your connection and try again.";
const HISTORY_TURNS = 16;

export interface DesktopMikePageProps {
  /** Opens a meal idea from the reminder plan. Default: the existing meal-idea route. */
  onOpenMealIdea?: (occurrenceKey: string) => void;
  /** Prefills the portion editor from a gap card. Default: opens the existing portion flow. Never logs. */
  onPrefillAdd?: (target: PortionTarget) => void;
  /** Overrides navigator.onLine (tests and previews). */
  online?: boolean;
}

export interface DesktopMikeContextProps {
  /** Replaces the cloud/local chat call. Default: the existing askMike. */
  ask?: MikeAsk;
  /** Overrides navigator.onLine (tests and previews). */
  online?: boolean;
  /** Overrides the cloud route check. Default: whether the existing cloud route is configured for this browser. */
  cloudAvailable?: boolean;
}

interface ThreadMessage {
  id: number;
  role: "user" | "mike";
  text: string;
  at: number;
  source?: "cloud" | "device";
}

/** Morning, afternoon, evening: which slot a gap-card portion is prefilled into. */
function mealForNow(date: Date = new Date()): MealSlot {
  const hour = date.getHours();
  if (hour < 11) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 21) return "dinner";
  return "snacks";
}

/** Unknown values show an em dash, never zero. */
function sumText(total: NutrientTotal | undefined): string {
  if (!total || total.sum == null) return "—";
  return total.sum.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function dvText(total: NutrientTotal | undefined): string {
  const pct = total ? percentOfDailyValue(total) : null;
  return pct == null ? "—" : `${pct.toLocaleString(undefined, { maximumFractionDigits: 0 })}%`;
}

function useOnline(override?: boolean): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    if (override !== undefined) return undefined;
    const update = () => setOnline(navigator.onLine !== false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [override]);
  return override ?? online;
}

/** Today's gaps and swaps from the existing recommendation engine. Local data only. */
function useTodayRecommendations() {
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const today = todayKey(getDayCutoffHour());
  const { diet, exclusions } = state.preferences;
  const entries = useMemo(() => state.diary.filter((entry) => entry.date === today), [state.diary, today]);
  const recs = useMemo(
    () => computeRecommendations(entries, getFood, state.customFoods.map(customToFood), diet, exclusions),
    [entries, getFood, state.customFoods, diet, exclusions],
  );
  const totals = useMemo(() => computeTotals(entries, getFood).totals, [entries, getFood]);
  return { entries, recs, totals };
}

function GapCard({
  addition,
  total,
  open,
  onToggle,
  onPrefill,
}: {
  addition: FoodAddition;
  total: NutrientTotal | undefined;
  open: boolean;
  onToggle: () => void;
  onPrefill: (addition: FoodAddition) => void;
}) {
  const id = addition.focusNutrient;
  const nutrient = NUTRIENT_MAP[id];
  const pct = total ? percentOfDailyValue(total) : null;
  const fill = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  const foodName = addition.food.qualifier ? `${addition.food.name}, ${addition.food.qualifier}` : addition.food.name;
  const why = `Day so far: ${sumText(total)} ${nutrient.unit} (${dvText(total)} of the daily value). `
    + `${foodName}, ${addition.servingLabel}, adds ${addition.contribution.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${nutrient.unit} `
    + `(${addition.contributionPct}% of the daily value). Daily values are general references, not your personal targets.`;
  const whyId = `dmk-why-${id}`;
  return (
    <li className="dmk-card" data-testid={`dmk-gap-${id}`}>
      <div className="dmk-card-head">
        <h3 className="dmk-card-name">{nutrient.label}</h3>
        <span className="dmk-meta">{dvText(total)} of daily value</span>
      </div>
      <div className="dmk-bar" aria-hidden="true">
        <div className="dmk-bar-fill" style={{ inlineSize: `${fill}%` }} />
      </div>
      <div className="dmk-try">
        <span className="dmk-try-label">Try:</span>
        <span className="dmk-chip">
          {`${foodName} · ${addition.grams} g`}
          <button
            type="button"
            className="dmk-add"
            aria-label={`Add ${foodName}, ${addition.grams} g, to a log. Opens the portion editor; nothing is logged yet.`}
            onClick={() => onPrefill(addition)}
          >
            <Icon name="plus" size={16} />
            <span>add</span>
          </button>
        </span>
      </div>
      <button
        type="button"
        className="dmk-why-toggle"
        aria-expanded={open}
        aria-controls={whyId}
        onClick={onToggle}
      >
        <span>Why this?</span>
        <Icon name="chevronDown" size={16} className={open ? "dmk-chevron is-open" : "dmk-chevron"} />
      </button>
      {open ? <p id={whyId} className="dmk-why">{why}</p> : null}
    </li>
  );
}

function SwapCard({ swap }: { swap: FoodSwap }) {
  return (
    <li className="dmk-card" data-testid="dmk-swap">
      <h3 className="dmk-card-name">{swap.title}</h3>
      <p className="dmk-body">{swap.rationale}</p>
    </li>
  );
}

export function DesktopMikePage({ onOpenMealIdea, onPrefillAdd, online }: DesktopMikePageProps = {}) {
  const { dispatch } = useAppState();
  const reminders = useRemindersOptional();
  const { entries, recs, totals } = useTodayRecommendations();
  const [openWhy, setOpenWhy] = useState<ReadonlySet<string>>(() => new Set());

  const toggleWhy = (id: string) => {
    setOpenWhy((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const prefill = useCallback((addition: FoodAddition) => {
    const target: PortionTarget = { foodId: addition.food.id, meal: mealForNow(), presetGrams: addition.grams };
    if (onPrefillAdd) onPrefillAdd(target);
    else dispatch({ type: "openPortion", target });
  }, [dispatch, onPrefillAdd]);

  const openIdea = (occurrenceKey: string) => {
    if (onOpenMealIdea) onOpenMealIdea(occurrenceKey);
    else dispatch({ type: "openMealIdea", occurrenceKey });
  };

  const isOnline = useOnline(online);
  const ideas = (reminders?.plan.opportunities ?? []).filter((o) => o.candidate !== null).slice(0, 3);
  const nothingLogged = entries.length === 0;
  const noGaps = !nothingLogged && recs.additions.length === 0 && recs.swaps.length === 0;

  return (
    <section className="dmk-page" aria-labelledby="dmk-page-title" data-testid="desktop-mike-page">
      <header className="dmk-head">
        <h1 id="dmk-page-title" className="dmk-title" tabIndex={-1}>Mike</h1>
        <p className="dmk-sub">Gaps in today’s log, measured against general daily values. Nothing is logged until you confirm it.</p>
        {!isOnline ? <p className="dmk-notice" role="status"><Icon name="offline" size={16} />Offline: gap suggestions still work from {thisPlace() === "this device" ? "this device’s" : "this browser’s"} data.</p> : null}
      </header>

      <section aria-labelledby="dmk-gaps-title" className="dmk-block">
        <h2 id="dmk-gaps-title" className="dmk-section-title">Gaps right now</h2>
        {nothingLogged ? (
          <p className="dmk-body" data-testid="dmk-empty-log">Log a food to see which nutrients are low today.</p>
        ) : noGaps ? (
          <p className="dmk-body" data-testid="dmk-no-gaps">No clear gaps today. A nutrient whose value is unknown is not counted as a gap.</p>
        ) : (
          <ul className="dmk-list">
            {recs.additions.map((addition) => (
              <GapCard
                key={addition.focusNutrient}
                addition={addition}
                total={totals[addition.focusNutrient]}
                open={openWhy.has(addition.focusNutrient)}
                onToggle={() => toggleWhy(addition.focusNutrient)}
                onPrefill={prefill}
              />
            ))}
            {recs.swaps.map((swap) => <SwapCard key={`${swap.from.id}-${swap.to.id}`} swap={swap} />)}
          </ul>
        )}
      </section>

      {mealIdeasEnabled() && ideas.length > 0 ? (
        <section aria-labelledby="dmk-ideas-title" className="dmk-block">
          <h2 id="dmk-ideas-title" className="dmk-section-title">Meal ideas</h2>
          <ul className="dmk-list">
            {ideas.map((opportunity) => (
              <li key={opportunity.occurrence.occurrenceKey} className="dmk-card">
                <div className="dmk-card-head">
                  <h3 className="dmk-card-name">{ideaHeading(opportunity)}</h3>
                  <span className="dmk-meta">{opportunity.occurrence.mealName}</span>
                </div>
                {opportunity.candidate ? <p className="dmk-body">{servingText(opportunity.candidate, true)}</p> : null}
                <div>
                  <button type="button" className="dmk-open" onClick={() => openIdea(opportunity.occurrence.occurrenceKey)}>
                    Open idea
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}

export function DesktopMikeContext({ ask, online, cloudAvailable }: DesktopMikeContextProps = {}) {
  const { state, dispatch } = useAppState();
  // Guests can't write to Mike (owner, 2026-12-05). Outside an AuthProvider (some tests) nothing is gated.
  const isGuest = useAuthOptional()?.status === "guest";
  // Null outside a PremiumProvider (standalone tests): the free fallback below
  // keeps the gate working without one.
  const premium = usePremiumOptional();
  const { profile } = useNutritionProfile();
  const getChatContext = useMikeChatContext();
  const isOnline = useOnline(online);
  const cloudReady = useMemo(() => (cloudAvailable !== undefined ? cloudAvailable : aiRoute() !== null), [cloudAvailable]);

  // The default ask is the existing chat. Tests and W-11 can pass a stub instead.
  const defaultAsk = useCallback<MikeAsk>(async ({ prompt, history, signal }) => {
    trackEvent("mike_message_sent", {
      route: "ask",
      characters_bucket: prompt.length < 20 ? "short" : prompt.length < 120 ? "medium" : "long",
      layout: "desktop",
    });
    const reply = await askMike({
      prompt,
      diet: state.preferences.diet,
      exclusions: state.preferences.exclusions,
      profile,
      context: getChatContext(),
      history,
      signal,
      conversation: true,
    });
    return { reply: reply.reply, usedCloudAi: reply.usedCloudAi, usedAppleIntelligence: reply.usedAppleIntelligence };
  }, [getChatContext, profile, state.preferences.diet, state.preferences.exclusions]);
  const askFn = ask ?? defaultAsk;

  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextId = useRef(1);
  const controller = useRef<AbortController | null>(null);
  const messagesRef = useRef(messages);
  const lastAtRef = useRef<number | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  /** End this thread. Nothing is deleted from the diary or saved history;
   *  only the in-memory thread is dropped and its in-flight reply is stopped. */
  const beginFreshThread = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    nextChatEpoch();
    messagesRef.current = [];
    lastAtRef.current = null;
    setMessages([]);
    setPending(false);
  }, []);

  const lastAt = useMemo(() => lastMessageAt(messages, (message) => message.at), [messages]);

  // Re-arm on every message: at the 30-minute boundary (inclusive) the thread ends.
  useEffect(() => {
    messagesRef.current = messages;
    lastAtRef.current = lastAt;
    const delay = msUntilChatExpiry(lastAt, Date.now());
    if (delay === null) return undefined;
    if (delay === 0) {
      beginFreshThread();
      return undefined;
    }
    const timer = window.setTimeout(() => {
      // Re-read the clock: a timer that fired a tick early ends nothing.
      if (isChatExpired(lastAtRef.current, Date.now())) beginFreshThread();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [lastAt, messages, beginFreshThread]);

  // A hidden tab cannot keep an expired thread when it is shown or focused again.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      if (isChatExpired(lastAtRef.current, Date.now())) beginFreshThread();
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [beginFreshThread]);

  const send = async () => {
    const prompt = draft.trim();
    if (!prompt || pending || !isOnline) return;
    // Last line of defence: a thread that expired without its timer firing
    // passes no old message (and no recipe card) to the new question.
    if (isChatExpired(lastMessageAt(messagesRef.current, (message) => message.at), Date.now())) beginFreshThread();
    const history: AppleIntelligenceHistoryTurn[] = contextMessages(
      messagesRef.current.slice(-HISTORY_TURNS),
      { at: (message) => message.at },
    ).map(({ role, text }) => ({ role, text }));
    const userTurn: ThreadMessage = { id: nextId.current++, role: "user", text: prompt, at: Date.now() };
    const abort = new AbortController();
    const epoch = currentChatEpoch();
    controller.current = abort;
    setMessages((current) => [...current, userTurn]);
    setDraft("");
    setError(null);
    setPending(true);
    try {
      // Gate the AI answer path only; the rest of the page stays free.
      const gate = premium
        ? await premium.checkFeatureAccess("ask_mike")
        : await gatePremiumFeature("ask_mike", { isPremium: false });
      if (abort.signal.aborted || isChatEpochStale(epoch)) return;
      if (!gate.allowed) {
        // Keep the composer's question and drop the optimistic bubble.
        if (isChatEpochStale(epoch)) return;
        setDraft(prompt);
        setMessages((current) => current.filter((m) => m.id !== userTurn.id));
        if (gate.webMessage) setError(gate.webMessage);
        return;
      }
      const answer = await askFn({ prompt, history, signal: abort.signal });
      if (abort.signal.aborted || isChatEpochStale(epoch)) return;
      // Count only after askFn succeeded (no exception, not aborted).
      if (premium) premium.recordFeatureUse("ask_mike");
      else recordSuccessfulFeatureUse("ask_mike");
      const text = answer.reply.trim();
      setMessages((current) => isChatEpochStale(epoch) ? current : [
        ...current,
        {
          id: nextId.current++,
          role: "mike",
          text: text || "Mike didn’t have an answer for that. Try asking another way.",
          at: Date.now(),
          source: answer.usedCloudAi ? "cloud" : "device",
        },
      ]);
    } catch {
      if (abort.signal.aborted || isChatEpochStale(epoch)) return;
      // Keep the question in the composer so it can be sent again.
      setDraft(prompt);
      setMessages((current) => current.filter((m) => m.id !== userTurn.id));
      setError(REACH_ERROR);
    } finally {
      if (controller.current === abort) controller.current = null;
      if (!abort.signal.aborted && !isChatEpochStale(epoch)) setPending(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const composerDisabled = !isOnline;
  const openAccount = (mode: "signup" | "signin") => dispatch({ type: "navigate", view: "signin", signinMode: mode });

  if (isGuest) {
    return (
      <aside className="dmk-context" aria-labelledby="dmk-ask-title" data-testid="desktop-mike-context">
        <h2 id="dmk-ask-title" className="dmk-section-title">Ask Mike</h2>
        <div className="dmk-guest" data-testid="dmk-guest-signup">
          <p className="dmk-body"><strong>Sign up to talk to Mike.</strong> Create a free account to write to Mike. He answers your questions about today’s log.</p>
          <button type="button" className="dmk-send" data-testid="dmk-guest-signup-btn" onClick={() => openAccount("signup")}>Sign up</button>
          <button type="button" className="dmk-guest-signin" data-testid="dmk-guest-signin-btn" onClick={() => openAccount("signin")}>Already have an account? Sign in</button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="dmk-context" aria-labelledby="dmk-ask-title" data-testid="desktop-mike-context">
      <h2 id="dmk-ask-title" className="dmk-section-title">Ask Mike</h2>
      {!isOnline ? (
        <p id="dmk-ask-note" className="dmk-notice" role="status"><Icon name="offline" size={16} />{OFFLINE_NOTE}</p>
      ) : !cloudReady ? (
        <p id="dmk-ask-note" className="dmk-notice"><Icon name="info" size={16} />{cloudUnavailableNote()}</p>
      ) : null}

      <div className="dmk-thread" role="log" aria-live="polite" aria-label="Ask Mike conversation" data-testid="dmk-thread">
        {messages.length === 0 ? (
          <p className="dmk-body dmk-muted">{mealIdeasEnabled()
            ? "Ask about today’s log, a nutrient, what to eat next, or anything else on your mind."
            : "Ask about today’s log, a nutrient, or anything else on your mind."}</p>
        ) : null}
        {messages.map((message) => (
          <div key={message.id} className={`dmk-bubble dmk-bubble--${message.role}`} data-role={message.role}>
            {message.role === "mike"
              ? <MikeMessageText text={message.text} className="dmk-bubble-text" />
              : <p className="dmk-bubble-text">{message.text}</p>}
            {message.role === "mike" ? (
              <span className="dmk-meta">{message.source === "cloud" ? "From cloud Mike" : "From this device"}</span>
            ) : null}
          </div>
        ))}
        {pending ? <p className="dmk-meta" role="status">Mike is thinking…</p> : null}
      </div>

      {error ? <p className="dmk-error" role="alert">{error}</p> : null}

      <form className="dmk-composer" onSubmit={onSubmit}>
        <label className="dmk-label" htmlFor="dmk-ask-input">Ask Mike</label>
        <textarea
          id="dmk-ask-input"
          className="dmk-input"
          rows={2}
          placeholder="Ask Mike anything…"
          value={draft}
          disabled={composerDisabled}
          aria-describedby={!isOnline ? "dmk-ask-note" : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="dmk-send" disabled={composerDisabled || pending || draft.trim() === ""}>
          Send <span aria-hidden="true" className="dmk-kbd">Enter</span>
        </button>
      </form>
    </aside>
  );
}
