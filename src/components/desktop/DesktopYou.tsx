import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useAppState, type View } from "../../state/AppStateContext";
import { useAuth } from "../../state/AuthContext";
import { STORAGE_KEY } from "../../lib/storage";
import { useSyncStatus } from "../../state/SyncContext";
import { SyncStatusPanel, describeSync, describeSyncData, localOnlyTitle, thisPlace } from "../SyncStatus";
import { Icon, type IconName } from "../ui/Icon";
import { DeleteAccountSheet } from "../DeleteAccountSheet";
import "../../styles/desktop-you.css";

/** The You section list. Each row routes through the existing `navigate`
 *  action, so the phone screens behind these views are unchanged. */
export const YOU_SECTIONS: readonly { view: View; label: string; icon: IconName }[] = [
  { view: "preferences", label: "Preferences", icon: "you" },
  { view: "rhythm", label: "Rhythm", icon: "rhythm" },
  { view: "reminders", label: "Reminders", icon: "reminders" },
  { view: "timing", label: "Timing", icon: "timing" },
  { view: "education", label: "Education", icon: "education" },
  { view: "account", label: "Account", icon: "account" },
  { view: "help", label: "Help", icon: "help" },
];

/** Web-only appearance choice. Persisted per origin; "system" follows the OS. */
export const APPEARANCE_KEY = "mike:web-appearance";
export type AppearanceChoice = "system" | "light" | "dark";

