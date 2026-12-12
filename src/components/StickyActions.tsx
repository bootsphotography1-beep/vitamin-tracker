import { Icon } from "./ui/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { labelMeal, useAppState, useResolvedQuickLog } from "../state/AppStateContext";
import { useFirstMeal } from "../state/useFirstMeal";
import { useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { formatShort, relativeLabel } from "../lib/dates";
import { canUndoReceipt } from "../lib/firstMeal";
import { removeFirstMealLabel, undoRemovalAnnouncement } from "./firstmeal/firstMealFormat";
import { UndoSavedMeal } from "./UndoSavedMeal";
import { whenTimestamp } from "../lib/logWhen";
import {
  CommitGate,
  buildLogEntries,
  quickLogActionLabel,
  resolveSelection,
  selectionNeedsDayReview,
} from "../lib/quickLog";

/** "Today", "Yesterday", otherwise the short date ("Thu, Nov 19"). */
function dayLabel(date: string): string {
  const rel = relativeLabel(date);
  return rel === "Today" || rel === "Yesterday" ? rel : formatShort(date);
}

function newEntryId(index: number): string {
  return `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${index}`;
}

/** The exact saved entries from the first-meal walkthrough. */
export function SavedMealUndo() {
  const { state, dispatch } = useAppState();
  const firstMeal = useFirstMeal();
  const receipt = firstMeal.firstMeal?.receipt ?? null;
  const receiptEntries = receipt ? state.diary.filter((entry) => receipt.entryIds.includes(entry.id)) : [];
  if (!receipt || receiptEntries.length === 0) return null;
  if (!canUndoReceipt(receipt, state.selectedDate, receiptEntries.map((entry) => entry.id))) return null;

  const undoMeal = () => {
    // Capture the ACTUAL current rows (ids, dates, meals and amounts) before
    // the scoped removal: these — not a rebuilt receipt — are what the toast's
    // Undo restores, together with the receipt, in one durable write.
    const removedRows = receiptEntries.map((entry) => ({ ...entry }));
    const outcome = firstMeal.undo();
    // A failed undo keeps the receipt and the diary and reports the failure;
    // only a completed, id-scoped removal announces success in the diary.
    dispatch({
      type: "toast",
      toast: outcome.error
        ? { kind: "error", message: outcome.error, sticky: true }
        : {
            kind: "success",
            message: undoRemovalAnnouncement(receiptEntries),
            // A first-meal batch keeps its own scope and its own retry path.
            removal: { actionLabel: "Restore meal" },
            restoreRemoved: { draftId: receipt.draftId, rows: removedRows },
          },
    });
  };
  const meal = receiptEntries[0].meal;
  const scopedMeal = receiptEntries.every((entry) => entry.meal === meal) ? labelMeal(meal) : null;
  // The Diary receipt is a REMOVAL action, not the walkthrough result's Undo.
  // A mixed batch names its wider scope instead of implying one meal.
  const label = removeFirstMealLabel(scopedMeal);

  return (
    <div className="diary-saved-undo">
      <UndoSavedMeal
        className="text-link text-link-danger"
        label={label}
        title={`${label}?`}
        confirmLabel={label}
        meal={scopedMeal}
        entries={receiptEntries}
        onUndo={undoMeal}
      />
    </div>
  );
}

/** The diary's dominant action, inline in the content after DateNav. The
 *  `quick-log-open` id stays canonical so every existing flow keeps working. */
export function DiaryLogButton() {
  const { dispatch } = useAppState();
  return (
    <button
      type="button"
      className="sticky-action-main diary-log-inline"
      data-testid="quick-log-open"
      onClick={() => dispatch({ type: "openSearch" })}
    >
      Add food
    </button>
  );
}

/** The Quick Log commit bar: the selected food/portion/meal summary sits
 *  directly above the main action, and the action names the real target. */
export function QuickLogActions({ confirmed = false, v7 = false }: { confirmed?: boolean; v7?: boolean } = {}) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const quickLog = useResolvedQuickLog();
  const { date } = quickLog;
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
  const action = quickLogActionLabel(quickLog.selection, resolved, quickLog.meal);
  const count = resolved.items.length;
  const commitLabel = action.error ? action.label : `Log ${count} food${count === 1 ? "" : "s"}`;
  const repeatsEntry = !action.error && resolved.items.some((item) => state.diary.some((entry) =>
    entry.date === date && entry.meal === quickLog.meal &&
    entry.foodId === item.foodId && entry.grams === item.grams,
  ));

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
    if (action.disabled || busy) return;
    if (!confirmed && selectionNeedsDayReview(quickLog.selection, date)) {
      dispatch({ type: "reviewQuickLogMeal", reviewing: true });
      return;
    }
    // One-shot gate: a rapid double activation cannot log the same food twice.
    if (!gate.current!.enter()) return;
    // Primary CTA: light impact (motion spec, Haptics -> Light).
    haptic("light");
    setBusy(true);
    const result = buildLogEntries({
      selection: quickLog.selection,
      date,
      meal: quickLog.meal,
      now: whenTimestamp(date, quickLog.time ?? ""),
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
      dispatch({ type: "saveEntries", entries: result.entries, land: true });
    }
    // The gate stays closed for this mount: the screen is about to close, and
    // a second activation in the same frame must not add a second copy.
  };

  // Nothing picked: no bar at all (the sheet has no duplicate "Search foods"
  // CTA). The later-day confirmation always has a batch, so it still renders.
  if (v7) {
    // v7 Log food bottom bar: the search door (222 pt) and Log Foods (123 pt).
    return (
      <>
        {action.error ? <p className="sticky-action-error" role="alert">{action.error}</p> : null}
        <div className="v7 v7-bar">
          <button
            type="button"
            className="v7-search-field"
            data-testid="ql-search-door"
            onClick={() => {
              haptic("light");
              dispatch({ type: "openSearch" });
            }}
          >
            <Icon name="search" size={20} />
            <span>Search for a food</span>
          </button>
          <button
            type="button"
            className="v7-primary"
            data-testid="quick-log-commit"
            disabled={quickLog.selection.length === 0 || action.disabled || busy}
            aria-busy={busy ? "true" : undefined}
            onClick={commit}
          >
            Log Foods
          </button>
        </div>
      </>
    );
  }
  if (quickLog.selection.length === 0 && !confirmed) return null;

  const destination = `${labelMeal(quickLog.meal)} · ${dayLabel(date)}`;

  return (
    <>
      {repeatsEntry ? (
        <p className="sticky-action-summary">This meal already has the same food and portion.</p>
      ) : null}
      {action.error ? (
        <p className="sticky-action-error" role="alert">
          {action.error}
        </p>
      ) : confirmed ? null : resolved.summary ? (
        <p className="sticky-action-summary" data-testid="quick-log-summary">
          {destination}
        </p>
      ) : null}
      <button
        type="button"
        className={confirmed ? "mike-button mike-button-full" : "sticky-action-main"}
        data-testid={confirmed ? "ql-later-day-log" : "quick-log-commit"}
        disabled={action.disabled || busy}
        aria-busy={busy ? "true" : undefined}
        onClick={commit}
      >
        {repeatsEntry ? "Add another" : commitLabel}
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

