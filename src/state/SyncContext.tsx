/** S-02 · sync for signed-in account holders (plan §8.3), wired into app state.
 *
 *  `SyncProvider` sits inside `AppStateProvider` (and under `AuthProvider`). For a GUEST (signed out, an
 *  on-device account, or a build with no cloud config) it creates nothing: no engine, no timers, no
 *  listeners, ZERO network calls. For a signed-in cloud account it owns one `SyncController`
 *  (`src/lib/sync/controller.ts`) that:
 *    - starts a run on sign-in, window focus, `visibilitychange` → visible, `online`, every 60 s while
 *      visible, a debounced push after a local change, and the manual `syncNow()`;
 *    - turns every change of the diary / custom foods into outbox ops (add, edit → edit_version + 1,
 *      delete → soft delete, undo → restore) — it watches the reducer's state transitions, so every
 *      writer (Add food, Quick Log, first meal, Undo, backup restore, other tabs) is covered;
 *    - merges pulled rows into bloom:v1 and mirrors them into state with `syncApplied`;
 *    - on the first sign-in with an existing local diary unions it with the account diary and records
 *      exactly one `guest_migrations` row;
 *    - keeps ONE writer across tabs (the engine's per-account lock);
 *    - on sign-out stops, clears outbox / cursors / confirmed ledger / status and KEEPS the local diary.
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
 *    sync.pendingCount        local changes not yet confirmed by the server.
 *    sync.blockedCount        changes the server refused (`retry()` reopens them).
 *    sync.error               { kind, message } | null.
 *    sync.roundTripConfirmed  true ONLY after a successful push + pull round trip for the signed-in
 *                             account in this session. Say "Synced to your account" only when this is
 *                             true; before that the diary is still "stored in this browser".
 *    sync.migration           "none" | "pending" | "completed" (guest diary hand-over).
 *    sync.syncNow()           manual "Sync now" (starts a run; resolves when it ends).
 *    sync.retry()             reopen refused changes and run again.
 *
 *  Outside a `SyncProvider` the hook returns the `disabled` state, so UI can render without one. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getFoodResolver } from "../lib/foods";
import { AUTH_SESSION_KEY, readSupabaseConfig } from "../lib/supabaseAuth";
import {
  browserStore,
  clearOwnerSyncState,
  createSyncController,
  DISABLED_VIEW,
  isUuid,
  type AutoSyncOptions,
  type CredentialsProvider,
  type KeyValueStore,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
  type SyncLock,
  type SyncViewState,
} from "../lib/sync";
import {
  commitState,
  readRawState,
  readSnapshot,
  revOfStamp,
  sanitizePersistedState,
} from "../lib/storage";
import { toPersisted, useAppState, type AppState } from "./AppStateContext";
import { useAuth } from "./AuthContext";

export type { SyncUiPhase, SyncViewState } from "../lib/sync";

export interface SyncStatusApi extends SyncViewState {
  syncNow(): Promise<void>;
  retry(): Promise<void>;
}

const NOOP_API: SyncStatusApi = Object.freeze({
  ...DISABLED_VIEW,
  syncNow: async () => undefined,
  retry: async () => undefined,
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
}

/** The session the auth layer persisted, read WITHOUT the side effects of `readStoredSession` (which
 *  deletes an expired session). Expired or on-device sessions yield null: the engine reports "sign in". */
export const storedSessionCredentials: CredentialsProvider = async () => {
  try {
    const raw = window.localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { accessToken?: unknown; expiresAt?: unknown; user?: { id?: unknown } } | null;
    const token = parsed?.accessToken;
    const id = parsed?.user?.id;
    if (typeof token !== "string" || !token || typeof id !== "string" || !id) return null;
    if (typeof parsed?.expiresAt === "number" && parsed.expiresAt <= Date.now()) return null;
    return { userId: id, accessToken: token };
  } catch {
    return null;
  }
};

function sessionStoreOrNull(): KeyValueStore | null {
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** `useAuth` throws outside an AuthProvider (some tests mount the app without one): that is a guest. */
function useAuthOrGuest(): { userId: string | null } {
  try {
    const auth = useAuth();
    const id = auth.status === "authenticated" ? auth.user?.id : null;
    return { userId: id && isUuid(id) ? id : null };
  } catch {
    return { userId: null };
  }
}

export function SyncProvider({ children, ...props }: SyncProviderProps) {
  const { state, dispatch } = useAppState();
  const { userId: authOwner } = useAuthOrGuest();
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
    if (previous && previous !== authOwner) {
      clearOwnerSyncState(previous, [propsRef.current.store === undefined ? browserStore() : propsRef.current.store, propsRef.current.fallbackStore === undefined ? sessionStoreOrNull() : propsRef.current.fallbackStore]);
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
        if (saved.error || saved.stamp === null) throw new Error(saved.error ?? "Couldn’t save.");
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
    const controller = createSyncController({
      userId: active,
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
      if (controllerRef.current === controller) controllerRef.current = null;
      if (holder.current === controller) holder.current = null;
      for (const listener of holder.listeners) listener();
    };
    // The account (and demo mode) decide the lifecycle; the rest is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, config?.url, config?.anonKey]);

  /* ---- reducer writes → outbox: watch the diary / custom food transitions of THIS tab ---- */
  const previous = useRef<LocalSnapshot | null>(null);
  useEffect(() => {
    const next: LocalSnapshot = { diary: state.diary, customFoods: state.customFoods };
    const before = previous.current;
    previous.current = next;
    if (!before || (before.diary === next.diary && before.customFoods === next.customFoods)) return;
    controllerRef.current?.observe(before, next);
  }, [state.diary, state.customFoods]);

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

  const syncNow = useCallback(async () => {
    await controllerRef.current?.syncNow();
  }, []);
  const retry = useCallback(async () => {
    await controllerRef.current?.retry();
  }, []);

  const api = useMemo<SyncStatusApi>(() => ({ ...view, syncNow, retry }), [view, syncNow, retry]);
  return <SyncContext.Provider value={api}>{children}</SyncContext.Provider>;
}
