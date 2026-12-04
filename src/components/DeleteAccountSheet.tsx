import { useCallback, useEffect, useId, useRef, useState } from "react";
import { LAST_SYNCED_KEY, ROW_OWNERS_KEY, ownerSyncKeys } from "../lib/sync/adapter";
import { STORAGE_KEY, defaultState } from "../lib/storage";
import type { DeleteAccountOutcome } from "../lib/supabaseAuth";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import "../styles/delete-account.css";

/** What a person types to arm the final button. */
export const DELETE_CONFIRM_WORD = "DELETE";

/** Device preference, not personal data: kept when this device's data is erased. */
const KEEP_KEYS: readonly string[] = ["mike:web-appearance"];

/** Remove everything this app stored on the device (diary, settings, sync state, caches). The diary key
 *  itself is left for the caller to reset in memory first, so an open tab never fights a missing key. */
export function eraseDeviceData(storage: Storage | null = safeStorage()): number {
  if (!storage) return 0;
  const doomed: string[] = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key || key === STORAGE_KEY || KEEP_KEYS.includes(key)) continue;
      if (key.startsWith("mike:") || key.startsWith("bloom:")) doomed.push(key);
    }
    for (const key of doomed) storage.removeItem(key);
  } catch {
    // Best effort: a browser that refuses storage has nothing to erase.
  }
  return doomed.length;
}

/** What the deleted account left behind on the device even when the rest is kept: the inert last-synced
 *  snapshot (the account's rows, tagged with its owner), the row-to-owner map and that owner's sync state.
 *  A later sign-up then treats the kept local diary as plain local data. */
export function forgetDeletedAccountSyncState(ownerId: string | null, storage: Storage | null = safeStorage()): void {
  if (!storage) return;
  const keys = [LAST_SYNCED_KEY, ROW_OWNERS_KEY, ...(ownerId ? ownerSyncKeys(ownerId) : [])];
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      // Best effort.
    }
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

type Step = "confirm" | "final" | "working" | "error" | "done";

export interface DeleteAccountSheetProps {
  /** Close the sheet (cancel, or Done after success). */
  onClose: () => void;
  /** "Export a backup first": the parent closes the sheet and opens the existing export. Hidden when absent. */
  onExport?: () => void;
  /** Test seam: the page reload that follows erasing this device's data. */
  reload?: () => void;
}

/** Confirmation sheet for permanent account deletion (App Store Review 5.1.1(v)).
 *  Two explicit steps (read, then type DELETE), honest progress and error states, and a
 *  confirmation screen. Rendered only for a signed-in user; it stays mounted through the
 *  sign-out that a successful deletion causes. */
