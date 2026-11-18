import { useEffect, useState } from "react";
import { useAppState } from "../state/AppStateContext";

/** Feedback toast (design: feedback states). Success/info auto-dismiss;
 *  storage-failure toasts stay sticky with a Try again action. */
export function Toast() {
  const { state, dispatch } = useAppState();
  const toast = state.toast;

  useEffect(() => {
    if (!toast || toast.sticky) return;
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

  return (
    <div className={`toast toast-${toast.kind}${hasActions ? " toast-above-actions" : ""}`} role="status" aria-live="polite">
      <p className="toast-message">{toast.message}</p>
      <div className="toast-actions">
        {toast.undoEntry && (
          <button type="button" className="toast-action" onClick={() => dispatch({ type: "undoToast" })}>
            Undo
          </button>
        )}
        {(toast.kind === "error" || toast.sticky) && (
          <button type="button" className="toast-action" onClick={retry}>
            Try again
          </button>
        )}
        {!toast.sticky && <button type="button" className="toast-action" aria-label="Dismiss" onClick={() => dispatch({ type: "dismissToast" })}>✕</button>}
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
        ✕
      </button>
    </div>
  );
}
