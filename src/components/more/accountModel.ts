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

export function signInTitle(apple: boolean, hosted: boolean): string {
  if (!hosted) return "Signed in on this device";
  return apple ? "Signed in with Apple" : "Signed in with email";
}

/** The Sync row's right-hand value. Routine sync stays quiet: "Up to date" once a round trip is confirmed. */
export function syncRowValue(d: { key: string }): string {
  switch (d.key) {
    case "synced":
      return "Up to date";
    case "syncing":
      return "Syncing…";
    case "offline":
      return "Offline";
    case "error":
      return "";
    case "local":
      return "This device only";
    default:
      return "Not yet";
  }
}

/** More's Account row: how you signed in (Figma: "Signed in with Apple"). Routine sync stays quiet; only a diary
 *  that is not backed up at all says so, because that is about where the diary lives (owner, 2026-12-14). */
export function moreAccountDetail(apple: boolean, hosted: boolean, view: SyncViewState): string {
  const who = signInTitle(apple, hosted);
  return view.phase === "disabled" ? `${who} · ${describeSyncCompact(view)}` : who;
}
