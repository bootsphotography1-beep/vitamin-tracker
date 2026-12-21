import { useEffect, useRef, useState } from "react";
import { useDisclosureState } from "../lib/disclosureState";
import { useSyncStatus, type SyncStatusApi } from "../state/SyncContext";
import type { ConflictRecord, SyncViewState } from "../lib/sync";
import { diaryPlace } from "./AdoptDeviceDiarySheet";
import { useOptionalAppState } from "../state/AppStateContext";
import { formatLoggedAmount, formatRowAmount, rescaleLoggedAmount } from "../lib/loggedAmount";
import { Icon, type IconName } from "./ui/Icon";
import { isNativeShell } from "../lib/webRoutes";
import { formatDate, isEnglish, msg, t, useT } from "../i18n";
import "../styles/sync-status.css";

/** English keeps the device's own regional format, as it always has; other languages use the app language. */
function localeDate(at: Date, options: Intl.DateTimeFormatOptions, kind: "time" | "date" | "both"): string {
  if (!isEnglish()) return formatDate(at, options);
  if (kind === "time") return at.toLocaleTimeString(undefined, options);
  if (kind === "date") return at.toLocaleDateString(undefined, options);
  return at.toLocaleString(undefined, options);
}

/** Shared sync status for the web rail, the web You page and the phone Account screen (ticket S-03).
 *  Reads `useSyncStatus()` only; it never starts or changes a sync itself.
 *
 *  Copy rule: "Synced to your account" appears ONLY when `roundTripConfirmed` is true. Before that a
 *  signed-in user sees "Signed in — first sync pending", and a guest sees "Stored in this browser only". */

export type SyncKey = "local" | "pending" | "synced" | "syncing" | "offline" | "error";

export interface SyncDescription {
  key: SyncKey;
  /** Short line, e.g. "Synced · 2:41 PM". Used by the rail and the panel heading. */
  title: string;
  /** One sentence of context for the panel. Never a raw error code or token. */
  detail: string;
  icon: IconName;
  /** Spin the glyph while syncing (CSS only applies it when motion is allowed). */
  spin: boolean;
  /** The sign-in expired: offer "Sign in again". Syncing itself is automatic and has no button. */
  signInAgain: boolean;
  /** Set only on "synced" when the goals / recipes / preferences / saved portions are NOT on the account (the
   *  documents table is not there, or their last sync failed): the diary is synced, those are on this device only. */
  documentsCaveat?: string;
}

export const SYNCED_COPY = msg("Synced to your account");
export const LOCAL_ONLY_TITLE = msg("Stored in this browser only");
export const LOCAL_ONLY_TITLE_NATIVE = msg("Stored here only");

/** Where the diary lives: "this device" inside the iPhone/iPad app, "this browser" on the web. */
export function thisPlace(): "this device" | "this browser" {
  return isNativeShell() ? "this device" : "this browser";
}
/** The guest storage title for the current platform (web keeps the browser wording). */
export function localOnlyTitle(): string {
  return isNativeShell() ? t(LOCAL_ONLY_TITLE_NATIVE) : t(LOCAL_ONLY_TITLE);
}
export const DOCUMENTS_LOCAL_ONLY = msg("goals & recipes saved here only");
export const DOCUMENTS_NOT_SYNCED = msg("goals & recipes not synced yet");
export const FIRST_SYNC_PENDING_TITLE = msg("Signed in — first sync pending");

const SIGN_IN_EXPIRED = msg("Your sign-in expired. Sign in again to sync.");
export const OFFLINE_TITLE = msg("Offline · changes saved here");

/** The owner's copy for a stopped sync (2026-12-04): the app has no reload, so the native shell says close and reopen. */
export function stalledCopy(): string {
  return isNativeShell()
    ? t("Sync stopped. Close and reopen Mike to try again.")
    : t("Sync stopped. Reload the page to try again.");
}

/** "Couldn't sync · trying again (2 of 5)". */
export function retryingTitle(attempt: number, of: number): string {
  return t("Couldn't sync · trying again ({attempt} of {of})", { attempt, of });
}

/** "2:41 PM" for today, otherwise "Dec 2, 2:41 PM". */
export function formatSyncTime(ms: number, now: number = Date.now()): string {
  const at = new Date(ms);
  const ref = new Date(now);
  const sameDay = at.getFullYear() === ref.getFullYear() && at.getMonth() === ref.getMonth() && at.getDate() === ref.getDate();
  return sameDay
    ? localeDate(at, { hour: "numeric", minute: "2-digit" }, "time")
    : localeDate(at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }, "both");
}

