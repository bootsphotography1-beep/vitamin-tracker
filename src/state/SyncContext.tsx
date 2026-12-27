/** S-02 · sync for signed-in account holders (plan §8.3), wired into app state.
 *
 *  `SyncProvider` sits inside `AppStateProvider` (and under `AuthProvider`). For a GUEST (signed out, an
 *  on-device account, or a build with no cloud config) it creates nothing: no engine, no timers, no
 *  listeners, ZERO network calls. For a signed-in cloud account it owns one `SyncController`
 *  (`src/lib/sync/controller.ts`) that:
 *    - starts a run on sign-in, window focus, `visibilitychange` → visible, `online`, every 8 s while
 *      visible (30 s while the live connection is joined), a live Supabase Realtime nudge, and a debounced push about
 *      half a second after a local change. There is NO manual "Sync now": it all happens by itself;
 *    - turns every change of the diary / custom foods into outbox ops (add, edit → edit_version + 1,
 *      delete → soft delete, undo → restore) — it watches the reducer's state transitions, so every
 *      writer (Add food, Quick Log, first meal, Undo, backup restore, other tabs) is covered;
 *    - merges pulled rows into bloom:v1 and mirrors them into state with `syncApplied`;
 *    - guest data (diary rows, custom foods, goals, preferences, recipes, saved portions that NO account owns) is never
 *      taken by a sign-in. The first account to sign in is asked once, "Add this iPhone's diary to your account?"
 *      (`AdoptDeviceDiarySheet`, mounted below): Add unions the diary with the account diary and records exactly one
 *      `guest_migrations` row; Keep leaves it on the device for good (R5-D1LEGACY, src/lib/sync/adoption.ts);
 *    - keeps ONE writer across tabs (the engine's per-account lock);
 *    - on sign-out stops, clears outbox / cursors / confirmed ledger / status / credentials and KEEPS the
 *      local diary (see "LAST-SYNCED SNAPSHOT" below for the one thing that is deliberately kept).
 *
 *  ── LAST-SYNCED SNAPSHOT (S-02-R2, reworked in S-02-R3; the one deviation from "sign-out clears sync state") ──
 *
 *  Clearing the shadow ledger at sign-out made an edit or a delete done while signed out invisible. So
 *  sign-out keeps ONE inert, device-level key (`mike:sync:last-synced:v1`): the owner's ledger (entry /
 *  custom-food id → edit_version + the content the account last held), the ids of changes that were still
 *  queued, and (S-02-R3) the JOURNAL below. No token, no outbox, no cursor, no status; the key name carries
 *  no account id.
 *
 *  What the device did while signed out is NOT inferred from "this row is missing":
 *    - JOURNAL. While no account syncs, the provider writes every diary / custom-food change the user makes
 *      into the snapshot, at that moment: edit → {base edit_version, made_at}, delete → tombstone {base, made_at},
 *      add → {made_at}. (A row added and removed again leaves nothing. Sample/demo data is never journaled. A
 *      guest with no snapshot journals nothing and writes no key.)
 *    - On re-sign-in of the SAME account the snapshot is its ledger again. A row is removed on the account only
 *      if the user removed it (journal) or it is still on the device in a form that ends the old row (another
 *      food); a row that is merely missing is never a deletion. Without a journal (the diary was changed by
 *      something this app did not observe) a diary that lost most of its rows counts as REPLACED, not deleted.
 *      Rows missing without proof stay on the account and come back; the view says `{ kind: "unknown" }`.
 *    - COMPARE-AND-SET. A signed-out edit or removal is sent only if the account's row is still at the
 *      edit_version the device last saw (`base`): the controller reads the row first. If the account moved on
 *      (another device edited / deleted it) NOTHING is overwritten or deleted: the account's copy is applied
 *      here as a pull would, the local copy is kept as an inert conflict record in the ledger, reported via
 *      `onOverridden`, and counted in `signedOutChanges.conflicts`. A check that cannot be made (offline,
 *      expired sign-in) keeps the change pending (`pendingCount`) and is retried by every run.
 *      The change is stamped with when the user made it (journal) or, if the device did not record it, the
 *      sign-out time — never the re-sign-in time. (The wire `updated_at` is still stamped by the engine at push
 *      time, because the pull cursor orders by arrival; the compare-and-set above is what no longer depends on it.)
 *    - PROVENANCE. Every sign-out also records which account each row on the device belongs to
 *      (`shadow.foreign`). Rows of ANOTHER account are never pushed to this one, are never edited or tombstoned
 *      for it, and the knowledge survives that account's own sign-out. Guest-created rows (no owner) still
 *      follow the documented first-sign-in union.
 *    - ANOTHER account signs in: the snapshot's ledger and journal are discarded (its rows are only remembered
 *      as foreign) and it gets the normal first-sign-in union.
 *    - If nothing can be determined safely (no snapshot for an account that handed the diary over before, an
 *      unreadable snapshot, or NONE of its rows exists on the device any more: cleared data or a replaced
 *      diary) nothing is removed on either side: the device diary and the account diary are unioned, and
 *      `signedOutChanges: { kind: "unknown" }` says so.
 *
 *  ── READ API for the status UI (ticket S-03; this file builds no UI) ──────────────────────────────
 *
 *    const sync = useSyncStatus();
 *
 *    sync.phase               "idle" | "syncing" | "offline" | "error" | "disabled"
 *                             disabled = guest / on-device account / no cloud config (nothing syncs).
 *                             offline  = no answer from the service, or the browser says it is offline;
 *                                        queued changes stay queued ("Offline – will sync").
 *                             error    = the service answered with a problem, or the sign-in expired.
 *    sync.lastSyncedAt        epoch ms of the last FULL round trip, or null.
 *    sync.moreToPull          the last pull stopped at its page cap; the next run continues.
 *    sync.pendingCount        local changes not yet confirmed by the server (includes signed-out edits and
 *                             removals still waiting for their check against the account).
 *    sync.blockedCount        changes the server refused (each automatic attempt reopens them).
 *    sync.setAsideCount       optional. Changes the server kept refusing through all five automatic attempts: kept on this device, out
 *                             of the push queue for good, never sent again (the quiet line "1 change couldn't be saved to your
 *                             account. It's kept on this device."). Sync stays healthy. Omitted when 0.
 *    sync.error               { kind, message } | null.
 *    sync.roundTripConfirmed  true ONLY after a successful push + pull round trip for the signed-in
 *                             account in this session. Say "Synced to your account" only when this is
 *                             true; before that the diary is still "stored in this browser".
 *    sync.migration           "none" | "pending" | "completed" (guest diary hand-over).
 *    sync.signedOutChanges    optional. { kind: "carried", edited, removed, added, conflicts? }: this device was
 *                             edited while signed out and the account got those changes on sign-in;
 *                             `conflicts` (omitted when 0) = changes NOT sent because another device changed
 *                             the same row meanwhile (the account's copy was kept); or
 *                             { kind: "unknown" }: the device cannot tell, both copies were kept.
 *    sync.keptCopies          optional (S-02-R5). { count, records }: local changes that lost to another device's change and are
 *                             KEPT as copies on this device, never dropped ("1 change kept as a copy"). `records` are the newest
 *                             50 ({ kind, id, name, date?, grams?, meal?, madeAt, localVersion, remoteVersion, deleted? }); a
 *                             signed-in edit or delete that met another device's change, or a signed-out edit whose row moved.
 *                             Persists across reloads until `dismissKeptCopies()`.
 *    sync.unattributedCount   optional (S-02-R5). Rows on this device that no account may receive because nothing proves whose
 *                             they are; they are NOT backed up. Omitted when 0.
 *    sync.adoption            optional (R5-D1LEGACY). { entries, customFoods, recipes, savedPortions, goals, preferences }: this
 *                             device holds GUEST data and the signed-in account has not answered the question yet. Nothing of
 *                             it is sent until `adoptGuestData()`. Omitted when there is nothing to ask or the account kept it.
 *    sync.adoptionOpen        the question is showing (Escape closes it without an answer: `closeAdoption()`; it is asked
 *                             again at the next start; `openAdoption()` re-opens it from the status panel's "Review").
 *    sync.adoptGuestData()    Add: stamp the guest data to the account and send it (one `guest_migrations` row).
 *    sync.keepGuestData()     Keep on this device only: never sent; this account is not asked again.
 *    sync.dismissKeptCopies() the person has seen the kept copies: forget them.
 *    sync.retrying            optional. { attempt, of }: a run failed and automatic attempt `attempt` of `of` (5, 10, 20, 40, 80 s
 *                             apart) is waiting or running. No Retry button: it tries again by itself.
 *    sync.stalled             optional. The fifth attempt failed too: every automatic attempt and the poll stopped. The status
 *                             line says to reload (the iOS app: close and reopen); a one-time notice says it too. A reload starts fresh.
 *
 *  Outside a `SyncProvider` the hook returns the `disabled` state, so UI can render without one. */

