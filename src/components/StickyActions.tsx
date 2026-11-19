import { useEffect, useMemo, useRef, useState } from "react";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { useFirstMeal } from "../state/useFirstMeal";
import { useFoodResolver } from "../lib/foods";
import { useMealContext } from "../lib/useMealContext";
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

/** The undo affordance that follows a successful add. It sits directly above
 *  the thumb button and stays until it is used or dismissed, so a keyboard
 *  user can reach it. Undo removes only the exact ids that add created.
 *
 *  The row is also the compact save confirmation: it enters over 320 ms
 *  after every new save. The key is the identity of the saved rows, so each
 *  save replays the entrance exactly once. */
export function UndoRow() {
  const { state, dispatch } = useAppState();
  const firstMeal = useFirstMeal();
  const log = state.lastLog;
  const receipt = firstMeal.firstMeal?.receipt;
  const canUndoMeal = receipt && !receipt.undone && receipt.date === state.selectedDate &&
    state.diary.some((entry) => receipt.entryIds.includes(entry.id));
  if (!log && !canUndoMeal) return null;
  const identity = log ? log.ids.join("|") : receipt!.entryIds.join("|");
  const undo = () => {
    if (log) {
      dispatch({ type: "undoLastLog" });
      return;
    }
    const outcome = firstMeal.undo();
    if (outcome.error) dispatch({ type: "toast", toast: { kind: "error", message: outcome.error, sticky: true } });
  };
  return (
    <div
      className="undo-row mike-confirm"
      key={identity}
      role="status"
      aria-live="polite"
      data-testid="undo-confirmation"
    >
      <p className="undo-text">{log?.label ?? `Added to ${labelMeal(receipt!.meal)}`}</p>
      <button type="button" className="undo-action" onClick={undo}>
        {log ? "Undo" : "Undo meal"}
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