/** Pure mapping from the hook's view to what the UI shows. Exported for tests. */
export function describeSync(view: SyncViewState, now: number = Date.now()): SyncDescription {
  const guest = view.phase === "disabled";
  if (guest) {
    return {
      key: "local",
      title: localOnlyTitle(),
      detail: t("Sign in to sync your diary to your account."),
      icon: "lock",
      spin: false,
      signInAgain: false,
    };
  }

  const pending = view.pendingCount;
  const pendingLine = pending > 0 ? t("{pending, plural, one {# change waiting to sync.} other {# changes waiting to sync.}}", { pending }) : "";
  const blocked = view.blockedCount;

  if (view.stalled) {
    return {
      key: "error",
      title: stalledCopy(),
      detail: isNativeShell()
        ? t("Your changes are saved here and will go out once sync starts again.")
        : t("Your changes are saved in this browser and will go out once sync starts again."),
      icon: "warning",
      spin: false,
      signInAgain: false,
    };
  }

  if (view.error?.kind === "signed-out") {
    return { key: "error", title: t("Error"), detail: t(SIGN_IN_EXPIRED), icon: "warning", spin: false, signInAgain: true };
  }

  if (view.phase === "offline") {
    return {
      key: "offline",
      title: t(OFFLINE_TITLE),
      detail: pending > 0
        ? t("{pending, plural, one {# change saved here. They sync as soon as you're back online.} other {# changes saved here. They sync as soon as you're back online.}}", { pending })
        : t("Changes sync as soon as you're back online."),
      icon: "offline",
      spin: false,
      signInAgain: false,
    };
  }

  if (view.retrying) {
    return {
      key: "error",
      title: retryingTitle(view.retrying.attempt, view.retrying.of),
      detail: blocked > 0
        ? t("{blocked, plural, one {# change your account didn't accept. Mike tries it again automatically.} other {# changes your account didn't accept. Mike tries them again automatically.}}", { blocked })
        : t("Your changes are saved here. Mike tries again automatically."),
      icon: "warning",
      spin: false,
      signInAgain: false,
    };
  }

  if (view.phase === "error" || blocked > 0) {
    const detail = blocked > 0
      ? t("{blocked, plural, one {# change your account didn't accept. Mike tries it again automatically.} other {# changes your account didn't accept. Mike tries them again automatically.}}", { blocked })
      : t("Sync didn't finish. Your changes are saved here and will try again.");
    return { key: "error", title: t("Error"), detail, icon: "warning", spin: false, signInAgain: false };
  }

  if (view.phase === "syncing" || view.moreToPull) {
    return {
      key: "syncing",
      title: t("Syncing…"),
      detail: view.moreToPull ? t("Pulling more changes from your account.") : t("Checking your account for changes."),
      icon: "syncing",
      spin: true,
      signInAgain: false,
    };
  }

  if (view.roundTripConfirmed) {
    // D1-R2: the diary is synced, but if the account cannot take the goals / recipes / preferences / portions (the
    // documents table is missing, or their last sync failed) they are on this device only — never say "Synced" alone.
    const docsState = view.documents?.state;
    const caveat = docsState === "unavailable" ? t(DOCUMENTS_LOCAL_ONLY) : docsState === "error" ? t(DOCUMENTS_NOT_SYNCED) : undefined;
    const word = caveat ? t("Diary synced") : t("Synced");
    const title = view.lastSyncedAt == null ? word : t("{word} · {time}", { word, time: formatSyncTime(view.lastSyncedAt, now) });
    const base = caveat ? t("Your diary is synced to your account; {caveat}", { caveat }) : t(SYNCED_COPY);
    return {
      key: "synced",
      title,
      ...(caveat ? { documentsCaveat: caveat } : {}),
      detail: pending > 0 ? t("{base}. {pendingLine}", { base, pendingLine }) : caveat ? t("{base}.", { base }) : base,
      icon: "check",
      spin: false,
      signInAgain: false,
    };
  }

  return {
    key: "pending",
    title: t(FIRST_SYNC_PENDING_TITLE),
    detail: pending > 0
      ? (isNativeShell()
        ? t("Your diary is stored here until the first sync finishes. {pendingLine}", { pendingLine })
        : t("Your diary is stored in this browser until the first sync finishes. {pendingLine}", { pendingLine }))
      : (isNativeShell()
        ? t("Your diary is stored here until the first sync finishes.")
        : t("Your diary is stored in this browser until the first sync finishes.")),
    icon: "info",
    spin: false,
    signInAgain: false,
  };
}