import { t } from "../i18n";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getMealConfig, saveMealConfig, subscribeMealConfig, type MealConfig } from "../lib/diaryMeals";
import { getFoodResolver } from "../lib/foods";
import { getAccessCredentials, readSupabaseConfig } from "../lib/supabaseAuth";
import {
  browserStore,
  createSyncController,
  DISABLED_VIEW,
  isUuid,
  type AutoSyncOptions,
  type CredentialsProvider,
  type DocKey,
  type DocumentsLocal,
  recordSignedOutChange,
  type KeyValueStore,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
  type SyncLock,
  signOutOwnerSyncState,
  clearOwnerSyncState,
  clearSessionOwner,
  DOCUMENTS_CHANGED_EVENT,
  retireOwnerSyncState,
  LAST_SYNCED_KEY,
  ROW_OWNERS_KEY,
  type SyncControllerOptions,
  type SyncViewState,
} from "../lib/sync";
import {
  commitState,
  readRawState,
  readSnapshot,
  revOfStamp,
  sanitizeCustomRecipes,
  sanitizePersistedState,
  type Preferences,
} from "../lib/storage";
import { PROFILE_STORAGE_KEY, clearProfile, loadProfile, saveProfile } from "../lib/nutrientReference";
import { toPersisted, useAppState, type AppState } from "./AppStateContext";
import { useAuth, type LocalTeardown } from "./AuthContext";
import { AdoptDeviceDiarySheet } from "../components/AdoptDeviceDiarySheet";
import { SyncStalledNotice } from "../components/SyncStalledNotice";
import { BottomStackHost } from "../components/BottomStack";
import {
  SHADOW_FOOD_REALTIME_TABLES,
  attachShadowFoods,
  createSuggestionPullGate,
  detachShadowFoods,
  readBloodBuddySuggestionsEnabled,
} from "../lib/shadowFoods";

