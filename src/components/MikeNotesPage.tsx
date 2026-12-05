import {
  useCallback,
  useEffect,
  
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { loadedCatalogFoods } from "../data/catalogAccess";
import type { AppleIntelligenceHistoryTurn } from "../lib/appleIntelligence";
import { getDayContextTags } from "../lib/bodyMetrics";
import { getDayCutoffHour, todayKey } from "../lib/dates";
import { customToFood, useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { askMike, type MikeChatContext } from "../lib/mikeChat";
import {
  appendMikeReply,
  appendUserLine,
  attachLogToLine,
  classifyNoteLine,
  formatNoteDateStamp,
  getDayNote,
  hasNoteContent,
  lastSevenDays,
  linkedLoggedEntryIds,
  loadNotesStore,
  markLogUndone,
  MIKE_NOTES_CLEARED_EVENT,
  mikeNotesGeneration,
  removeNoteEntry,
  resolveNoteFoodLine,
  saveNotesStore,
  updateUserLineText,
  type MikeNotesStore,
  type NoteLoggedItem,
  type NoteLogEntry,
  type NoteUserEntry,
} from "../lib/mikeNotes";
import { SpeechCaptureError, startSpeechCapture, type SpeechCaptureSession } from "../lib/nativeSpeech";
import { computeTotals } from "../lib/nutrition";
import { computeRecommendations } from "../lib/recommendations";
import type { DiaryEntry } from "../lib/storage";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import { MikeMascot } from "./motion/MikeMascot";
import { useReducedMotion } from "./motion/useReducedMotion";
import { NoteLoggedDropdown } from "./NoteLoggedDropdown";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { Icon } from "./ui/Icon";
import "../styles/mike-notes.css";
import "../styles/notes-row-motion.css";

/** About 30 words a second, as in the handoff. */
const STREAM_WORD_MS = 33;
/** A removal (Undo, delete, Remove food) waits for its 220 ms slide-and-collapse
 *  (notes-row-motion.css) before the diary and the note are written; the extra
 *  20 ms lets the transition finish first, so nothing jumps on commit. */
const LEAVE_COMMIT_MS = 240;
const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const PLACEHOLDER = "Type what you ate, or ask Mike anything";
/** Mike's cloud coach needs an account (guest access is off server-side), so a guest's question gets this instead. */
const GUEST_MIKE_REPLY = "Sign up for a free account to talk to me. You can still type what you ate and I'll log it.";

/** The day last viewed, so coming back from the portion editor lands on it.
 *  It belongs to one conversation: a wipe (leaving the Mike tab) forgets it. */
let lastPickedDate: string | null = null;
let lastPickedGeneration = 0;

function rememberPickedDate(dateKey: string | null): void {
  lastPickedDate = dateKey;
  lastPickedGeneration = mikeNotesGeneration();
}

/** Builds today's context for Ask Mike (and the weekly-plan chat). */
export function useMikeChatContext(weeklyPlanDay?: MikeChatContext["weeklyPlanDay"]): () => MikeChatContext {
  const { state } = useAppState();
  const { targets } = useNutritionProfile();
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

function weekdayLetter(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return WEEKDAY_LETTERS[new Date(y, (m ?? 1) - 1, d ?? 1, 12).getDay()] ?? "";
}

function dayNumber(dateKey: string): number {
  return Number(dateKey.slice(8, 10));
}

function newEntryId(index: number): string {
  return `note-e-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`;
}

function sumKcal(values: readonly (number | null)[]): number | null {
  if (values.length === 0 || values.some((value) => value == null)) return null;
  return Math.round(values.reduce<number>((sum, value) => sum + (value ?? 0), 0));
}

/** Seven chips, oldest first, ending today. */
function DayStrip({
  days,
  selected,
  store,
  onSelect,
}: {
  days: readonly string[];
  selected: string;
  store: MikeNotesStore;
  onSelect: (dateKey: string) => void;
}) {
  return (
    <div className="mike-note-strip" role="group" aria-label="Last 7 days" data-testid="note-day-strip">
      {days.map((key) => {
        const has = hasNoteContent(store.days[key]);
        const isSelected = key === selected;
        return (
          <button
            key={key}
            type="button"
            className={`mike-note-chip${isSelected ? " is-selected" : ""}${has ? " has-note" : ""}`}
            aria-pressed={isSelected}
            aria-label={`${weekdayLetter(key)}${dayNumber(key)}, ${formatNoteDateStamp(key)}${has ? ", has notes" : ""}`}
            data-testid={`note-day-${key}`}
            data-has-note={has ? "true" : "false"}
            onClick={() => onSelect(key)}
          >
            <span className="mike-note-chip-letter" aria-hidden="true">{weekdayLetter(key)}</span>
            <span className="mike-note-chip-num" aria-hidden="true">{dayNumber(key)}</span>
            <span className="mike-note-chip-dot" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/** One of the person's lines: plain editable text on the canvas. */
function NoteUserLine({
  entry,
  reading,
  onCommit,
  onEmptied,
  readOnly = false,
}: {
  entry: NoteUserEntry;
  reading: boolean;
  /** Guests can read their earlier lines but not edit them (owner, 2026-12-05). */
  readOnly?: boolean;
  onCommit: (text: string) => void;
  onEmptied: () => boolean;
}) {
  const [value, setValue] = useState(entry.text);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setValue(entry.text), [entry.text]);

  const finish = () => {
    const clean = value.trim();
    if (clean === entry.text.trim()) {
      setValue(entry.text);
      return;
    }
    if (!clean) {
      if (onEmptied()) setValue(entry.text);
      return;
    }
    onCommit(clean);
  };

  return (
    <div className="mike-note-row" data-testid="note-user-line">
      <div className="mike-note-grow" data-value={`${value} `}>
      <textarea
        ref={ref}
        className="mike-note-text mike-note-edit"
        rows={1}
        value={value}
        aria-label="Your note"
        readOnly={readOnly}
        onChange={(event) => setValue(event.target.value)}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setValue(entry.text);
            event.currentTarget.blur();
          }
        }}
      />
      </div>
      {reading ? (
        <span className="mike-note-pulse" role="status" aria-label="Mike is reading" data-testid="note-pulse">
          <span className="mike-note-pulse-dot" />
          <span className="mike-note-pulse-dot" />
          <span className="mike-note-pulse-dot" />
        </span>
      ) : null}
    </div>
  );
}

export function MikeNotesPage() {
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const isGuest = auth.status === "guest";
  const openAccount = useCallback((mode: "signup" | "signin") => {
    dispatch({ type: "navigate", view: "signin", signinMode: mode });
  }, [dispatch]);
  const { profile } = useNutritionProfile();
  const getChatContext = useMikeChatContext();
  const reduced = useReducedMotion();
  const storeRef = useRef<MikeNotesStore | null>(null);
  if (storeRef.current === null) storeRef.current = loadNotesStore();
  const store = storeRef.current;
  const [, setRevision] = useState(0);
  const [clock, setClock] = useState(0);
  const [picked, setPicked] = useState<string | null>(() => (lastPickedGeneration === mikeNotesGeneration() ? lastPickedDate : null));
  // The active-line draft is kept per day, so an earlier day opens on a clean line
  // and Today's unfinished text is still there when you come back.
  const [draftByDate, setDraftByDate] = useState<Record<string, string>>({});
  const [readingId, setReadingId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState<{ id: string; text: string } | null>(null);
  const [openLogs, setOpenLogs] = useState<ReadonlySet<string>>(() => new Set());
  const [appearId, setAppearId] = useState<string | null>(null);
  const [confirmLineId, setConfirmLineId] = useState<string | null>(null);
  // Note blocks (lines, logs) that are sliding out; their data is still in place
  // until the motion has finished.
  const [leavingIds, setLeavingIds] = useState<ReadonlySet<string>>(() => new Set());
  const leavingRef = useRef(new Map<string, { ids: string[]; timer: number; apply: () => void }>());
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const speechRef = useRef<SpeechCaptureSession | null>(null);
  const streamTimer = useRef<number | null>(null);
  const activeRef = useRef<HTMLTextAreaElement>(null);
  const dictationDateRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Re-read the cutoff-aware "today" when the app comes back to the foreground.
  void clock;
  const today = todayKey(getDayCutoffHour());
  const days = useMemo(() => lastSevenDays(today), [today]);
  const selected = picked && days.includes(picked) ? picked : today;
  const day = getDayNote(store, selected);
  const draft = draftByDate[selected] ?? "";
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const setDraftFor = useCallback((date: string, text: string) => {
    setDraftByDate((current) => {
      if ((current[date] ?? "") === text) return current;
      if (!text) {
        const { [date]: _removed, ...rest } = current;
        return rest;
      }
      return { ...current, [date]: text };
    });
  }, []);
  const diaryIds = useMemo(() => new Set(state.diary.map((entry) => entry.id)), [state.diary]);

  const commit = useCallback(() => {
    // A late callback from before a wipe holds the old document: it never writes it back.
    if (store !== storeRef.current) return;
    saveNotesStore(store);
    if (aliveRef.current) setRevision((value) => value + 1);
  }, [store]);

  /** Commits a pending removal: clears its motion state, then writes the data once. */
  const finishLeave = useCallback((key: string) => {
    const pending = leavingRef.current.get(key);
    if (!pending) return;
    leavingRef.current.delete(key);
    window.clearTimeout(pending.timer);
    setLeavingIds((current) => {
      const next = new Set(current);
      for (const id of pending.ids) next.delete(id);
      return next.size === current.size ? current : next;
    });
    pending.apply();
  }, []);

  /** Runs `apply` after the block slides out. A repeated tap on the same key is
   *  ignored; reduced motion applies at once, with no slide. */
  const leaveThen = useCallback((key: string, ids: readonly string[], apply: () => void) => {
    if (leavingRef.current.has(key)) return;
    if (reduced) {
      apply();
      return;
    }
    const timer = window.setTimeout(() => finishLeave(key), LEAVE_COMMIT_MS);
    leavingRef.current.set(key, { ids: [...ids], timer, apply });
    setLeavingIds((current) => new Set([...current, ...ids]));
  }, [finishLeave, reduced]);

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
      // Leaving the page never drops a removal: pending ones commit now, on their own dates.
      for (const key of [...leavingRef.current.keys()]) finishLeave(key);
    };
  }, [finishLeave]);

  // The conversation was wiped (the Mike tab was left): commit what is pending on
  // its own terms, then drop every in-memory copy of the old notes, so nothing
  // already on screen, in flight or waiting can write the old conversation back.
  useEffect(() => {
    const onCleared = () => {
      for (const key of [...leavingRef.current.keys()]) finishLeave(key);
      abortRef.current?.abort();
      abortRef.current = null;
      busyRef.current = false;
      if (streamTimer.current != null) window.clearInterval(streamTimer.current);
      streamTimer.current = null;
      void speechRef.current?.cancel();
      speechRef.current = null;
      storeRef.current = { version: 1, migratedChatHistory: true, days: {} };
      setDraftByDate({});
      setReadingId(null);
      setStreaming(null);
      setOpenLogs(new Set());
      setAppearId(null);
      setConfirmLineId(null);
      setListening(false);
      setSpeechError(null);
      setPicked(null);
      setRevision((value) => value + 1);
    };
    window.addEventListener(MIKE_NOTES_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(MIKE_NOTES_CLEARED_EVENT, onCleared);
  }, [finishLeave]);

  const selectDay = useCallback((dateKey: string) => {
    haptic("selection");
    rememberPickedDate(dateKey);
    setPicked(dateKey);
    // A page you come back to always starts with its drop-downs collapsed.
    setOpenLogs(new Set());
    setAppearId(null);
    setConfirmLineId(null);
  }, []);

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

  const addMikeReply = useCallback((date: string, text: string, replyToId: string, isClarification = false, needsAccount = false) => {
    const reply = appendMikeReply(store, date, text, { replyToId, isClarification, needsAccount });
    commit();
    streamReply(reply.id, text);
  }, [commit, store, streamReply]);

  const submitLine = useCallback(async (raw: string, date: string) => {
    const text = raw.trim();
    // Guests can't write to Mike at all (owner, 2026-12-05): no logging, no questions.
    if (!text || busyRef.current || isGuest) return;
    busyRef.current = true;
    const line = appendUserLine(store, date, text);
    setDraftFor(date, "");
    setReadingId(line.id);
    commit();
    const controller = new AbortController();
    abortRef.current = controller;
    const current = stateRef.current;
    try {
      const kind = classifyNoteLine(text, { customFoods: current.customFoods });
      const answerQuestion = async (questionText: string) => {
        if (isGuest) {
          // Talking to Mike needs an account: invite the guest instead of answering. Food they type still logs.
          addMikeReply(date, GUEST_MIKE_REPLY, line.id, false, true);
          return;
        }
        const context = getChatContext();
        const history: AppleIntelligenceHistoryTurn[] = getDayNote(store, date).entries
          .filter((entry) => entry.id !== line.id && (entry.kind === "user" || entry.kind === "mike"))
          .slice(-12)
          .map((entry) => ({
            role: entry.kind === "user" ? "user" as const : "mike" as const,
            text: (entry as NoteUserEntry).text,
          }));
        const reply = await askMike({
          prompt: questionText,
          diet: current.preferences.diet,
          exclusions: current.preferences.exclusions,
          profile,
          focusNutrients: context.lowNutrients,
          history,
          previousRecipeIds: [],
          previousSuggestions: [],
          signal: controller.signal,
          context,
        });
        if (controller.signal.aborted) return;
        addMikeReply(date, reply.reply, line.id);
      };
      if (kind.kind === "food") {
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
            portion: `${item.quantity} ${item.unit}`.trim(),
            kcal: item.calories == null ? null : Math.round(item.calories),
          }));
          const logEntry = attachLogToLine(store, date, line.id, {
            meal: resolved.mealSlot,
            totalKcal: sumKcal(items.map((item) => item.kcal)),
            entryIds: entries.map((entry) => entry.id),
            items,
          });
          if (aliveRef.current) {
            setOpenLogs((open) => new Set(open).add(logEntry.id));
            setAppearId(logEntry.id);
          }
          commit();
        } else {
          addMikeReply(date, resolved.followUp, line.id, true);
        }
        if (kind.question && !controller.signal.aborted) await answerQuestion(kind.question);
      } else if (kind.kind === "question") {
        await answerQuestion(text);
      } else {
        addMikeReply(date, kind.followUp, line.id, true);
      }
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
      addMikeReply(date, "I couldn't finish that reply. Try again.", line.id);
    } finally {
      // A wipe already reset the busy flag for whatever comes next; a late finish leaves it alone.
      if (abortRef.current === controller) {
        abortRef.current = null;
        busyRef.current = false;
        if (aliveRef.current) setReadingId(null);
      }
    }
  }, [addMikeReply, commit, dispatch, getChatContext, isGuest, profile, setDraftFor, store]);

  // A question handed over from elsewhere (the food scale guide, Quick Log's
  // "Ask Mike"): the notes page answers it on today's page.
  const pendingPrompt = state.mikeChatPrompt;
  useEffect(() => {
    if (!state.mikeChatOpen) return;
    dispatch({ type: "closeMikeChat" });
    if (!pendingPrompt) {
      activeRef.current?.focus();
      return;
    }
    dispatch({ type: "consumeMikeChatPrompt" });
    if (isGuest) return; // the sign-up card is the answer
    rememberPickedDate(null);
    setPicked(null);
    void submitLine(pendingPrompt, todayKey(getDayCutoffHour()));
  }, [dispatch, isGuest, pendingPrompt, state.mikeChatOpen, submitLine]);

  useEffect(() => {
    if (selected !== today) return;
    activeRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [day.entries.length, selected, today]);

  const toggleLog = useCallback((id: string) => {
    haptic("selection");
    setOpenLogs((open) => {
      const next = new Set(open);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setAppearId(null);
  }, []);

  const removeDiaryEntries = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    dispatch({ type: "toast", toast: { kind: "info", message: "", undoIds: [...ids] } });
    dispatch({ type: "undoToast" });
  }, [dispatch]);

  // Undo takes back the food this line added (its diary rows) and marks the log
  // undone. It does not restore anything that was already removed.
  const undoLog = useCallback((log: NoteLogEntry) => {
    const date = selected;
    haptic("light");
    leaveThen(`undo:${log.id}`, [log.id], () => {
      removeDiaryEntries(log.log.entryIds);
      markLogUndone(store, date, log.id);
      commit();
    });
  }, [commit, leaveThen, removeDiaryEntries, selected, store]);

  const editPortions = useCallback((log: NoteLogEntry, item: NoteLoggedItem) => {
    dispatch({
      type: "openPortion",
      target: { entryId: item.entryId, foodId: item.foodId, meal: log.log.meal },
    });
  }, [dispatch]);

  // Editing a line only changes its text: food it already logged is not re-logged.
  const commitEdit = useCallback((lineId: string, text: string) => {
    if (updateUserLineText(store, selected, lineId, text)) commit();
  }, [commit, selected, store]);

  const requestDelete = useCallback((lineId: string) => {
    const date = selected;
    if (linkedLoggedEntryIds(getDayNote(store, date), lineId).length > 0) {
      setConfirmLineId(lineId);
      return true;
    }
    leaveThen(`line:${lineId}`, [lineId], () => {
      removeNoteEntry(store, date, lineId);
      commit();
    });
    return false;
  }, [commit, leaveThen, selected, store]);

  // "Remove food" takes the line, its linked Logged blocks and their diary rows
  // out together. "Keep food" takes only the line; its Logged block stays.
  const resolveDelete = useCallback((lineId: string, removeFood: boolean) => {
    const date = selected;
    const day = getDayNote(store, date);
    const diaryRowIds = removeFood ? linkedLoggedEntryIds(day, lineId) : [];
    const linkedLogIds = removeFood
      ? day.entries
        .filter((entry): entry is NoteLogEntry => entry.kind === "log" && !entry.log.undone && entry.sourceLineId === lineId)
        .map((entry) => entry.id)
      : [];
    leaveThen(`line:${lineId}`, [lineId, ...linkedLogIds], () => {
      removeDiaryEntries(diaryRowIds);
      removeNoteEntry(store, date, lineId, removeFood);
      setConfirmLineId((current) => current === lineId ? null : current);
      commit();
    });
  }, [commit, leaveThen, removeDiaryEntries, selected, store]);

  const startDictation = useCallback(async () => {
    if (listening) return;
    setSpeechError(null);
    haptic("light");
    const dictationDate = selectedRef.current;
    const generation = mikeNotesGeneration();
    dictationDateRef.current = dictationDate;
    setListening(true);
    try {
      const session = await startSpeechCapture({
        onPartial: (transcript) => {
          if (aliveRef.current && generation === mikeNotesGeneration()) setDraftFor(dictationDate, transcript);
        },
        onError: (message) => {
          if (!aliveRef.current || generation !== mikeNotesGeneration()) return;
          setSpeechError(message);
          setListening(false);
        },
      });
      if (!aliveRef.current || generation !== mikeNotesGeneration()) {
        await session.cancel();
        return;
      }
      speechRef.current = session;
    } catch (error) {
      if (!aliveRef.current || generation !== mikeNotesGeneration()) return;
      setListening(false);
      setSpeechError(
        error instanceof SpeechCaptureError || error instanceof Error
          ? error.message
          : "Voice dictation isn’t available right now — type what you ate instead.",
      );
    }
  }, [listening, setDraftFor]);

  const stopDictation = useCallback(async () => {
    haptic("light");
    const active = speechRef.current;
    const stopGeneration = mikeNotesGeneration();
    speechRef.current = null;
    setListening(false);
    if (active) {
      try {
        const finalText = await active.stop();
        if (aliveRef.current && finalText.trim() && stopGeneration === mikeNotesGeneration()) setDraftFor(dictationDateRef.current ?? selectedRef.current, finalText.trim());
      } catch {
        // keep whatever the partial transcript already put in the line
      }
    }
    activeRef.current?.focus();
  }, [setDraftFor]);

  const onActiveKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitLine(draft, selected);
    }
  };

  return (
    <div className="mike-notes" data-testid="mike-notes-page">
      <DayStrip days={days} selected={selected} store={store} onSelect={selectDay} />
      <h2 className="mike-note-date" data-testid="note-date-stamp">{formatNoteDateStamp(selected)}</h2>

      {isGuest ? (
        <section className="mike-guest" data-testid="mike-guest-signup" aria-labelledby="mike-guest-title">
          <span className="mike-guest-mascot" aria-hidden="true"><MikeMascot size={64} pose="smile" /></span>
          <h3 id="mike-guest-title" className="mike-guest-title">Sign up to talk to Mike</h3>
          <p className="mike-guest-text">Create a free account to write to Mike. He logs what you ate and answers your questions.</p>
          <button type="button" className="mike-button mike-button-full" data-testid="mike-guest-signup-btn" onClick={() => openAccount("signup")}>
            Sign up
          </button>
          <button type="button" className="mike-guest-signin" data-testid="mike-guest-signin-btn" onClick={() => openAccount("signin")}>
            Already have an account? Sign in
          </button>
        </section>
      ) : null}

      <div className="mike-note-body" data-testid="note-body">
        {day.entries.map((entry) => {
          if (entry.kind === "user") {
            const leaving = leavingIds.has(entry.id);
            return (
              <div
                key={entry.id}
                className={`mike-note-motion${leaving ? " is-leaving" : ""}`}
                aria-hidden={leaving || undefined}
              >
                <div className="mike-note-motion-inner">
                  <NoteUserLine
                    entry={entry}
                    reading={readingId === entry.id}
                    readOnly={isGuest}
                    onCommit={(text) => commitEdit(entry.id, text)}
                    onEmptied={() => requestDelete(entry.id)}
                  />
                  {confirmLineId === entry.id ? (
                    <div className="mike-note-confirm" role="group" aria-label="Remove the logged food too?" data-testid="note-delete-confirm">
                      <p>Remove the logged food too?</p>
                      <div className="mike-note-confirm-actions">
                        <button type="button" disabled={leaving} onClick={() => resolveDelete(entry.id, true)}>Remove food</button>
                        <button type="button" disabled={leaving} onClick={() => resolveDelete(entry.id, false)}>Keep food</button>
                        <button type="button" disabled={leaving} onClick={() => setConfirmLineId(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          }
          if (entry.kind === "mike") {
            const text = streaming?.id === entry.id ? streaming.text : entry.text;
            return (
              <div
                key={entry.id}
                className="mike-note-row mike-note-mike"
                data-testid="note-mike-reply"
                data-clarification={entry.isClarification ? "true" : undefined}
                aria-busy={streaming?.id === entry.id || undefined}
              >
                <span className="mike-note-glyph" aria-hidden="true"><MikeMascot size={18} pose="smile" /></span>
                {entry.needsAccount && isGuest ? (
                  <div className="mike-note-account">
                    <p className="mike-note-text">{text}</p>
                    <div className="mike-note-account-actions">
                      <button type="button" className="mike-note-account-primary" data-testid="note-reply-signup" onClick={() => openAccount("signup")}>Sign up</button>
                      <button type="button" data-testid="note-reply-signin" onClick={() => openAccount("signin")}>Sign in</button>
                    </div>
                  </div>
                ) : (
                  <p className="mike-note-text">{text}</p>
                )}
              </div>
            );
          }
          if (entry.log.undone) return null;
          const items = entry.log.items.filter((item) => diaryIds.has(item.entryId));
          if (items.length === 0) return null;
          const leaving = leavingIds.has(entry.id);
          return (
            <NoteLoggedDropdown
              key={entry.id}
              log={entry.log}
              items={items}
              open={openLogs.has(entry.id)}
              appear={appearId === entry.id && !reduced && !leaving}
              leaving={leaving}
              onToggle={() => toggleLog(entry.id)}
              onEditPortions={(item) => editPortions(entry, item)}
              onUndo={() => undoLog(entry)}
            />
          );
        })}

        {isGuest ? null : (
          <>
        <div className={`mike-note-row mike-note-active${draft ? " has-text" : ""}`} data-testid="note-active-line">
          <span className="mike-note-caret" aria-hidden="true" />
          <div className="mike-note-grow" data-value={`${draft || PLACEHOLDER} `}>
          <textarea
            ref={activeRef}
            className="mike-note-text mike-note-input"
            rows={1}
            value={draft}
            placeholder={PLACEHOLDER}
            aria-label="Write a note to Mike"
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="on"
            onChange={(event) => {
              setDraftFor(selected, event.target.value);
              if (speechError) setSpeechError(null);
            }}
            onKeyDown={onActiveKeyDown}
          />
          </div>
          <button
            type="button"
            className={`mike-note-mic${listening ? " is-listening" : ""}`}
            aria-label={listening ? "Stop dictation" : "Dictate a note"}
            aria-pressed={listening}
            data-testid="note-mic"
            onClick={() => { void (listening ? stopDictation() : startDictation()); }}
          >
            <Icon name="mic" size={20} />
          </button>
        </div>
            {speechError ? <p className="mike-note-hint" role="status">{speechError}</p> : null}
          </>
        )}
      </div>
    </div>
  );
}