/** One short phrase for a settings row (M2-D1): what the account's backup is doing right now. Derived from the same
 *  description as the rail and the panel, so it can never claim more than they do. A guest (or an on-device account,
 *  or demo data) is NOT backed up and says so. */
export function describeSyncCompact(view: SyncViewState, now: number = Date.now()): string {
  const d = describeSync(view, now);
  switch (d.key) {
    case "local":
      return t("Not backed up");
    case "pending":
      return t("First sync pending");
    case "error":
      return d.signInAgain ? t("Sign in again to sync") : view.stalled || view.retrying ? d.title : t("Couldn't sync · trying again");
    default:
      // "Synced · 2:41 PM", "Syncing…", "Offline – will sync"; with a documents caveat: "Diary synced · 2:41 PM · goals & recipes on this device only"
      return d.documentsCaveat ? t("{title} · {caveat}", { title: d.title, caveat: d.documentsCaveat }) : d.title;
  }
}

/** Routine sync is silent (owner, 2026-12-14: "Remove the always-on 'syncing' indicator. Show only a small error state
 *  when a sync fails"). The short phrase for a sync that actually failed, or null while everything is fine: synced,
 *  syncing, first sync pending, offline (changes wait on the device and go out by themselves) and guests all return
 *  null. The Account page's panel still describes every state in full. */
export function syncProblem(view: SyncViewState, now: number = Date.now()): string | null {
  if (view.phase === "disabled") return null;
  const d = describeSync(view, now);
  if (d.key !== "error") return null;
  if (d.signInAgain) return t("Sign in again to sync");
  if (view.stalled) return t("Sync stopped");
  return t("Couldn't sync");
}

/** The phone's Account row detail: who is signed in. Routine sync says nothing here (owner, 2026-12-14); an account
 *  whose diary is not backed up at all (on-device account or demo data) still says so, because that is about where the
 *  diary lives, not a sync in progress. A failed sync shows as the row's warning notice (`syncProblem`) instead. */
export function accountDetail(email: string | null | undefined, view: SyncViewState): string {
  const who = email || t("Signed in here");
  return view.phase === "disabled" ? t("{who} · {status}", { who, status: describeSyncCompact(view) }) : who;
}

/** The short, honest sentence for the You page's Data & storage card. */
export function describeSyncData(view: SyncViewState): string {
  const d = describeSync(view);
  if (view.phase === "disabled") return t("{title}. Sign in to sync your diary to your account.", { title: localOnlyTitle() });
  if (d.key === "synced") {
    return d.documentsCaveat
      ? (isNativeShell()
        ? t("Your diary is synced to your account; {caveat}. A copy also stays here.", { caveat: d.documentsCaveat })
        : t("Your diary is synced to your account; {caveat}. A copy also stays in this browser.", { caveat: d.documentsCaveat }))
      : (isNativeShell()
        ? t("Synced to your account. A copy also stays here.")
        : t("Synced to your account. A copy also stays in this browser."));
  }
  return isNativeShell()
    ? t("Signed in — first sync pending. Your diary is stored here until it syncs.")
    : t("Signed in — first sync pending. Your diary is stored in this browser until it syncs.");
}

/** R5-D1LEGACY: the short line for guest data still on the device ("This iPhone's diary isn't on your account yet"), or null. */
export function describeAdoptionLine(view: SyncViewState): string | null {
  if (!view.adoption) return null;
  const place = diaryPlace();
  return place === "browser" ? t("This browser’s diary isn’t on your account yet.") : t("Your diary isn’t on your account yet.");
}

/** Owner (2026-12-04, "set aside is best"): changes the server kept refusing after every automatic attempt are kept on this
 *  device, out of the push queue, and never sent again. One quiet line under the status; no button, no notice. */
export function describeSetAside(view: SyncViewState): string | null {
  const count = view.setAsideCount ?? 0;
  if (count <= 0 || view.phase === "disabled") return null;
  return t("{count, plural, one {1 change couldn't be saved to your account. It's kept here.} other {# changes couldn't be saved to your account. They're kept here.}}", { count });
}