export type { SyncUiPhase, SyncViewState } from "../lib/sync";

export interface SyncStatusApi extends SyncViewState {
  /** R5-D1LEGACY: the "Add this iPhone's diary to your account?" question is open (it is waiting AND not closed with Escape). */
  adoptionOpen: boolean;
  /** Re-open the question after Escape (the status panel's "Review"). */
  openAdoption(): void;
  /** Close the question without answering: nothing is stored, it is asked again at the next start. */
  closeAdoption(): void;
  /** Add: the guest diary and documents become this account's and are sent. */
  adoptGuestData(): Promise<void>;
  /** Keep on this device only: never sent, this account is not asked again. */
  keepGuestData(): void;
  /** Forget the kept copies (`keptCopies`) once the person has seen them. */
  dismissKeptCopies(): void;
}

const NOOP_API: SyncStatusApi = Object.freeze({
  ...DISABLED_VIEW,
  adoptionOpen: false,
  openAdoption: () => undefined,
  closeAdoption: () => undefined,
  adoptGuestData: async () => undefined,
  keepGuestData: () => undefined,
  dismissKeptCopies: () => undefined,
});

const SyncContext = createContext<SyncStatusApi>(NOOP_API);

/** The status for the sync UI. See the comment block at the top of this file. */
export function useSyncStatus(): SyncStatusApi {
  return useContext(SyncContext);
}

export interface SyncProviderProps {
  children: ReactNode;
  /** Cloud config. Defaults to the build's `VITE_SUPABASE_*`; tests inject one. */
  config?: { url: string; anonKey: string; configured?: boolean } | null;
  fetchImpl?: typeof fetch;
  /** Defaults to the stored auth session (read without side effects). */
  getCredentials?: CredentialsProvider;
  lock?: SyncLock;
  store?: KeyValueStore | null;
  fallbackStore?: KeyValueStore | null;
  now?: () => number;
  intervalMs?: number;
  minIntervalMs?: number;
  enqueueDelayMs?: number;
  autoSync?: boolean;
  autoSyncOptions?: AutoSyncOptions;
  /** The live Realtime trigger. OFF by default (the owner chose the 8 s poll on 2026-12-04); tests may pass a mock socket. */
  realtime?: SyncControllerOptions["realtime"];
  /** How often to look for an edit to the goals profile (it has no change event). Tests only. */
  documentsWatchMs?: number;
}

