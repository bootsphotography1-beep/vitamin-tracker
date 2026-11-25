import { useEffect, useId, useRef, useState } from "react";
import { labelMeal, useAppState, useFoodLogRecovery } from "../state/AppStateContext";
import { draftGrams } from "../lib/foodLogDraft";
import { gramsLabel } from "./firstmeal/firstMealFormat";
import { formatShort, todayKey } from "../lib/dates";

/* Round 7 · ordinary food-log recovery surfaces.
 *
 * The safe-exit dialog is shared by dirty search and dirty new-portion exits:
 * Keep editing is primary and focused and returns to the same input; Escape /
 * Cancel follows that same safe path; Save for later closes only after the
 * durable checkpoint succeeded; Discard clears only the unfinished log. */

export interface DirtyExitDialogProps {
  open: boolean;
  title: string;
  description: string;
  onKeepEditing: () => void;
  onSaveForLater: () => void;
  onDiscard: () => void;
  error?: string | null;
  testId?: string;
}

export function DirtyExitDialog({
  open,
  title,
  description,
  onKeepEditing,
  onSaveForLater,
  onDiscard,
  error,
  testId,
}: DirtyExitDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  if (!open) return null;
  return (
    <dialog
      ref={dialog}
      className="mike-confirm-dialog foodlog-exit-dialog"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid={testId}
      onCancel={(event) => {
        // Escape is the safe path: it keeps the input instead of discarding it.
        event.preventDefault();
        onKeepEditing();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      <p id={descId}>{description}</p>
      {error ? <p className="foodlog-exit-error" role="alert">{error}</p> : null}
      <form
        method="dialog"
        className="mike-confirm-dialog-actions"
        onSubmit={(event) => {
          event.preventDefault();
          onKeepEditing();
        }}
      >
        <button type="submit" className="mike-button" autoFocus data-testid="foodlog-keep-editing">
          Keep editing
        </button>
        <button type="button" className="mike-button mike-button-quiet" data-testid="foodlog-save-later" onClick={onSaveForLater}>
          Save for later
        </button>
        <button type="button" className="mike-button mike-button-quiet mike-button-danger" data-testid="foodlog-discard" onClick={onDiscard}>
          Discard
        </button>
      </form>
    </dialog>
  );
}

/** The exact-entry removal confirmation, opened from the already-logged
 *  editor's Remove entry action. The safe choice is initial focus; the
 *  destructive choice is second. Only the row named in `description` is
 *  removed, and the existing scoped Remove entry Undo restores it. */
export interface ConfirmRemoveDialogProps {
  open: boolean;
  title: string;
  description: string;
  onKeep: () => void;
  onRemove: () => void;
  testId?: string;
  keepTestId?: string;
  removeTestId?: string;
}

export function ConfirmRemoveDialog({
  open,
  title,
  description,
  onKeep,
  onRemove,
  testId,
  keepTestId,
  removeTestId,
}: ConfirmRemoveDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  if (!open) return null;
  return (
    <dialog
      ref={dialog}
      className="mike-confirm-dialog foodlog-remove-dialog"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid={testId}
      onCancel={(event) => {
        // Escape / Cancel keeps the entry: the safe, focused-path default.
        event.preventDefault();
        onKeep();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      <p id={descId} data-testid="foodlog-remove-detail">{description}</p>
      <form
        method="dialog"
        className="mike-confirm-dialog-actions"
        onSubmit={(event) => {
          event.preventDefault();
          onKeep();
        }}
      >
        <button type="submit" className="mike-button" autoFocus data-testid={keepTestId}>
          Keep entry
        </button>
        <button
          type="button"
          className="mike-button mike-button-quiet mike-button-danger"
          data-testid={removeTestId}
          onClick={onRemove}
        >
          Remove entry
        </button>
      </form>
    </dialog>
  );
}

/** The Diary's "Unfinished food log" cards, one per independently started
 *  log. Resume returns to that exact search or portion step with its original
 *  destination; Discard confirms before clearing only that one log. The
 *  styling and copy are shared across every draft. */
export function FoodLogResumeCard() {
  const { state, dispatch } = useAppState();
  const recovery = useFoodLogRecovery();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const today = todayKey();
  const drafts = state.selectedDate === today
    ? state.foodLogDrafts
    : state.foodLogDrafts.filter((draft) => draft.date === state.selectedDate);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (confirmingId && !el.open) el.showModal();
    if (!confirmingId && el.open) el.close();
  }, [confirmingId]);

  if (drafts.length === 0) return null;
  const confirming = drafts.find((draft) => draft.id === confirmingId) ?? null;

  return (
    <>
      {drafts.map((draft) => {
        const grams = draftGrams(draft);
        const portion = draft.food
          ? `${draft.food.name} · ${Number.isFinite(grams) ? gramsLabel(grams) : "amount needed"}`
          : draft.query.trim() || "Food search";
        const description = `${portion} · ${labelMeal(draft.meal)} · ${formatShort(draft.date)}`;
        return (
          <section key={draft.id} className="card foodlog-resume" data-testid="foodlog-resume" aria-label="Unfinished food log">
            <h2 className="heading foodlog-resume-title">Unfinished food log</h2>
            <p className="card-body foodlog-resume-description" data-testid="foodlog-resume-status">{description}</p>
            {state.foodLogDraftError ? (
              <p className="foodlog-resume-error" role="alert">{state.foodLogDraftError}</p>
            ) : null}
            <button
              type="button"
              className="btn btn-primary btn-full"
              data-testid="foodlog-resume-continue"
              onClick={() => dispatch({ type: "resumeFoodLog", draft })}
            >
              Resume draft
            </button>
            <button
              type="button"
              className="text-link foodlog-resume-discard"
              data-testid="foodlog-resume-discard"
              onClick={() => setConfirmingId(draft.id)}
            >
              Discard draft
            </button>
          </section>
        );
      })}
      <dialog
        ref={dialog}
        className="mike-confirm-dialog"
        role="alertdialog"
        aria-labelledby={titleId}
        data-testid="foodlog-discard-dialog"
        onCancel={(event) => { event.preventDefault(); setConfirmingId(null); }}
      >
        <h2 id={titleId}>Discard this unfinished log?</h2>
        <p>Only this unfinished log is cleared. Your diary and saved meal stay as they are.</p>
        {state.foodLogDraftError ? (
          <p className="foodlog-resume-error" role="alert">{state.foodLogDraftError}</p>
        ) : null}
        <form method="dialog" className="mike-confirm-dialog-actions" onSubmit={(event) => { event.preventDefault(); setConfirmingId(null); }}>
          <button type="submit" className="mike-button" autoFocus>Keep draft</button>
          <button
            type="button"
            className="mike-button mike-button-quiet mike-button-danger"
            data-testid="foodlog-discard-confirm"
            onClick={() => {
              // Keep the card (and the draft) recoverable when the write fails.
              if (!confirming) return;
              const outcome = recovery.discard(confirming.id);
              if (!outcome.ok) return;
              setConfirmingId(null);
            }}
          >
            Discard draft
          </button>
        </form>
      </dialog>
    </>
  );
}
