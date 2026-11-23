import { useId, useRef } from "react";
import { undoRemovalDescription } from "./firstmeal/firstMealFormat";
import "../styles/mike-daily-flow.css";

/** The shared, scoped save confirmation. Both the saved result and the diary
 *  use this exact dialog: "Keep logged" is first in focus order and the lime
 *  primary, "Undo save" is the quiet secondary, and cancelling changes
 *  nothing. */
export function UndoSavedMeal({
  meal,
  entries,
  onUndo,
  label,
  className,
  testId,
  title,
  confirmLabel,
}: {
  meal: string | null;
  entries: readonly { name: string; grams: number }[];
  onUndo: () => void;
  label: string;
  className: string;
  testId?: string;
  /** Callers outside the Diary (the walkthrough result) keep the defaults. */
  title?: string;
  confirmLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <>
      <button type="button" className={className} data-testid={testId} onClick={() => dialog.current?.showModal()}>
        {label}
      </button>
      <dialog ref={dialog} className="mike-confirm-dialog" role="alertdialog" aria-labelledby={titleId} aria-describedby={descriptionId}>
        <h2 id={titleId}>{title ?? (meal ? `Undo ${meal.toLowerCase()}?` : "Undo saved foods?")}</h2>
        <p id={descriptionId}>{undoRemovalDescription(entries)}</p>
        <form method="dialog" className="mike-confirm-dialog-actions">
          <button type="submit" className="mike-button">Keep logged</button>
          <button type="button" className="mike-button mike-button-quiet mike-button-danger" onClick={() => {
            dialog.current?.close();
            onUndo();
          }}>
            {confirmLabel ?? "Undo save"}
          </button>
        </form>
      </dialog>
    </>
  );
}
