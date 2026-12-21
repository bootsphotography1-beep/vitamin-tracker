import { useEffect, useRef } from "react";
import { useAppState, useDiaryRecovery, type ToastState } from "../state/AppStateContext";
import { useFirstMeal } from "../state/useFirstMeal";
import { useUndoToast } from "./motion/UndoToast";
import { t } from "../i18n";

/** Mike never confirms a delete: it deletes at once and shows the shared Undo
 *  toast. The reducer records every recoverable removal on `state.toast`; this
 *  bridge turns each new one into exactly one Undo toast ("Entry deleted · Undo",
 *  5 s) and performs the same restore the legacy toast did. */

function isRemoval(toast: ToastState | null): toast is ToastState {
  return Boolean(toast && (toast.undoEntry || toast.undoEntries?.length || toast.restoreRemoved));
}

function messageFor(toast: ToastState): string {
  if (toast.restoreRemoved) return t("Meal deleted");
  const count = toast.undoEntries?.length ?? 1;
  return t("{count, plural, one {Entry deleted} other {# entries deleted}}", { count });
}

export function RemovalUndoBridge() {
  const { state, dispatch } = useAppState();
  const { showUndoToast } = useUndoToast();
  const diaryRecovery = useDiaryRecovery();
  const firstMeal = useFirstMeal();
  const shown = useRef<ToastState | null>(null);

  // Latest values for the callbacks the toast holds for up to 5 s.
  const latest = useRef({ toast: state.toast, diaryRecovery, firstMeal, dispatch });
  latest.current = { toast: state.toast, diaryRecovery, firstMeal, dispatch };

  const toast = state.toast;
  useEffect(() => {
    if (!isRemoval(toast) || shown.current === toast) return;
    shown.current = toast;
    const fail = (message: string) =>
      latest.current.dispatch({ type: "toast", toast: { kind: "error", message } });

    showUndoToast({
      message: messageFor(toast),
      variant: "compact",
      onUndo: () => {
        const { diaryRecovery: recovery, firstMeal: meal, dispatch: send } = latest.current;
        if (toast.restoreRemoved) {
          const outcome = meal.restore(toast.restoreRemoved.rows, toast.restoreRemoved.draftId);
          if (!outcome.ok) fail(outcome.error ?? t("That meal couldn't be restored."));
          else send({ type: "dismissToast" });
        } else if (toast.undoEntry) {
          const outcome = recovery.restoreEntry(toast.undoEntry, toast.undoCompletedDays);
          if (!outcome.ok) fail(outcome.error ?? t("That entry couldn't be restored."));
        } else if (toast.undoEntries?.length) {
          const outcome = recovery.restoreEntries(toast.undoEntries, toast.undoCompletedDays);
          if (!outcome.ok) fail(outcome.error ?? t("That meal couldn't be restored."));
        }
      },
      onDismiss: (reason) => {
        // An expired removal must not linger in app state, or the next delete
        // would accumulate onto an Undo that is no longer on screen.
        if ((reason === "timeout" || reason === "dismissed") && latest.current.toast === toast) {
          latest.current.dispatch({ type: "dismissToast" });
        }
      },
    });
  }, [toast, showUndoToast]);

  return null;
}