/** The session the auth layer persisted, renewed with its refresh token when the access token is
 *  expired / near expiry or the server just rejected it (`forceRefresh`). A dead refresh token or an
 *  on-device account yields null (the engine reports "sign in"); an unreachable auth service throws, so
 *  the run ends as "offline" and the session is kept. */
export const storedSessionCredentials: CredentialsProvider = (opts) => getAccessCredentials(opts);

function sessionStoreOrNull(): KeyValueStore | null {
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** `useAuth` throws outside an AuthProvider (some tests mount the app without one): that is a guest. */
function useAuthOrGuest(): { userId: string | null; consumeEraseLocal?: () => LocalTeardown } {
  try {
    const auth = useAuth();
    const id = auth.status === "authenticated" ? auth.user?.id : null;
    return { userId: id && isUuid(id) ? id : null, consumeEraseLocal: auth.consumeEraseLocal };
  } catch {
    return { userId: null };
  }
}

const DIETS = new Set(["none", "vegetarian", "vegan"]);
const EXCLUSIONS = new Set(["dairy", "eggs", "fish", "peanuts", "treeNuts", "gluten", "meat"]);

/** A diet preference read from the account (or disk) narrowed to the shape the app understands. */
function cleanPreferences(raw: unknown): Preferences {
  const value = (raw && typeof raw === "object" ? raw : {}) as { diet?: unknown; exclusions?: unknown };
  const diet = typeof value.diet === "string" && DIETS.has(value.diet) ? (value.diet as Preferences["diet"]) : "none";
  const exclusions = (Array.isArray(value.exclusions) ? value.exclusions : []).filter(
    (tag): tag is Preferences["exclusions"][number] => typeof tag === "string" && EXCLUSIONS.has(tag),
  );
  return { diet, exclusions: [...new Set(exclusions)] };
}

/** The same-tab nutrition-profile hook only listens for `storage` events, which a tab never gets for its own write. */
function announceProfileChange(): void {
  try {
    window.dispatchEvent(new StorageEvent("storage", { key: PROFILE_STORAGE_KEY, storageArea: window.localStorage }));
  } catch {
    // an environment without StorageEvent: the profile shows on the next read
  }
}

export function SyncProvider({ children, ...props }: SyncProviderProps) {
  const { state, dispatch } = useAppState();
  const { userId: authOwner, consumeEraseLocal } = useAuthOrGuest();
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const propsRef = useRef(props);
  propsRef.current = props;
  const controllerRef = useRef<SyncController | null>(null);
  const controllerHolder = useRef<{ current: SyncController | null; listeners: Set<() => void> }>({ current: null, listeners: new Set() });

  const config = props.config === undefined ? readSupabaseConfig() : props.config;
  const cloud = !!config && !!config.url && !!config.anonKey && config.configured !== false;
  // Demo data is sample food: it never syncs, and leaving demo mode must not look like a sign-out.
  const active = cloud && !!authOwner && !state.demo ? authOwner : null;

  /* ---- sign-out (or switching accounts): forget the previous account's sync state, keep the diary ---- */
  const lastAuthOwner = useRef<string | null>(authOwner);
  useEffect(() => {
    const previous = lastAuthOwner.current;
    lastAuthOwner.current = authOwner;
    // Signed out (or an on-device account) is observed: no account's uninterrupted session reaches past this point, so a
    // row made from here on is never claimed for the account that signed in before (S-02-R5).
    if (!authOwner) {
      const p = propsRef.current;
      clearSessionOwner([p.store === undefined ? browserStore() : p.store, p.fallbackStore === undefined ? sessionStoreOrNull() : p.fallbackStore]);
    }
    if (previous && previous !== authOwner) {
      const p = propsRef.current;
      const stores = [p.store === undefined ? browserStore() : p.store, p.fallbackStore === undefined ? sessionStoreOrNull() : p.fallbackStore];
      // Account deletion that erases this device (`signOut({ eraseLocal })`): never write the inert last-synced
      // snapshot at all, and drop the row-owner registry and every per-account baseline (outbox, shadow, docs).
      const teardown = consumeEraseLocal?.() ?? null;
      if (teardown === "erase") {
        clearOwnerSyncState(previous, stores);
        for (const store of stores) {
          for (const key of [LAST_SYNCED_KEY, ROW_OWNERS_KEY]) {
            try {
              store?.removeItem(key);
            } catch {
              // Best effort: a store that refuses writes holds nothing to erase.
            }
          }
        }
      } else if (teardown === "retire") {
        // Account deleted, device data kept: forget its sync state, keep the ownership registries (no one adopts the rest).
        retireOwnerSyncState(previous, stores);
      } else {
        signOutOwnerSyncState(previous, stores, (p.now ?? Date.now)());
      }
    }
  }, [authOwner]);

  /* ---- the controller for the active account ---- */
  useEffect(() => {
    if (!active || !config) return;
    const p = propsRef.current;
    const store = p.store === undefined ? browserStore() : p.store;
    if (!store) return;
    const local: LocalStore = {
      read() {
        const raw = readRawState();
        const clean = raw ? sanitizePersistedState(raw) : null;
        const source = clean ?? toPersisted(stateRef.current);
        return { diary: source.diary, customFoods: source.customFoods };
      },
      write(next) {
        const disk = readRawState() ?? toPersisted(stateRef.current);
        const saved = commitState({ ...disk, diary: next.diary, customFoods: next.customFoods, rev: revOfStamp(stateRef.current.diskRev) });
        if (saved.error || saved.stamp === null) throw new Error(saved.error ?? t("Couldn’t save."));
        const snapshot = readSnapshot();
        const clean = snapshot ? sanitizePersistedState(snapshot.raw) : null;
        dispatchRef.current({
          type: "syncApplied",
          diary: clean?.diary ?? next.diary,
          customFoods: clean?.customFoods ?? next.customFoods,
          completedDays: clean?.completedDays ?? [],
          diskRev: saved.stamp,
        });
      },
    };
    /** The account documents: goals profile (its own localStorage key), diet preferences, recipes, saved portions
     *  (inside bloom:v1). The same fresh-read / durable-write / mirror-into-state shape as `local` above. */
    const documents: DocumentsLocal = {
      read() {
        const raw = readRawState();
        const clean = raw ? sanitizePersistedState(raw) : null;
        const source = clean ?? toPersisted(stateRef.current);
        return {
          nutrition_profile: loadProfile().profile,
          diet_preferences: cleanPreferences(source.preferences),
          custom_recipes: source.customRecipes ?? [],
          saved_portions: source.savedPortions ?? [],
          diary_meals: getMealConfig().meals,
          diary_food_order: source.foodOrders ?? [],
        };
      },
      write(key: DocKey, value: unknown) {
        if (key === "diary_meals") {
          // The meals live in their own local store (not bloom:v1); saving normalises and notifies every listener.
          saveMealConfig({ v: 1, meals: Array.isArray(value) ? (value as MealConfig["meals"]) : [] });
          return;
        }
        if (key === "nutrition_profile") {
          const empty = !value || typeof value !== "object" || Object.keys(value as object).length === 0;
          const failed = empty ? clearProfile() : saveProfile(value as Parameters<typeof saveProfile>[0]);
          if (failed) throw new Error(failed);
          announceProfileChange();
          return;
        }
        const disk = readRawState() ?? toPersisted(stateRef.current);
        const patch =
          key === "diet_preferences"
            ? { preferences: cleanPreferences(value) }
            : key === "custom_recipes"
              ? { customRecipes: sanitizeCustomRecipes(value) }
              : key === "diary_food_order"
                ? { foodOrders: value }
                : { savedPortions: Array.isArray(value) ? (value as typeof disk.savedPortions) : [] };
        const checked = sanitizePersistedState({ ...disk, ...patch });
        if (!checked) throw new Error(t("Couldn’t read the saved data."));
        const saved = commitState({
          ...disk,
          preferences: checked.preferences,
          savedPortions: checked.savedPortions,
          foodOrders: checked.foodOrders,
          ...(key === "custom_recipes" ? { customRecipes: checked.customRecipes ?? [] } : {}),
          rev: revOfStamp(stateRef.current.diskRev),
        });
        if (saved.error || saved.stamp === null) throw new Error(saved.error ?? t("Couldn’t save."));
        const snapshot = readSnapshot();
        const clean = snapshot ? sanitizePersistedState(snapshot.raw) : null;
        dispatchRef.current({
          type: "syncAppliedDocs",
          preferences: clean?.preferences ?? checked.preferences,
          customRecipes: clean?.customRecipes ?? checked.customRecipes ?? [],
          savedPortions: clean?.savedPortions ?? checked.savedPortions,
          foodOrders: (clean ?? checked).foodOrders,
          diskRev: saved.stamp,
        });
      },
    };
    // Shadow foods (S3): this account's suggestions are pulled by the sign-in, focus, visibility, online, realtime and manual
    // runs. NOT by the 8 s poll or by a diary push ("enqueue"): a request each time for food most accounts never receive is waste.
    const shadow = attachShadowFoods({
      baseUrl: config.url,
      anonKey: config.anonKey,
      ownerId: active,
      getCredentials: p.getCredentials ?? storedSessionCredentials,
      ...(p.fetchImpl ? { fetchImpl: p.fetchImpl } : {}),
      ...(p.now ? { now: () => new Date(p.now!()) } : {}),
    });
    // Focus / visibility / online / retry runs pull at most once a minute; sign-in, manual refresh and realtime always pull (S3, D4).
    const shadowPulls = createSuggestionPullGate({ pull: () => shadow?.refresh() ?? Promise.resolve(), ...(p.now ? { now: p.now } : {}) });
    const controller = createSyncController({
      userId: active,
      documents,
      onRunSettled: (reason) => {
        if (reason !== "interval" && reason !== "enqueue") shadowPulls.request(reason);
      },
      // Flag off (build 152): the suggestions table is not subscribed to either.
      ...(readBloodBuddySuggestionsEnabled() ? { extraRealtimeTables: SHADOW_FOOD_REALTIME_TABLES } : {}),
      ...(p.documentsWatchMs !== undefined ? { documentsWatchMs: p.documentsWatchMs } : {}),
      baseUrl: config.url,
      anonKey: config.anonKey,
      getCredentials: p.getCredentials ?? storedSessionCredentials,
      local,
      store,
      fallbackStore: p.fallbackStore === undefined ? sessionStoreOrNull() : p.fallbackStore,
      lookupFor: (customFoods) => getFoodResolver(customFoods),
      ...(p.fetchImpl ? { fetchImpl: p.fetchImpl } : {}),
      ...(p.lock ? { lock: p.lock } : {}),
      ...(p.now ? { now: p.now } : {}),
      ...(p.intervalMs !== undefined ? { intervalMs: p.intervalMs } : {}),
      ...(p.minIntervalMs !== undefined ? { minIntervalMs: p.minIntervalMs } : {}),
      ...(p.enqueueDelayMs !== undefined ? { enqueueDelayMs: p.enqueueDelayMs } : {}),
      ...(p.autoSync !== undefined ? { autoSync: p.autoSync } : {}),
      ...(p.autoSyncOptions ? { autoSyncOptions: p.autoSyncOptions } : {}),
      realtime: p.realtime ?? false, // the owner chose the 8 s poll (2026-12-04); the live connection stays off unless a caller asks
    });
    controllerRef.current = controller;
    const holder = controllerHolder.current;
    holder.current = controller;
    for (const listener of holder.listeners) listener();
    // Start after the commit settles: React's dev-only mount/unmount/mount probe must not start (and
    // lock) a run that is thrown away a moment later.
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void controller.start();
    });
    return () => {
      cancelled = true;
      controller.stop();
      detachShadowFoods(); // sign-out / account switch / demo: the attached account's suggestions leave memory
      if (controllerRef.current === controller) controllerRef.current = null;
      if (holder.current === controller) holder.current = null;
      for (const listener of holder.listeners) listener();
    };
    // The account (and demo mode) decide the lifecycle; the rest is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, config?.url, config?.anonKey]);

  /* ---- reducer writes → outbox: watch the diary / custom food transitions of THIS tab ---- */
  const previous = useRef<LocalSnapshot | null>(null);
  const previousDemo = useRef<boolean>(!!state.demo);
  useEffect(() => {
    const next: LocalSnapshot = { diary: state.diary, customFoods: state.customFoods };
    const before = previous.current;
    const beforeDemo = previousDemo.current;
    previous.current = next;
    previousDemo.current = !!state.demo;
    if (!before || (before.diary === next.diary && before.customFoods === next.customFoods)) return;
    const controller = controllerRef.current;
    if (controller) {
      controller.observe(before, next);
      return;
    }
    // No account is syncing (signed out / guest): if an account signed out on this device, write down what the
    // user does to the diary so its re-sign-in can tell an explicit delete from a row that is merely missing.
    // Sample (demo) data never counts. A guest with no snapshot makes one read and writes nothing.
    if (state.demo || beforeDemo) return;
    const p = propsRef.current;
    recordSignedOutChange(p.store === undefined ? browserStore() : p.store, before, next, (p.now ?? Date.now)());
  }, [state.diary, state.customFoods, state.demo]);

  /* ---- the goals profile has no state change: its writer announces it (S-02-R5), so the edit is claimed at once ---- */
  useEffect(() => {
    const onAnnounced = () => controllerRef.current?.documentsChanged();
    window.addEventListener(DOCUMENTS_CHANGED_EVENT, onAnnounced);
    return () => window.removeEventListener(DOCUMENTS_CHANGED_EVENT, onAnnounced);
  }, []);

  /* ---- the meals config (its own store) → account: an edit in the Meals manager goes out soon ---- */
  useEffect(() => subscribeMealConfig(() => controllerRef.current?.documentsChanged()), []);

  /* ---- documents (preferences, recipes, saved portions) → account: this tab's edits go out soon ---- */
  useEffect(() => {
    controllerRef.current?.documentsChanged();
  }, [state.preferences, state.customRecipes, state.savedPortions, state.foodOrders]);

  /* ---- the read API ---- */
  const subscribe = useCallback((listener: () => void) => {
    const holder = controllerHolder.current;
    let bound: SyncController | null = null;
    let unsubscribe: (() => void) | null = null;
    // Follow whichever controller is current (it changes on sign-in / sign-out) and wake React on both.
    const follow = () => {
      if (bound !== holder.current) {
        unsubscribe?.();
        bound = holder.current;
        unsubscribe = bound ? bound.subscribe(listener) : null;
      }
    };
    const onControllerChange = () => {
      follow();
      listener();
    };
    holder.listeners.add(onControllerChange);
    follow();
    return () => {
      holder.listeners.delete(onControllerChange);
      unsubscribe?.();
    };
  }, []);
  const view = useSyncExternalStore(
    subscribe,
    () => controllerHolder.current.current?.getView() ?? DISABLED_VIEW,
    () => DISABLED_VIEW,
  );

  const dismissKeptCopies = useCallback(() => {
    controllerRef.current?.dismissKeptCopies();
  }, []);

  /* ---- guest data: the one-time "Add this iPhone's diary to your account?" (R5-D1LEGACY) ---- */
  // Escape / closing is not an answer: it is remembered for this page only (never stored), per account.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  // The stopped-sync notice shows once per page load: closing it does not restart sync and it never comes back.
  const [noticeClosed, setNoticeClosed] = useState(false);
  const adoptionOpen = !!view.adoption && !!active && closedFor !== active;
  const openAdoption = useCallback(() => setClosedFor(null), []);
  const closeAdoption = useCallback(() => setClosedFor(active), [active]);
  const adoptGuestData = useCallback(async () => {
    await controllerRef.current?.adoptGuestData();
  }, []);
  const keepGuestData = useCallback(() => {
    controllerRef.current?.keepGuestData();
  }, []);

  const api = useMemo<SyncStatusApi>(
    () => ({ ...view, adoptionOpen, openAdoption, closeAdoption, adoptGuestData, keepGuestData, dismissKeptCopies }),
    [view, adoptionOpen, openAdoption, closeAdoption, adoptGuestData, keepGuestData, dismissKeptCopies],
  );
  return (
    <SyncContext.Provider value={api}>
      {children}
      <BottomStackHost />
      {view.stalled && !noticeClosed ? <SyncStalledNotice onDismiss={() => setNoticeClosed(true)} /> : null}
      {adoptionOpen && view.adoption ? (
        <AdoptDeviceDiarySheet summary={view.adoption} onAdd={() => void adoptGuestData()} onKeep={keepGuestData} onClose={closeAdoption} />
      ) : null}
    </SyncContext.Provider>
  );
}