/** R5-S02: "1 change kept as a copy" (the changes another device beat; nothing was dropped), or null. */
export function describeKeptCopies(view: SyncViewState): string | null {
  const count = view.keptCopies?.count ?? 0;
  return count > 0 ? t("{count, plural, one {# change kept as a copy} other {# changes kept as copies}}", { count }) : null;
}

/** The sentence above the kept list: a change another device beat is kept here, not sent; a value of another device that this
 *  device's later edit replaced is kept here too (R6-SYNC). */
export function keptNote(records: readonly ConflictRecord[], count: number = records.length): string {
  const replaced = records.filter((record) => record.replaced).length;
  if (replaced === 0) {
    return count === 1
      ? t("Another device changed this first, so your version is kept here, not sent.")
      : t("Another device changed these first, so your version is kept here, not sent.");
  }
  if (replaced === records.length) {
    return count === 1
      ? t("Your edit replaced a version from another device. It is kept here as a copy.")
      : t("Your edit replaced versions from another device. They are kept here as copies.");
  }
  return t("Another device changed some of these first, so your version is kept here, not sent. Your edit replaced a version from another device for the rest; that version is kept here too.");
}

/** One kept copy in words: what it was, and when it was made on this device. */
export function describeKeptRecord(
  record: ConflictRecord,
  now: number = Date.now(),
  /** The amount this entry was logged in ("5.5 oz"), when this device still has the entry. A kept copy only carries
   *  grams, which are the nutrition basis, so without the entry no quantity is shown rather than a converted one. */
  loggedText?: string | null,
): { what: string; when: string } {
  const made = Date.parse(record.madeAt);
  const when = Number.isFinite(made) && made > 0 ? formatSyncTime(made, now) : t("earlier");
  const mark = record.replaced ? t("removed on the other device") : t("removed here");
  if (record.kind === "custom_food") return { what: record.deleted ? t("{what} ({mark})", { what: record.name, mark }) : record.name, when };
  const day = record.date ? new Date(`${record.date}T12:00:00`) : null;
  const dayText = day && Number.isFinite(day.getTime()) ? localeDate(day, { month: "short", day: "numeric" }, "date") : record.date;
  const detail = [dayText, record.meal, loggedText ?? (record.grams != null ? `${record.grams} g` : null)].filter(Boolean).join(" · ");
  const base = detail ? `${record.name} · ${detail}` : record.name;
  return { what: record.deleted ? t("{what} ({mark})", { what: base, mark }) : base, when };
}

const ANNOUNCE: Partial<Record<SyncKey, string>> = {
  error: msg("Sync problem. Your changes are kept here."),
  offline: msg("Offline. Changes are saved here and sync when you're back online."),
};

/** Polite announcements on status CHANGES only. Syncing and ordinary successful runs are silent, so the
 *  background pulls never speak. "Back in sync." is said only when leaving error or offline. */
export function useSyncAnnouncement(key: SyncKey, enabled: boolean): string {
  const previous = useRef<SyncKey | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (key === "syncing") return;
    const before = previous.current;
    previous.current = key;
    if (!enabled || before === null || before === key) return;
    const text = ANNOUNCE[key];
    if (text) setMessage(t(text));
    else if ((before === "error" || before === "offline") && key === "synced") setMessage(t("Back in sync."));
    else setMessage("");
  }, [key, enabled]);
  return message;
}

/** True at 1024 px and up, where the rail's status line is visible. */
function useWideViewport(): boolean {
  const query = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : true));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    const onChange = () => setWide(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return wide;
}

function StatusGlyph({ d }: { d: SyncDescription }) {
  return <Icon name={d.icon} size={16} className={`sync-status-glyph sync-status-glyph--${d.key}${d.spin ? " sync-status-glyph--spin" : ""}`} />;
}

/** The rail's line (≥1024 px). Quiet while sync works: nothing shows for synced, syncing, pending or offline. A failed
 *  sync gets one small warning line (the retry count or the stopped copy when there is one); a guest keeps the note
 *  that the diary is stored here only, which is about storage, not sync activity. The polite live region stays
 *  mounted, so screen readers still hear a problem and its recovery. */
export function SyncStatusLine() {
  useT();
  const sync = useSyncStatus();
  const d = describeSync(sync);
  const message = useSyncAnnouncement(d.key, true);
  const problem = syncProblem(sync);
  const line = d.key === "local" ? d.title : problem && (sync.stalled || sync.retrying) ? d.title : problem;
  return (
    <div className="rail-local-note sync-status-rail" data-sync-state={d.key} data-sync-quiet={line ? undefined : "true"}>
      {line ? (
        <span className="sync-status-rail-line">
          <StatusGlyph d={d} />
          <span>{line}</span>
        </span>
      ) : null}
      <span className="sync-status-sr" role="status" aria-live="polite">{message}</span>
    </div>
  );
}

