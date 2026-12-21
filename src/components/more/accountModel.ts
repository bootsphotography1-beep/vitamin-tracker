import { t } from "../../i18n";
import { describeSyncCompact } from "../SyncStatus";
import type { SyncViewState } from "../../lib/sync";
/** Account screen copy (Figma 303:6492). Pure, so the screen stays thin and these stay tested. */

/** "x7k2••••@privaterelay.appleid.com": the first four characters of the name, then four dots.
 *  Short names keep their first character only. Empty when there is no email. */
export function accountEmailLabel(email: string | null | undefined): string {
  const value = (email ?? "").trim();
  const at = value.indexOf("@");
  if (at <= 0) return value;
  const name = value.slice(0, at);
  const domain = value.slice(at);
  const keep = name.length > 6 ? 4 : 1;
  return `${name.slice(0, keep)}••••${domain}`;
}

/** How the Sign-in row names the account. `google` marks a linked Google identity; when Apple and Google
 *  are both linked, both are named so the copy never implies which one was used last. */
export function signInTitle(apple: boolean, hosted: boolean, google = false): string {
  if (!hosted) return t("Signed in");
  if (apple && google) return t("Signed in with Apple and Google");
  if (apple) return t("Signed in with Apple");
  if (google) return t("Signed in with Google");
  return t("Signed in with email");
}

/** The Sync row's right-hand value. Routine sync stays quiet: "Up to date" once a round trip is confirmed. */
export function syncRowValue(d: { key: string }): string {
  switch (d.key) {
    case "synced":
      return t("Up to date");
    case "syncing":
      return t("Syncing…");
    case "offline":
      return t("Offline");
    case "error":
      return "";
    case "local":
      return t("This device only");
    default:
      return t("Not yet");
  }
}

/** More's Account row: how you signed in (Figma: "Signed in with Apple"). Routine sync stays quiet; only a diary
 *  that is not backed up at all says so, because that is about where the diary lives (owner, 2026-12-14). */
export function moreAccountDetail(apple: boolean, hosted: boolean, view: SyncViewState, google = false): string {
  const who = signInTitle(apple, hosted, google);
  return view.phase === "disabled" ? t("{who} · {status}", { who, status: describeSyncCompact(view) }) : who;
}
