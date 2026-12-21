import type { DeleteAccountOutcome } from "./supabaseAuth";
import { msg, t } from "../i18n";

/** Mike never asks "are you sure?": Delete account starts at once, the page dims and the shared Undo
 *  toast runs for 5 s with a shrinking bar. Undo inside that window means nothing was ever sent. When the
 *  window ends (time runs out, another toast takes the slot, or it is dismissed) the deletion really runs.
 *
 *  For an account that signed in with Apple on iPhone, Apple's own sheet then asks to confirm once more so
 *  Mike can revoke Apple's tokens (App Store Review 5.1.1(v)). That sheet is Apple's, not a Mike prompt; if
 *  the person cancels it, nothing is deleted and they are told so.
 *
 *  If the app is closed during the 5 s window, nothing is deleted: the safe direction. */

export const ACCOUNT_DELETE_UNDO_MS = 5000;

export type AppleReauth =
  | { ok: true; authorizationCode: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; unavailable: boolean; message: string };

export interface AccountDeletionDeps {
  /** The signed-in account's id, captured before the session clears. */
  ownerId: string | null;
  /** True when Apple must confirm again before the server can revoke its tokens (native, Apple-linked). */
  needsAppleReauth: boolean;
  reauthenticateWithApple: () => Promise<AppleReauth>;
  deleteAccount: (options: { eraseLocal: true; appleAuthorizationCode?: string }) => Promise<DeleteAccountOutcome>;
  /** Wipe the diary in memory and every Mike key on the device. */
  eraseDevice: () => void;
  /** Drop the deleted account's sync state on the device. */
  forgetSyncState: (ownerId: string | null) => void;
}

export type AccountDeletionResult =
  | { status: "deleted"; alreadyDeleted: boolean; appleRevoked: boolean }
  | { status: "apple-canceled"; message: string }
  | { status: "failed"; message: string };

export const APPLE_CANCELED_MESSAGE = msg("Apple didn’t confirm, so your account wasn’t deleted.");
export const DELETE_FAILED_FALLBACK = msg("Couldn’t delete your account. Nothing was removed. Try again.");

/** Runs the deletion after the Undo window. Never throws. */
export async function runAccountDeletion(deps: AccountDeletionDeps): Promise<AccountDeletionResult> {
  let appleAuthorizationCode: string | undefined;
  if (deps.needsAppleReauth) {
    let reauth: AppleReauth;
    try {
      reauth = await deps.reauthenticateWithApple();
    } catch {
      reauth = { ok: false, canceled: false, unavailable: false, message: APPLE_CANCELED_MESSAGE };
    }
    if (!reauth.ok) return { status: "apple-canceled", message: t(APPLE_CANCELED_MESSAGE) };
    appleAuthorizationCode = reauth.authorizationCode;
  }

  let outcome: DeleteAccountOutcome;
  try {
    outcome = await deps.deleteAccount({ eraseLocal: true, ...(appleAuthorizationCode ? { appleAuthorizationCode } : {}) });
  } catch {
    return { status: "failed", message: t(DELETE_FAILED_FALLBACK) };
  }
  if (!outcome.ok) return { status: "failed", message: outcome.message || t(DELETE_FAILED_FALLBACK) };

  deps.eraseDevice();
  deps.forgetSyncState(deps.ownerId);
  return { status: "deleted", alreadyDeleted: outcome.status === "already_deleted", appleRevoked: outcome.appleRevoked === true };
}

export interface UndoWindow {
  showUndoToast: (options: {
    message: string;
    onUndo: () => void;
    onDismiss?: (reason: "timeout" | "undo" | "replaced" | "dismissed") => void;
    durationMs?: number;
    variant?: "compact" | "wide";
    countdown?: boolean;
  }) => unknown;
}

/** Starts the Undo window. `onUndone` runs if Undo is tapped; `onCommit` runs once when the window ends
 *  any other way. Exactly one of the two is ever called. */
export function startAccountDeletionWindow(
  toast: UndoWindow,
  { onUndone, onCommit }: { onUndone: () => void; onCommit: () => void },
): void {
  let settled = false;
  toast.showUndoToast({
    message: t("Account deleted"),
    variant: "compact",
    countdown: true,
    durationMs: ACCOUNT_DELETE_UNDO_MS,
    onUndo: () => {
      if (settled) return;
      settled = true;
      onUndone();
    },
    onDismiss: (reason) => {
      if (settled || reason === "undo") return;
      settled = true;
      onCommit();
    },
  });
}