export function readAppearance(): AppearanceChoice {
  try {
    const value = window.localStorage.getItem(APPEARANCE_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

/** Applies the choice to the existing `data-theme` mechanism (app.css §0). */
export function applyAppearance(choice: AppearanceChoice): void {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
}

/** Call once at boot to keep a saved choice across reloads. Not called here. */
export function applySavedAppearance(): void {
  applyAppearance(readAppearance());
}

/** Returns false when the browser refuses to store the choice. */
function persistAppearance(choice: AppearanceChoice): boolean {
  try {
    if (choice === "system") window.localStorage.removeItem(APPEARANCE_KEY);
    else window.localStorage.setItem(APPEARANCE_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

/** UTF-8 bytes of the saved payload under the diary key. Approximate: it is
 *  the whole `bloom:v1` blob (diary, foods, settings), not diary rows alone.
 *  Null when storage cannot be read. */
export function readDiaryStorageBytes(): number | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw == null) return 0;
    return new TextEncoder().encode(raw).length;
  } catch {
    return null;
  }
}

export function formatStorageSize(bytes: number | null): string {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Re-reads the size when app state changes or another tab writes the key. */
function useDiaryStorageBytes(): number | null {
  const { state } = useAppState();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STORAGE_KEY) setTick((n) => n + 1);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return useMemo(() => readDiaryStorageBytes(), [state, tick]);
}

/** Main column of the desktop You page: the section list, then the content.
 *  With no `children` it shows the built-in settings summary. When W-11 passes
 *  the existing screen for a view (PreferencesScreen, AccountScreen, …) it is
 *  rendered unchanged. On the Preferences view the summary sits above it. */
export function DesktopYouPage({ children }: { children?: ReactNode } = {}) {
  const { state, dispatch } = useAppState();
  const activeView: View = state.view === "signin" ? "account" : state.view;
  const showSummary = children == null || state.view === "preferences";

  return (
    <div className="desktop-you">
      <nav className="desktop-you-sections" aria-label="You sections">
        <h1 className="desktop-you-title">You</h1>
        <ul>
          {YOU_SECTIONS.map((section) => (
            <li key={section.view}>
              <button
                type="button"
                aria-current={activeView === section.view ? "page" : undefined}
                onClick={() => dispatch({ type: "navigate", view: section.view })}
              >
                <Icon name={section.icon} size={20} />
                <span>{section.label}</span>
                <Icon name="chevronRight" size={16} className="desktop-you-chevron" />
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="desktop-you-main">
        {showSummary ? <DesktopYouSummary /> : null}
        {children}
      </div>
    </div>
  );
}

function DesktopYouSummary() {
  return (
    <div className="desktop-you-cards">
      <AppearanceCard />
      <DataCard />
      <SyncCard />
      <AccountCard />
    </div>
  );
}

function AppearanceCard() {
  const [choice, setChoice] = useState<AppearanceChoice>(readAppearance);
  const [saveFailed, setSaveFailed] = useState(false);
  const headingId = useId();
  const groupName = useId();
  const options: { id: AppearanceChoice; label: string }[] = [
    { id: "system", label: "System" },
    { id: "light", label: "Light" },
    { id: "dark", label: "Dark" },
  ];
  const choose = (next: AppearanceChoice) => {
    setChoice(next);
    applyAppearance(next);
    setSaveFailed(!persistAppearance(next));
  };
  return (
    <section className="desktop-you-card" aria-labelledby={headingId}>
      <h2 id={headingId}><Icon name="appearance" size={20} />Appearance</h2>
      <div className="desktop-you-radios" role="radiogroup" aria-labelledby={headingId}>
        {options.map((option) => (
          <label className="desktop-you-radio" key={option.id}>
            <input type="radio" name={groupName} value={option.id} checked={choice === option.id} onChange={() => choose(option.id)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {saveFailed ? <p className="desktop-you-note desktop-you-note--error" role="alert">This browser couldn't save your choice. It applies until you reload.</p> : null}
    </section>
  );
}

function DataCard() {
  const { dispatch, state } = useAppState();
  const sync = useSyncStatus();
  const bytes = useDiaryStorageBytes();
  const headingId = useId();
  return (
    <section className="desktop-you-card" aria-labelledby={headingId}>
      <h2 id={headingId}><Icon name="lock" size={20} />Data &amp; storage</h2>
      <p>{describeSyncData(sync)}</p>
      <dl className="desktop-you-facts">
        <div><dt>Key</dt><dd><code>{STORAGE_KEY}</code> · localStorage</dd></div>
        <div><dt>Size</dt><dd>{bytes == null ? `Couldn't read ${thisPlace() === "this device" ? "this device's" : "this browser's"} storage` : `≈ ${formatStorageSize(bytes)}`}</dd></div>
        <div><dt>Entries</dt><dd>{state.diary.length.toLocaleString()} diary {state.diary.length === 1 ? "entry" : "entries"}</dd></div>
      </dl>
      <p className="desktop-you-note">The size is approximate. It counts everything saved here: diary, custom foods and settings.</p>
      <div className="desktop-you-actions">
        <button type="button" className="desktop-you-button" onClick={() => dispatch({ type: "navigate", view: "account" })}>
          <Icon name="export" size={20} />Export data
        </button>
      </div>
    </section>
  );
}

function SyncCard() {
  const { dispatch } = useAppState();
  const headingId = useId();
  return (
    <section className="desktop-you-card" aria-labelledby={headingId}>
      <h2 id={headingId}><Icon name="syncing" size={20} />Cloud sync</h2>
      <SyncStatusPanel announce onSignIn={() => dispatch({ type: "navigate", view: "signin", signinMode: "signin" })} />
    </section>
  );
}

function AccountCard() {
  const { dispatch } = useAppState();
  const auth = useAuth();
  const headingId = useId();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const signedIn = auth.status === "authenticated";
  return (
    <section className="desktop-you-card" aria-labelledby={headingId}>
      <h2 id={headingId}><Icon name="account" size={20} />Account</h2>
      {signedIn ? (
        <>
          <p>Signed in as <strong className="desktop-you-strong">{auth.user?.email || "your account"}</strong>.</p>
          <div className="desktop-you-actions">
            <button type="button" className="desktop-you-button" onClick={() => dispatch({ type: "navigate", view: "account" })}>Manage account</button>
            <button type="button" className="desktop-you-button mike-delete-entry-desktop" data-testid="you-delete-account" onClick={() => setDeleteOpen(true)}>Delete account</button>
          </div>
        </>
      ) : (
        <>
          <p>Signed out. You're using {thisPlace()} as a guest. Your diary is stored in {thisPlace()} only. Sign in to sync it to your account.</p>
          <div className="desktop-you-actions">
            <button type="button" className="desktop-you-button desktop-you-button--primary" onClick={() => dispatch({ type: "navigate", view: "signin", signinMode: "signin" })}>Sign in</button>
          </div>
        </>
      )}
      {deleteOpen ? (
        <DeleteAccountSheet
          onClose={() => setDeleteOpen(false)}
          onExport={() => {
            setDeleteOpen(false);
            dispatch({ type: "navigate", view: "account" });
          }}
        />
      ) : null}
    </section>
  );
}

/** Right-hand status panel for the You page. It reports only what the app
 *  knows today: local storage, no sync, account state and save errors. */
export function DesktopYouContext() {
  const { state } = useAppState();
  const auth = useAuth();
  const sync = useSyncStatus();
  const bytes = useDiaryStorageBytes();
  const signedIn = auth.status === "authenticated";
  const guest = sync.phase === "disabled";
  const headingId = useId();
  return (
    <aside className="desktop-you-context" aria-labelledby={headingId}>
      <header>
        <p className="desktop-you-eyebrow">Status</p>
        <h2 id={headingId}>{thisPlace() === "this device" ? "This device" : "This browser"}</h2>
      </header>
      <dl className="desktop-you-status">
        <div><dt>Data</dt><dd>{guest ? localOnlyTitle() : sync.roundTripConfirmed ? "Synced to your account" : `Stored in ${thisPlace()} until the first sync`}</dd></div>
        <div><dt>Size</dt><dd>{bytes == null ? "—" : `≈ ${formatStorageSize(bytes)}`}<small>Approximate</small></dd></div>
        <div><dt>Sync</dt><dd>{guest ? "Off · sign in to sync" : describeSync(sync).title}</dd></div>
        <div><dt>Account</dt><dd>{signedIn ? "Signed in" : "Signed out · guest, local only"}</dd></div>
        <div><dt>Other tabs</dt><dd>Reload this page to see changes made in another tab.</dd></div>
      </dl>
      {state.storageError ? (
        <div className="desktop-you-error-box" role="alert">
          <strong>Save problem</strong>
          <p>{state.storageError}</p>
        </div>
      ) : (
        <p className="desktop-you-note">No save errors.</p>
      )}
    </aside>
  );
}