export function DeleteAccountSheet({ onClose, onExport, reload }: DeleteAccountSheetProps) {
  const auth = useAuth();
  const { dispatch } = useAppState();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<Element | null>(null);
  const ownerRef = useRef<string | null>(null);
  const titleId = useId();
  const descId = useId();
  const eraseId = useId();
  const eraseHintId = useId();
  const typeId = useId();
  const typeHintId = useId();

  const [step, setStep] = useState<Step>("confirm");
  const [eraseDevice, setEraseDevice] = useState(true);
  const [typed, setTyped] = useState("");
  const [failure, setFailure] = useState<DeleteAccountOutcome | null>(null);
  const [erased, setErased] = useState(false);
  const working = step === "working";

  // Open as a modal dialog (focus trap, inert page, Escape). Fall back to the `open` attribute where
  // showModal is missing, and hand focus back to whatever opened the sheet when it goes away.
  useEffect(() => {
    openerRef.current = document.activeElement;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    return () => {
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  // Move focus to the new step: the input when typing is needed, otherwise the heading.
  useEffect(() => {
    if (step === "final") inputRef.current?.focus();
    else headingRef.current?.focus();
  }, [step]);

  const close = useCallback(() => {
    if (step !== "working") onClose();
  }, [onClose, step]);

  const submit = async () => {
    if (typed.trim().toUpperCase() !== DELETE_CONFIRM_WORD) return;
    setFailure(null);
    setStep("working");
    const ownerId = auth.user?.id ?? null;
    ownerRef.current = ownerId;
    const outcome = await auth.deleteAccount();
    if (!outcome.ok) {
      setFailure(outcome);
      setStep("error");
      return;
    }
    // Signed out and session cleared by the auth context. Now the device side.
    if (eraseDevice) {
      dispatch({ type: "restoreBackup", mode: "replace", backupState: defaultState() });
      eraseDeviceData();
    }
    forgetDeletedAccountSyncState(ownerId);
    dispatch({ type: "toast", toast: { kind: "info", message: "Account deleted" } });
    setErased(eraseDevice);
    setStep("done");
    // Sync's own sign-out handling re-saves its inert snapshot a tick after the session clears: forget it again.
    window.setTimeout(() => forgetDeletedAccountSyncState(ownerId), 60);
  };

  const finish = () => {
    forgetDeletedAccountSyncState(ownerRef.current);
    if (erased) (reload ?? (() => window.location.reload()))();
    onClose();
  };

  const armed = typed.trim().toUpperCase() === DELETE_CONFIRM_WORD;

  return (
    <dialog
      ref={dialogRef}
      className="mike-delete-sheet"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      aria-busy={working}
      data-testid="delete-account-sheet"
      data-step={step}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className="mike-delete-body">
        {step === "confirm" ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>Delete your account?</h2>
            <p id={descId} className="mike-delete-lead">
              This permanently deletes your account and all the diary data synced to our servers: your logged foods,
              custom foods, preferences and saved settings. It can’t be undone.
            </p>
            <div className="mike-delete-option">
              <input
                id={eraseId}
                type="checkbox"
                checked={eraseDevice}
                aria-describedby={eraseHintId}
                data-testid="delete-erase-device"
                onChange={(event) => setEraseDevice(event.target.checked)}
              />
              <label htmlFor={eraseId}>Also erase this device’s data</label>
              <p id={eraseHintId} className="mike-delete-hint">
                {eraseDevice
                  ? "Your diary, custom foods and settings on this device are erased too."
                  : "Your diary on this device is kept. You can still use the app signed out."}
              </p>
            </div>
            {onExport ? (
              <button type="button" className="mike-delete-link" data-testid="delete-export-first" onClick={onExport}>
                Export a backup first
              </button>
            ) : null}
            <div className="mike-delete-actions">
              <button type="button" className="mike-delete-danger" data-testid="delete-continue" onClick={() => setStep("final")}>
                Continue
              </button>
              <button type="button" className="mike-delete-secondary" data-testid="delete-cancel" onClick={close}>
                Cancel
              </button>
            </div>
          </>
        ) : null}

        {step === "final" || working ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>{working ? "Deleting your account…" : "Confirm deletion"}</h2>
            <p id={descId} className="mike-delete-lead">
              {working
                ? "Keep this screen open. This can take a few seconds."
                : `This permanently deletes your account${eraseDevice ? " and erases this device’s data" : ""}. It can’t be undone.`}
            </p>
            {working ? (
              <div className="mike-delete-progress" role="status" aria-live="polite" data-testid="delete-progress">
                <span className="mike-delete-bar" aria-hidden="true" />
                <span className="sr-only">Deleting your account</span>
              </div>
            ) : (
              <div className="mike-delete-field">
                <label htmlFor={typeId}>Type {DELETE_CONFIRM_WORD} to confirm</label>
                <input
                  id={typeId}
                  ref={inputRef}
                  type="text"
                  value={typed}
                  autoComplete="off"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-describedby={typeHintId}
                  data-testid="delete-confirm-input"
                  onChange={(event) => setTyped(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && armed) {
                      event.preventDefault();
                      void submit();
                    }
                  }}
                />
                <p id={typeHintId} className="mike-delete-hint">Use capital letters. The button unlocks when it matches.</p>
              </div>
            )}
            <div className="mike-delete-actions">
              <button
                type="button"
                className="mike-delete-danger"
                data-testid="delete-submit"
                disabled={working || !armed}
                onClick={() => void submit()}
              >
                {working ? "Deleting…" : "Delete account"}
              </button>
              <button type="button" className="mike-delete-secondary" data-testid="delete-back" disabled={working} onClick={() => setStep("confirm")}>
                Back
              </button>
            </div>
          </>
        ) : null}

        {step === "error" && failure ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>Couldn’t delete your account</h2>
            <p id={descId} className="mike-delete-error" role="alert" data-testid="delete-error">{failure.message}</p>
            <div className="mike-delete-actions">
              {failure.status === "unauthorized" ? null : (
                <button type="button" className="mike-delete-danger" data-testid="delete-retry" onClick={() => void submit()}>
                  Try again
                </button>
              )}
              <button type="button" className="mike-delete-secondary" data-testid="delete-cancel" onClick={close}>
                {failure.status === "unauthorized" ? "Close" : "Cancel"}
              </button>
            </div>
          </>
        ) : null}

        {step === "done" ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>Account deleted</h2>
            <p id={descId} className="mike-delete-lead" role="status" data-testid="delete-done">
              Your account and the diary data synced to it were deleted.{" "}
              {erased ? "Data on this device was erased too." : "Your diary on this device was kept."}
            </p>
            <p className="mike-delete-hint">
              If you used Sign in with Apple, you can also remove this app in Settings › your name › Sign in with Apple.
            </p>
            <div className="mike-delete-actions">
              <button type="button" className="mike-delete-danger mike-delete-done" data-testid="delete-finish" onClick={finish}>
                Done
              </button>
            </div>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
