import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFirstMeal } from "../state/useFirstMeal";
import { useFoodResolver } from "../lib/foods";
import { useMealContext } from "../lib/useMealContext";
import { canUndoReceipt, resolveSaveEvent, type SaveEvent } from "./saveConfirmationModel";
import "../styles/mike-daily-flow.css";
import {
  CommitGate,
  buildLogEntries,
  quickLogActionLabel,
  quickLogTabIsEmpty,
  resolveSelection,
} from "../lib/quickLog";

function newEntryId(index: number): string {
  return `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${index}`;
}

/** How long the save confirmation stays on screen before it hides itself. */
const CONFIRMATION_MS = 6000;

/** The undo affordance that follows a successful add.
 *
 *  The row is the compact save confirmation: it appears for every new
 *  durable save, says what was added, offers Undo for exactly the rows
 *  that save created, and can be dismissed on its own — dismissing hides
 *  the notice and keeps the food.
 *
 *  It hides itself after about six seconds, and the timer pauses while the
 *  row is hovered or focused, so a keyboard user is never rushed. Every
 *  save is a new event: the row replays for the next one.
 *
 *  A receipt from an EARLIER session is not a confirmation — it is the
 *  durable Undo for the meal that was logged then. It stays available as a
 *  quiet action, never as a stale "Added to …" banner. */
export function UndoRow() {
  const { state, dispatch } = useAppState();
  const firstMeal = useFirstMeal();
  const receipt = firstMeal.firstMeal?.receipt ?? null;
  const reward = state.logReward;

  const event = useMemo<SaveEvent | null>(
    () => resolveSaveEvent(reward, state.lastLog, receipt),
    [reward, state.lastLog, receipt],
  );

  const undoMeal = () => {
    const outcome = firstMeal.undo();
    if (outcome.error) dispatch({ type: "toast", toast: { kind: "error", message: outcome.error, sticky: true } });
  };

  if (event) {
    const entry = state.diary.find((candidate) => event.ids.includes(candidate.id));
    if (!entry || entry.date !== state.selectedDate || state.dismissedConfirmationId === event.id) return null;
    return (
      <SaveConfirmation
        key={event.id}
        event={event}
        savedAt={entry.addedAt}
        onUndo={event.kind === "first-meal" ? undoMeal : () => dispatch({ type: "undoLastLog" })}
      />
    );
  }

  // No confirmation is running: a receipt from an earlier session still
  // offers its durable Undo, as a quiet action and never as a banner.
  if (!canUndoReceipt(receipt, state.selectedDate, state.diary.map((entry) => entry.id))) return null;
  return (
    <div className="undo-row mike-confirm is-quiet" data-testid="undo-durable">
      <button type="button" className="undo-action" onClick={undoMeal}>
        Undo meal
      </button>
    </div>
  );
}

function SaveConfirmation({ event, savedAt, onUndo }: { event: SaveEvent; savedAt: number; onUndo: () => void }) {
  const { dispatch } = useAppState();
  const [enter] = useState(() => Date.now() - savedAt < 500);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const remaining = useRef(Math.max(0, Math.min(CONFIRMATION_MS, savedAt + CONFIRMATION_MS - Date.now())));
  const dismiss = useCallback(() => dispatch({ type: "dismissSaveConfirmation", id: event.id }), [dispatch, event.id]);

  useEffect(() => {
    if (paused) return;
    const startedAt = performance.now();
    const timer = window.setTimeout(dismiss, remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - startedAt));
    };
  }, [dismiss, paused]);

  if (remaining.current === 0) return null;
  return (
    <div
      className={enter ? "undo-row mike-confirm mike-enter" : "undo-row mike-confirm"}
      role="status"
      aria-live="polite"
      data-testid="undo-confirmation"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <p className="undo-text">{event.label}</p>
      <button type="button" className="undo-action" onClick={onUndo}>
        {event.undoLabel}
      </button>
      <button type="button" className="undo-dismiss" aria-label="Dismiss confirmation" onClick={dismiss}>
        <span aria-hidden="true">✕</span>
      </button>
    </div>
  );
}

/** The diary's dominant action: the largest single target on the screen and
 *  the closest one to the thumb. */
