import { Icon } from "./ui/Icon";
import { useEffect, useState } from "react";
import { useAppState, useDiaryRecovery } from "../state/AppStateContext";
import { useFirstMeal } from "../state/useFirstMeal";

/** Feedback toast (design: feedback states). Success/info auto-dismiss;
 *  storage-failure toasts stay sticky with a Try again action. */
export function Toast({ inline = false, inMikeChat = false }: { inline?: boolean; inMikeChat?: boolean } = {}) {
  const { state, dispatch } = useAppState();
  const diaryRecovery = useDiaryRecovery();
  const firstMeal = useFirstMeal();
  const toast = state.toast?.chatOnly && !inMikeChat ? null : state.toast;
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // A recoverable removal stays available until used, dismissed or
  // superseded by a later action's feedback. Whether it restores one exact
  // row or a first-meal batch, it NEVER times out: there is no window in
  // which the only way back for the user's food disappears.
  useEffect(() => {
    setRestoreError(null);
    if (!toast || toast.sticky || toast.restoreRemoved || toast.undoEntry || toast.undoEntries?.length || toast.removal) return;
    const timer = window.setTimeout(() => dispatch({ type: "dismissToast" }), 5000);
    return () => window.clearTimeout(timer);
  }, [toast, dispatch]);

  if (!toast) return null;

  // The dominant action stack lives in the same corner as the toast, so the
  // feedback has to clear it rather than cover the big button.
  const hasActions =
    !state.search.open && state.portion == null && !state.customOpen && (state.quickLog.open || state.view === "diary");

  const retry = () => {
    dispatch({ type: "retrySave" });
  };

  /** Restore is its own durable action. A failed write keeps the toast (and
   *  so keeps the retryable Undo) and reports the failure truthfully. */
  const restore = () => {
    const payload = toast.restoreRemoved;
    if (!payload) return;
    const outcome = firstMeal.restore(payload.rows, payload.draftId);
    if (!outcome.ok) {
      setRestoreError(outcome.error ?? "That meal couldn't be restored.");
      return;
    }
    dispatch({ type: "dismissToast" });
  };

  /** Restore one EXACT removed row. The durable write has one synchronous
   *  outcome; on failure the same removal stays on screen with its error and
   *  the same button retries. */
  const restoreEntryRow = () => {
    const entry = toast.undoEntry;
    if (!entry) return;
    const outcome = diaryRecovery.restoreEntry(entry, toast.undoCompletedDays);
    if (!outcome.ok) {
      setRestoreError(outcome.error ?? "That entry couldn't be restored.");
    }
  };

  /** A removed batch (Clear meal): same optimistic restore as one row. */
  const restoreEntryBatch = () => {
    const entries = toast.undoEntries;
    if (!entries?.length) return;
    const outcome = diaryRecovery.restoreEntries(entries, toast.undoCompletedDays);
    if (!outcome.ok) setRestoreError(outcome.error ?? "That meal couldn't be restored.");
  };

  const isRemoval = !!(toast.restoreRemoved || toast.undoEntry || toast.undoEntries?.length || toast.removal);
  return (
    <div
      className={`toast toast-${toast.kind}${isRemoval ? " toast-removal" : ""}${inline ? " toast-inline" : hasActions ? " toast-above-actions" : ""}`}
      role="status"
      aria-live="polite"
      data-testid={toast.restoreRemoved ? "toast-meal-removal" : isRemoval ? "toast-entry-removal" : undefined}
    >
      <div className="toast-copy">
        <p className="toast-message">{toast.removal?.title ?? toast.message}</p>
        {toast.removal?.detail ? <p className="toast-detail">{toast.removal.detail}</p> : null}
        {restoreError ? <p className="toast-error-text" role="alert">{restoreError}</p> : null}
        {toast.restoreError ? <p className="toast-error-text" role="alert">{toast.restoreError}</p> : null}
      </div>
      <div className="toast-actions">
        {toast.restoreRemoved ? (
          <button type="button" className="toast-action" data-testid="toast-restore" onClick={restore}>
            {toast.removal?.actionLabel ?? "Restore meal"}
          </button>
        ) : toast.undoEntry ? (
          <button
            type="button"
            className="toast-action"
            data-testid="toast-restore"
            onClick={restoreEntryRow}
          >
            {toast.removal?.actionLabel ?? "Restore entry"}
          </button>
        ) : toast.undoEntries?.length ? (
          <button
            type="button"
            className="toast-action"
            data-testid="toast-restore"
            onClick={restoreEntryBatch}
          >
            {toast.removal?.actionLabel ?? "Undo"}
          </button>
        ) : null}
        {toast.undoIds?.length ? (
          <button type="button" className="toast-action" onClick={() => dispatch({ type: "undoToast" })}>
            Undo
          </button>
        ) : null}
        {(toast.kind === "error" || toast.sticky) && !isRemoval ? (
          <button type="button" className="toast-action" onClick={retry}>
            Try again
          </button>
        ) : null}
        {!toast.sticky && (
          <button type="button" className="toast-action" aria-label="Dismiss" onClick={() => dispatch({ type: "dismissToast" })}>
            <Icon name="close" size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

/** Banner for unreadable/persisted storage problems, shown above page content. */
export function StorageBanner() {
  const { state } = useAppState();
  const [closed, setClosed] = useState(false);
  useEffect(() => setClosed(false), [state.storageError]);
  if (!state.storageError || closed) return null;
  return (
    <div className="storage-banner" role="alert">
      <p className="storage-banner-text">{state.storageError}</p>
      <button type="button" className="toast-action" onClick={() => setClosed(true)} aria-label="Dismiss">
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