export interface SyncStatusPanelProps {
  /** Phone Account screen and the narrow web You page: announce here (the rail is hidden below 1024 px). */
  announce?: boolean;
  /** Called by "Sign in again" when the sign-in expired. */
  onSignIn?: () => void;
}

/** Status panel. Syncing is automatic (a failed run is tried again 5 times, then sync stops and the copy says to reload), so there
 *  is no "Sync now" and no Retry: the only control is Sign in again (an expired sign-in). Guests get the local-only copy and NO controls. */
export function SyncStatusPanel({ announce, onSignIn }: SyncStatusPanelProps = {}) {
  const t = useT();
  const sync: SyncStatusApi = useSyncStatus();
  const wide = useWideViewport();
  const d = describeSync(sync);
  const guest = sync.phase === "disabled";
  const message = useSyncAnnouncement(d.key, (announce ?? true) && !wide);
  const [keptOpen, setKeptOpen] = useDisclosureState<boolean>("sync-status-kept", false);
  const appState = useOptionalAppState();
  /** A kept copy keeps the unit its entry is logged in here ("5.5 oz"), scaled to the kept grams. */
  const loggedTextFor = (record: ConflictRecord): string | null => {
    const entry = appState?.state.diary.find((e) => e.id === record.id);
    if (!entry) return null;
    if (record.grams == null) return formatRowAmount(entry);
    return formatLoggedAmount(rescaleLoggedAmount(entry, record.grams));
  };
  const kept = describeKeptCopies(sync);
  const adoptionLine = describeAdoptionLine(sync);
  const setAsideLine = describeSetAside(sync);
  return (
    <div className="sync-status" data-sync-state={d.key}>
      <p className="sync-status-title">
        <StatusGlyph d={d} />
        <span>{d.title}</span>
      </p>
      <p className="sync-status-detail">{d.detail}</p>
      {setAsideLine ? (
        <p className="sync-status-note sync-status-note--quiet" data-testid="sync-set-aside">
          {setAsideLine}
        </p>
      ) : null}
      {adoptionLine ? (
        <p className="sync-status-note" data-testid="sync-adoption-line">
          {adoptionLine}{" "}
          <button type="button" className="sync-status-link" onClick={sync.openAdoption}>
            {t("Review")}
          </button>
        </p>
      ) : null}
      {kept && sync.keptCopies ? (
        <div className="sync-status-kept" data-testid="sync-kept-copies">
          <p className="sync-status-note">
            {kept} ·{" "}
            <button type="button" className="sync-status-link" aria-expanded={keptOpen} onClick={() => setKeptOpen(!keptOpen)}>
              {keptOpen ? t("Hide") : t("Review")}
            </button>
          </p>
          {keptOpen ? (
            <>
              <p className="sync-status-detail">{keptNote(sync.keptCopies.records, sync.keptCopies.count)}</p>
              <ul className="sync-status-kept-list">
                {sync.keptCopies.records.slice(0, 8).map((record) => {
                  const line = describeKeptRecord(record, Date.now(), record.kind === "entry" ? loggedTextFor(record) : null);
                  return (
                    <li key={`${record.replaced ? "replaced" : "lost"}:${record.kind}:${record.id}:${record.localVersion}`}>
                      <span>{line.what}</span>
                      <span className="sync-status-kept-when">{line.when}</span>
                    </li>
                  );
                })}
              </ul>
              {sync.keptCopies.count > 8 ? <p className="sync-status-detail">{t("and {count} more", { count: sync.keptCopies.count - 8 })}</p> : null}
              <div className="sync-status-actions">
                <button
                  type="button"
                  className="sync-status-button"
                  onClick={() => {
                    sync.dismissKeptCopies();
                    setKeptOpen(false);
                  }}
                >
                  {t("Dismiss")}
                </button>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {guest || !(d.signInAgain && onSignIn) ? null : (
        <div className="sync-status-actions">
          <button type="button" className="sync-status-button sync-status-button--primary" onClick={onSignIn}>
            {t("Sign in again")}
          </button>
        </div>
      )}
      <span className="sync-status-sr" role="status" aria-live="polite">{message}</span>
    </div>
  );
}