export function DiaryActions() {
  const { dispatch } = useAppState();
  const ctx = useMealContext();
  return (
    <>
      <UndoRow />
      <button
        type="button"
        className="sticky-action-main"
        data-testid="quick-log-open"
        onClick={() => dispatch({ type: "openQuickLog", meal: ctx.meal ?? undefined })}
      >
        {ctx.actionLabel}
      </button>
    </>
  );
}

/** The Quick Log commit bar: the selected food/portion/meal summary sits
 *  directly above the main action, and the action names the real target. */
export function QuickLogActions({ confirmed = false }: { confirmed?: boolean } = {}) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { quickLog, selectedDate } = state;
  const [busy, setBusy] = useState(false);
  const gate = useRef<CommitGate | null>(null);
  if (gate.current == null) gate.current = new CommitGate();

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
  // An empty visible tab is a dead end without the one large route out: the
  // dominant action becomes Search foods instead of a disabled commit.
  const tabEmpty = useMemo(
    () =>
      quickLogTabIsEmpty({
        tab: quickLog.tab,
        diary: state.diary,
        savedPortions: state.savedPortions,
        getFood,
        excludeDate: selectedDate,
        excludeMeal: quickLog.meal,
      }),
    [quickLog.tab, quickLog.meal, state.diary, state.savedPortions, selectedDate, getFood],
  );
  const action = tabEmpty
    ? { label: "Search foods", opensSearch: true, disabled: false, error: null }
    : quickLogActionLabel(quickLog.selection, resolved, quickLog.meal);

  // A rejected save must not leave the button dead: the reducer turns the
  // failure into a new sticky error toast, and that is the signal to reopen
  // the gate so the retained draft can be committed again.
  useEffect(() => {
    if (state.quickLog.open && state.toast?.kind === "error" && state.toast.sticky) {
      gate.current?.release();
      setBusy(false);
    }
  }, [state.toast, state.quickLog.open]);

  const commit = () => {
    if (action.opensSearch) {
      dispatch({ type: "openSearch" });
      return;
    }
    if (action.disabled || busy) return;
    if (!confirmed && quickLog.selection.kind === "meal" && selectedDate > quickLog.selection.date) {
      dispatch({ type: "reviewQuickLogMeal", reviewing: true });
      return;
    }
    // One-shot gate: a rapid double activation cannot log the same food twice.
    if (!gate.current!.enter()) return;
    setBusy(true);
    const result = buildLogEntries({
      selection: quickLog.selection,
      date: selectedDate,
      meal: quickLog.meal,
      now: Date.now(),
      makeId: newEntryId,
      diary: state.diary,
      savedPortions: state.savedPortions,
      getFood,
    });
    if (!result.ok) {
      dispatch({ type: "toast", toast: { kind: "error", message: result.error, sticky: true } });
      gate.current!.release();
      setBusy(false);
      return;
    }
    if (result.entries.length === 1) {
      dispatch({ type: "saveEntry", entry: result.entries[0] });
    } else {
      dispatch({ type: "saveEntries", entries: result.entries });
    }
    // The gate stays closed for this mount: the screen is about to close, and
    // a second activation in the same frame must not add a second copy.
  };

  return (
    <>
      {tabEmpty ? (
        <p className="sticky-action-summary">Nothing here yet · search to add a food</p>
      ) : action.error ? (
        <p className="sticky-action-error" role="alert">
          {action.error}
        </p>
      ) : confirmed ? null : resolved.summary ? (
        <p className="sticky-action-summary" data-testid="quick-log-summary">
          {resolved.summary}
        </p>
      ) : (
        <p className="sticky-action-summary">Find a food to get started</p>
      )}
      <button
        type="button"
        className={confirmed ? "mike-button mike-button-full" : "sticky-action-main"}
        data-testid={confirmed ? "ql-later-day-log" : "quick-log-commit"}
        disabled={action.disabled || busy}
        aria-busy={busy ? "true" : undefined}
        onClick={commit}
      >
        {confirmed ? action.label.replace(/^Log meal /, "Log ") : action.label}
      </button>
    </>
  );
}

/** Desktop shows the same commit bar inline, because there is no thumb zone
 *  and no floating dock to clear. */
export function DesktopQuickLogActions() {
  return (
    <div className="desktop-quicklog-actions">
      <QuickLogActions />
    </div>
  );
}

