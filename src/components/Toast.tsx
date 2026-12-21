import { Icon } from "./ui/Icon";
import { useEffect, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { useExitGhost } from "./motion/exitGhost";
import { useT } from "../i18n";

/** Feedback toast (design: feedback states). Success/info auto-dismiss;
 *  storage-failure toasts stay sticky with a Try again action. */
export function Toast({ inline = false, inMikeChat = false }: { inline?: boolean; inMikeChat?: boolean } = {}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  // Recoverable removals are shown by the shared Undo toast (RemovalUndoBridge).
  const isRemovalToast = Boolean(
    state.toast?.restoreRemoved || state.toast?.undoEntry || state.toast?.undoEntries?.length || state.toast?.removal,
  );
  const toast = isRemovalToast || (state.toast?.chatOnly && !inMikeChat) ? null : state.toast;

  useEffect(() => {
    if (!toast || toast.sticky) return;
    const timer = window.setTimeout(() => dispatch({ type: "dismissToast" }), 5000);
    return () => window.clearTimeout(timer);
  }, [toast, dispatch]);

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("fade");

  if (!toast) return null;

  // The dominant action stack lives in the same corner as the toast, so the
  // feedback has to clear it rather than cover the big button.
  const hasActions =
    !state.search.open && state.portion == null && !state.customOpen && (state.quickLog.open || state.view === "diary");

  const retry = () => {
    dispatch({ type: "retrySave" });
  };

  return (
    <div
      ref={exitRef}
      className={`toast toast-${toast.kind}${inline ? " toast-inline" : hasActions ? " toast-above-actions" : ""}`}
      role="status"
      aria-live="polite"
    >
      <div className="toast-copy">
        <p className="toast-message">{toast.message}</p>
      </div>
      <div className="toast-actions">
        {toast.undoIds?.length ? (
          <button type="button" className="toast-action" onClick={() => dispatch({ type: "undoToast" })}>
            {t("Undo")}
          </button>
        ) : null}
        {(toast.kind === "error" || toast.sticky) ? (
          <button type="button" className="toast-action" onClick={retry}>
            {t("Try again")}
          </button>
        ) : null}
        {!toast.sticky && (
          <button type="button" className="toast-action" aria-label={t("Dismiss")} onClick={() => dispatch({ type: "dismissToast" })}>
            <Icon name="close" size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

/** Banner for unreadable/persisted storage problems, shown above page content. */
export function StorageBanner() {
  const t = useT();
  const { state } = useAppState();
  const [closed, setClosed] = useState(false);
  useEffect(() => setClosed(false), [state.storageError]);
  if (!state.storageError || closed) return null;
  return (
    <div className="storage-banner" role="alert">
      <p className="storage-banner-text">{state.storageError}</p>
      <button type="button" className="toast-action" onClick={() => setClosed(true)} aria-label={t("Dismiss")}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
