import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useT } from "../i18n";
import { LAST_SYNCED_KEY, ROW_OWNERS_KEY, ownerSyncKeys } from "../lib/sync/adapter";
import { DOC_RETAINED_KEY } from "../lib/sync/documents";
import { outboxStorageKey } from "../lib/sync/outbox";
import { STORAGE_KEY, defaultState } from "../lib/storage";
import type { DeleteAccountOutcome } from "../lib/supabaseAuth";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import "../styles/delete-account.css";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";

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

/** What the deleted account left behind on the device that is NOT its data: the inert last-synced snapshot, the account's
 *  sync state (outbox + backups, cursors, shadow, documents baseline), its retained documents baseline and any quarantined
 *  copy of its unreadable outbox (`<outbox key>:corrupt:<hash>`).
 *
 *  Ownership is the opposite: when the device's data is KEPT, the row-owner registry (`mike:sync:row-owners:v1`) and the
 *  documents registry stay, so every kept row and item remains stamped to the deleted account id and no other account
 *  ever adopts or pushes it (D2-R3). Pass `dropRowOwners` only when the device is erased (the registry is then dead). */
export function forgetDeletedAccountSyncState(
  ownerId: string | null,
  storage: Storage | null = safeStorage(),
  options: { dropRowOwners?: boolean } = {},
): void {
  if (!storage) return;
  const keys = [LAST_SYNCED_KEY, ...(options.dropRowOwners ? [ROW_OWNERS_KEY] : []), ...(ownerId ? ownerSyncKeys(ownerId) : [])];
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      // Best effort.
    }
  }
  if (!ownerId) return;
  try {
    const quarantined = `${outboxStorageKey(ownerId)}:corrupt:`;
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(quarantined)) doomed.push(key);
    }
    for (const key of doomed) storage.removeItem(key);
    const retained = storage.getItem(DOC_RETAINED_KEY);
    if (retained && (JSON.parse(retained) as { ownerId?: unknown } | null)?.ownerId === ownerId) storage.removeItem(DOC_RETAINED_KEY);
  } catch {
    // Best effort.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

type Step = "confirm" | "final" | "apple" | "working" | "error" | "done";

/** An Apple authorization code lives about five minutes and works once: re-ask when ours is older than this. */
const APPLE_CODE_FRESH_MS = 4 * 60 * 1000;

export interface DeleteAccountSheetProps {
  /** Close the sheet (cancel, or Done after success). */
  onClose: () => void;
  /** "Export a backup first": the parent closes the sheet and opens the existing export. Hidden when absent. */
  onExport?: () => void;
  /** Test seam: the page reload that follows erasing this device's data. */
  reload?: () => void;
}

/** Confirmation sheet for permanent account deletion (App Store Review 5.1.1(v)).
 *  Two explicit steps (read, then type DELETE), for an Apple-linked account on iPhone a third step that
 *  confirms with Sign in with Apple again (so Apple's tokens can be revoked), honest progress and error
 *  states, and a confirmation screen. Rendered only for a signed-in user; it stays mounted through the
 *  sign-out that a successful deletion causes. */
export function DeleteAccountSheet({ onClose, onExport, reload }: DeleteAccountSheetProps) {
  const t = useT();
  const auth = useAuth();
  const { dispatch } = useAppState();
  const dialogRef = useRef<HTMLDialogElement>(null);

  // React removes this dialog in one commit; a copy plays the exit (motion/exitGhost.ts). Declared before the
  // effects below so it can see the dialog while it is still open.
  const exitRef = useExitGhost<HTMLDialogElement>("sheet");
  const dialogNodeRef = useMergedRefs<HTMLDialogElement>(dialogRef, exitRef);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<Element | null>(null);
  const ownerRef = useRef<string | null>(null);
  const appleCodeRef = useRef<{ code: string; at: number } | null>(null);
  const appleLinkedRef = useRef(false);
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
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleNotice, setAppleNotice] = useState<string | null>(null);
  const [appleRevoked, setAppleRevoked] = useState(false);
  const [appleLinked, setAppleLinked] = useState(false);
  const [alreadyDeleted, setAlreadyDeleted] = useState(false);
  const working = step === "working";
  const onDevice = !auth.configured;
  // Sign in with Apple: an Apple-linked hosted account is asked to confirm with Apple again (native only).
  const appleAccount = auth.hasAppleIdentity === true && !onDevice;
  const appleReauth = appleAccount && auth.canReauthWithApple === true;
  const appleWebOnly = appleAccount && !appleReauth;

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
      // Hand focus back only once the modal is really closed: while a modal <dialog> is open the rest of the page is
      // inert and `focus()` is ignored (focus then falls to <body>). So close it first, then restore (D2-R3).
      try {
        if (dialog && typeof dialog.close === "function" && dialog.open) dialog.close();
        else dialog?.removeAttribute("open");
      } catch {
        // already closed or detached
      }
      const opener = openerRef.current;
      const restore = () => {
        if (opener instanceof HTMLElement && opener.isConnected && document.activeElement !== opener) opener.focus();
      };
      restore();
      // The browser may still be settling focus after the dialog left the top layer: one more attempt after it has.
      queueMicrotask(restore);
    };
  }, []);

  // Move focus to the new step: the input when typing is needed, otherwise the heading.
  useEffect(() => {
    if (step === "final") inputRef.current?.focus();
    else headingRef.current?.focus();
  }, [step]);

  const finish = () => {
    forgetDeletedAccountSyncState(ownerRef.current, undefined, { dropRowOwners: erased });
    if (erased) (reload ?? (() => window.location.reload()))();
    onClose();
  };

  const close = useCallback(() => {
    if (step === "working") return;
    // Leaving the finished screen any way (Done, Escape) does the same tidy-up: nothing of the account stays.
    if (step === "done") finish();
    else onClose();
    // `finish` only reads refs and props that are current for this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, step, erased]);

  const freshAppleCode = (): string | null => {
    const held = appleCodeRef.current;
    return held && Date.now() - held.at < APPLE_CODE_FRESH_MS ? held.code : null;
  };

  const runDeletion = async (appleAuthorizationCode?: string) => {
    setFailure(null);
    setStep("working");
    const ownerId = auth.user?.id ?? null;
    ownerRef.current = ownerId;
    appleLinkedRef.current = appleAccount;
    // `eraseLocal` only when the box is ticked: sync then drops every registry too (the device is wiped below). Unticked,
    // the account is still retired (its outbox, cursors and credentials go) but the kept rows and items stay stamped to
    // the deleted account id, so no other account that signs in on this device adopts or pushes them. Decided before
    // the session clears. (The DIARY is erased, or kept, by the choice below, not by this flag.)
    const outcome = await auth.deleteAccount({
      ...(eraseDevice ? { eraseLocal: true } : {}),
      ...(appleAuthorizationCode ? { appleAuthorizationCode } : {}),
    });
    if (!outcome.ok) {
      setFailure(outcome);
      setStep("error");
      return;
    }
    appleCodeRef.current = null; // single use: it was spent (or the account is gone)
    // Signed out and session cleared by the auth context. Now the device side.
    if (eraseDevice) {
      dispatch({ type: "restoreBackup", mode: "replace", backupState: defaultState() });
      eraseDeviceData();
      window.dispatchEvent(new Event("mike:training-erased"));
    }
    forgetDeletedAccountSyncState(ownerId, undefined, { dropRowOwners: eraseDevice });
    dispatch({ type: "toast", toast: { kind: "info", message: t("Account deleted") } });
    setErased(eraseDevice);
    setAppleRevoked(outcome.appleRevoked === true);
    setAppleLinked(appleLinkedRef.current);
    // A retry after an earlier successful delete: the server says so, and the copy must not claim this call removed anything.
    setAlreadyDeleted(outcome.status === "already_deleted");
    setStep("done");
  };

  const submit = async () => {
    if (typed.trim().toUpperCase() !== DELETE_CONFIRM_WORD) return;
    if (appleReauth) {
      const code = freshAppleCode();
      if (!code) {
        // Apple asks first; nothing is deleted until the person confirms with Apple.
        setAppleNotice(null);
        setStep("apple");
        return;
      }
      await runDeletion(code);
      return;
    }
    await runDeletion();
  };

  const confirmWithApple = async () => {
    if (appleBusy) return;
    setAppleBusy(true);
    setAppleNotice(null);
    let result: Awaited<ReturnType<typeof auth.reauthenticateWithApple>>;
    try {
      result = await auth.reauthenticateWithApple();
    } catch {
      result = { ok: false, canceled: false, unavailable: false, message: t("Apple didn’t confirm. Try again.") };
    }
    setAppleBusy(false);
    if (result.ok) {
      appleCodeRef.current = { code: result.authorizationCode, at: Date.now() };
      await runDeletion(result.authorizationCode);
      return;
    }
    // Canceled or failed: stop. Nothing was deleted.
    setAppleNotice(
      result.canceled ? t("You canceled Sign in with Apple, so nothing was deleted.") : t("{message} Nothing was deleted.", { message: result.message }),
    );
  };

  const armed = typed.trim().toUpperCase() === DELETE_CONFIRM_WORD;

  return (
    <dialog
      ref={dialogNodeRef}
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
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>{t("Delete your account?")}</h2>
            <p id={descId} className="mike-delete-lead">
              {onDevice
                ? t("This permanently deletes your account here. It was never stored on our servers, so nothing is removed there. It can’t be undone.")
                : t("This permanently deletes your account and all the diary data synced to our servers: your logged foods, custom foods, preferences and saved settings. It can’t be undone.")}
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
              <label htmlFor={eraseId}>{t("Also erase the data saved here")}</label>
              <p id={eraseHintId} className="mike-delete-hint">
                {eraseDevice
                  ? t("Your diary, custom foods and settings saved here are erased too.")
                  : t("Your diary saved here is kept. You can still use the app signed out.")}
              </p>
            </div>
            {onExport ? (
              <button type="button" className="mike-delete-link" data-testid="delete-export-first" onClick={onExport}>
                {t("Export a backup first")}
              </button>
            ) : null}
            <div className="mike-delete-actions">
              <button type="button" className="mike-delete-danger" data-testid="delete-continue" onClick={() => setStep("final")}>
                {t("Continue")}
              </button>
              <button type="button" className="mike-delete-secondary" data-testid="delete-cancel" onClick={close}>
                {t("Cancel")}
              </button>
            </div>
          </>
        ) : null}

        {step === "final" || working ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>{working ? t("Deleting your account…") : t("Confirm deletion")}</h2>
            <p id={descId} className="mike-delete-lead">
              {working
                ? t("Keep this screen open. This can take a few seconds.")
                : eraseDevice
                  ? t("This permanently deletes your account and erases the data saved here. It can’t be undone.")
                  : t("This permanently deletes your account. It can’t be undone.")}
            </p>
            {working ? (
              <div className="mike-delete-progress" role="status" aria-live="polite" data-testid="delete-progress">
                <span className="mike-delete-bar" aria-hidden="true" />
                <span className="sr-only">{t("Deleting your account")}</span>
              </div>
            ) : (
              <div className="mike-delete-field">
                <label htmlFor={typeId}>{t("Type {word} to confirm", { word: DELETE_CONFIRM_WORD })}</label>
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
                <p id={typeHintId} className="mike-delete-hint">{t("Use capital letters. The button unlocks when it matches.")}</p>
                {appleReauth ? (
                  <p className="mike-delete-note" data-testid="delete-apple-next">
                    {t("You signed in with Apple, so Apple will ask you to confirm once more before anything is deleted.")}
                  </p>
                ) : null}
                {appleWebOnly ? (
                  <p className="mike-delete-note" data-testid="delete-apple-web-note">
                    {t("You signed in with Apple. Apple can’t be disconnected from the web: after deleting, remove this app in Settings › your name › Sign in with Apple.")}
                  </p>
                ) : null}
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
                {working ? t("Deleting…") : t("Delete account")}
              </button>
              <button type="button" className="mike-delete-secondary" data-testid="delete-back" disabled={working} onClick={() => setStep("confirm")}>
                {t("Back")}
              </button>
            </div>
          </>
        ) : null}

        {step === "apple" ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>{t("Confirm with Apple")}</h2>
            <p id={descId} className="mike-delete-lead">
              {t("Your account uses Sign in with Apple. Confirm with Apple once more so we can disconnect this app from your Apple Account. Nothing is deleted until you do.")}
            </p>
            {appleNotice ? (
              <p className="mike-delete-note" role="status" data-testid="delete-apple-notice">{appleNotice}</p>
            ) : null}
            <div className="mike-delete-actions">
              <button
                type="button"
                className="mike-delete-danger mike-delete-done"
                data-testid="delete-apple-confirm"
                disabled={appleBusy}
                onClick={() => void confirmWithApple()}
              >
                {appleBusy ? t("Waiting for Apple…") : t("Continue with Apple")}
              </button>
              <button type="button" className="mike-delete-secondary" data-testid="delete-apple-back" disabled={appleBusy} onClick={() => setStep("final")}>
                {t("Back")}
              </button>
            </div>
          </>
        ) : null}

        {step === "error" && failure ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>{t("Couldn’t delete your account")}</h2>
            <p id={descId} className="mike-delete-error" role="alert" data-testid="delete-error">{failure.message}</p>
            <div className="mike-delete-actions">
              {failure.status === "unauthorized" ? null : (
                <button type="button" className="mike-delete-danger" data-testid="delete-retry" onClick={() => void submit()}>
                  {t("Try again")}
                </button>
              )}
              <button type="button" className="mike-delete-secondary" data-testid="delete-cancel" onClick={close}>
                {failure.status === "unauthorized" ? t("Close") : t("Cancel")}
              </button>
            </div>
          </>
        ) : null}

        {step === "done" ? (
          <>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>{t("Account deleted")}</h2>
            <p id={descId} className="mike-delete-lead" role="status" data-testid="delete-done">
              {alreadyDeleted
                ? erased
                  ? t("This account was already deleted on our servers, so nothing new was removed there. Data saved here was erased too.")
                  : t("This account was already deleted on our servers, so nothing new was removed there. Your diary saved here was kept.")
                : onDevice
                  ? erased
                    ? t("Your account was deleted here. Data saved here was erased too.")
                    : t("Your account was deleted here. Your diary saved here was kept.")
                  : erased
                    ? t("Your account and the diary data synced to it were deleted. Data saved here was erased too.")
                    : t("Your account and the diary data synced to it were deleted. Your diary saved here was kept.")}
            </p>
            {appleRevoked ? (
              <p className="mike-delete-hint" data-testid="delete-apple-revoked">
                {t("Sign in with Apple was disconnected from this app.")}
              </p>
            ) : onDevice || (!appleLinked && auth.hasAppleIdentity !== undefined) ? null : (
              <p className="mike-delete-hint" data-testid="delete-apple-hint">
                {t("To finish removing the link, open Settings › your name › Sign in with Apple, choose this app and tap Stop Using Apple ID.")}
              </p>
            )}
            <div className="mike-delete-actions">
              <button type="button" className="mike-delete-danger mike-delete-done" data-testid="delete-finish" onClick={finish}>
                {t("Done")}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
