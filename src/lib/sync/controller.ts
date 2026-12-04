/** Sync wiring · the per-account controller (S-02, plan §8.3).
 *
 *  One controller exists per SIGNED-IN, remote account (the React provider builds it and tears it
 *  down; a guest never gets one, so a guest makes ZERO sync requests by construction).
 *
 *    - builds the engine (client, outbox, state, lock) for the account,
 *    - runs the bootstrap: first-sign-in union + one `guest_migrations` row, or a plain catch-up,
 *    - feeds the outbox from local state transitions (`observe`),
 *    - merges pulled remote rows into the local store (`applyRemote`, durable BEFORE the cursor moves),
 *    - starts the triggers (focus, visibility, online, 60 s while visible, manual, debounced enqueue),
 *    - exposes an immutable view (`getView` / `subscribe`) for `useSyncStatus()`.
 *
 *  SINGLE WRITER: every run takes the engine's per-account lock (`createSyncLock`: Web Locks, or a
 *  localStorage lease), so of N open tabs only one pushes/pulls at a time; the others skip that run
 *  (`skipped: "locked"`) and pick the result up through the shared storage keys. Tabs that merely EDIT
 *  only enqueue (a read-modify-write of the shared outbox) and never talk to the network themselves. */

import type { CustomFood } from "../storage";
import {
  allLocalForMigration,
  applyRemoteBatch,
  carriedChanges,
  countSignedOutChanges,
  createShadowStore,
  markAllLocalOnly,
  observeLocal,
  planSignedOutCarry,
  recordConflict,
  restoreLastSynced,
  shadowToSync,
  signOutOwnerSyncState,
  type AdapterContext,
  type FoodLookup,
  type LocalChanges,
  type LocalSnapshot,
  type RemoteApplyResult,
  type ShadowState,
  type ShadowStore,
} from "./adapter";
import { createSyncClient, customFoodFromRow, entryFromRow } from "./client";
import {
  createSyncEngine,
  startAutoSync,
  type AutoSyncOptions,
  type RemoteBatch,
  type SyncEngine,
  type SyncReason,
  type SyncRunResult,
} from "./engine";
import { createSyncLock, type SyncLock } from "./lock";
import {
  createOutbox,
  createSyncStateStore,
  readGuestMarker,
  writeGuestMarker,
  type KeyValueStore,
} from "./outbox";
import { sameEntryContent } from "./merge";
import { isUuid, toIso, type CredentialsProvider, type SyncCustomFood } from "./types";

/* ------------------------------------------------------------------ public view */

export type SyncUiPhase = "idle" | "syncing" | "offline" | "error" | "disabled";

/** What happened to this device's edits made while the account was signed out (S-02-R2). */
export type SignedOutChanges =
  /** The same account signed in again: its edits / removals / additions since sign-out were sent as ordinary changes
   *  (edits and removals only after the account's row was checked to still be at the version the device last saw).
   *  `conflicts` (additive, omitted when 0): changes NOT sent because another device changed the same row meanwhile;
   *  the account's copy is kept and the local copy is kept as a conflict record. */
  | { kind: "carried"; edited: number; removed: number; added: number; conflicts?: number }
  /** The device cannot tell what changed while signed out (no last-synced snapshot, a replaced diary, rows missing
   *  that nothing proves were deleted). Nothing was removed on either side; both copies are kept. */
  | { kind: "unknown" };

/** What the status UI (S-03) reads. Immutable; a new object only when something changed. */
export interface SyncViewState {
  /** `disabled` = no sync for this session (guest, on-device account, or no cloud config). */
  phase: SyncUiPhase;
  /** Epoch ms of the last FULL round trip (everything pushed, the pull applied). Null = never. */
  lastSyncedAt: number | null;
  /** The last pull stopped at its page cap with rows left; the next run continues. */
  moreToPull: boolean;
  /** Local changes not yet confirmed by the server (queued, waiting, retrying). */
  pendingCount: number;
  /** Changes the server refused; `retry()` reopens them. */
  blockedCount: number;
  error: { kind: string; message: string } | null;
  /** True only after a successful push + pull round trip for THIS account in THIS session. */
  roundTripConfirmed: boolean;
  /** The guest-diary → account hand-over. */
  migration: "none" | "pending" | "completed";
  /** Additive (S-02-R2): set after the account signs in again on a device that was edited while signed out. */
  signedOutChanges?: SignedOutChanges;
}

export const DISABLED_VIEW: SyncViewState = Object.freeze({
  phase: "disabled",
  lastSyncedAt: null,
  moreToPull: false,
  pendingCount: 0,
  blockedCount: 0,
  error: null,
  roundTripConfirmed: false,
  migration: "none",
});

/** The app's durable local store, as the controller sees it. The provider implements it over bloom:v1. */
export interface LocalStore {
  /** A FRESH read of what is on disk now. */
  read(): LocalSnapshot;
  /** Make the merged diary + custom foods durable (and mirror them into app state). Throws when the write fails. */
  write(next: LocalSnapshot): void;
}

export interface SyncControllerOptions {
  /** The signed-in user's Supabase uuid. */
  userId: string;
  baseUrl: string;
  anonKey: string;
  getCredentials: CredentialsProvider;
  local: LocalStore;
  /** Durable storage for outbox, cursors, shadow and the guest marker (localStorage). */
  store: KeyValueStore;
  /** Tried when `store` refuses a write (sessionStorage). */
  fallbackStore?: KeyValueStore | null;
  lookupFor: (customFoods: CustomFood[]) => FoodLookup;
  fetchImpl?: typeof fetch;
  lock?: SyncLock;
  now?: () => number;
  newId?: () => string;
  timezone?: () => string;
  /** 60 000 by default. */
  intervalMs?: number;
  minIntervalMs?: number;
  /** After a local change, push after this quiet period. 1500 by default; 0 disables. */
  enqueueDelayMs?: number;
  /** Disable focus/visibility/online/interval triggers (tests drive runs by hand). */
  autoSync?: boolean;
  autoSyncOptions?: AutoSyncOptions;
  /** Reports remote rows that beat an unsynced local edit (never dropped silently). */
  onOverridden?: (rows: RemoteApplyResult["overridden"]) => void;
}

export interface SyncController {
  getView(): SyncViewState;
  subscribe(listener: (view: SyncViewState) => void): () => void;
  /** Run the bootstrap (migration or catch-up) and start the triggers. */
  start(): Promise<void>;
  /** A local transition of THIS tab's state: feed the outbox. */
  observe(prev: LocalSnapshot, next: LocalSnapshot): void;
  syncNow(): Promise<SyncRunResult>;
  retry(): Promise<SyncRunResult>;
  /** Stop triggers and timers. Keeps the stored sync state (a reload resumes it). */
  stop(): void;
  /** Sign-out: `stop()` and forget the account's outbox, cursors, ledger, shadow and status. The diary stays.
   *  Only an inert, owner-scoped last-synced snapshot (no token, outbox, cursor or status) is kept. */
  signOut(): void;
  /** Test/diagnostic access to the engine. */
  readonly engine: SyncEngine;
}

/* ------------------------------------------------------------------ controller */

export function createSyncController(options: SyncControllerOptions): SyncController {
  const { userId, store, local } = options;
  if (!isUuid(userId)) throw new Error("Only a cloud account can sync.");
  const now = options.now ?? (() => Date.now());
  const fallback = options.fallbackStore ?? null;
  /** After sign-out a run that was already in flight may still try to record its outcome (a backoff, a
   *  cursor). Those writes must not bring the cleared keys back, so they go through this guard. */
  let wiped = false;
  const guarded = (inner: KeyValueStore): KeyValueStore => ({
    getItem: (key) => inner.getItem(key),
    setItem: (key, value) => {
      if (!wiped) inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
  });
  const accountStore = guarded(store);
  const shadowStore: ShadowStore = createShadowStore(userId, accountStore);
  const outbox = createOutbox({ ownerId: userId, store: accountStore, fallback: fallback ? guarded(fallback) : null, now });
  const stateStore = createSyncStateStore(userId, accountStore);
  const lock = options.lock ?? createSyncLock(store);
  const ctx = (): AdapterContext => ({ lookupFor: options.lookupFor, now: now() });

  let ready = false;
  let stopped = false;
  let roundTripConfirmed = false;
  let signedOutChanges: SignedOutChanges | undefined;
  /** Signed-out edits / removals still waiting for their compare-and-set check (counted as pending). */
  let unverified = 0;
  let conflictCount = 0;
  let settling: Promise<void> | null = null;
  let stopAuto: (() => void) | null = null;
  let enqueueTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(view: SyncViewState) => void>();
  let view: SyncViewState = { ...DISABLED_VIEW, phase: "idle" };

  /* -------------------------------------------------------------- engine */

  const client = createSyncClient({
    baseUrl: options.baseUrl,
    anonKey: options.anonKey,
    ownerId: userId,
    getCredentials: options.getCredentials,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });

  const engine = createSyncEngine({
    ownerId: userId,
    client,
    outbox,
    state: stateStore,
    lock,
    getCredentials: options.getCredentials,
    guestStore: accountStore,
    applyRemote,
    now,
    ...(options.newId ? { newId: options.newId } : {}),
    ...(options.timezone ? { timezone: options.timezone } : {}),
    ...(options.minIntervalMs !== undefined ? { minIntervalMs: options.minIntervalMs } : {}),
  });

  /** Merge a pulled page into the local store. Durable before this resolves (the cursor moves after).
   *  Local changes this tab has not recorded yet are flushed into the shadow FIRST, so a remote row
   *  can never overwrite an edit the shadow has not seen. */
  function applyRemote(batch: RemoteBatch): void {
    if (stopped) throw new Error("Sync was stopped.");
    if (flushLocal()) scheduleEnqueueSync();
    const disk = local.read();
    const shadow = shadowStore.read();
    const result = applyRemoteBatch(shadow, disk, batch, ctx());
    if (result.changed) local.write(result.local); // throws → the engine keeps the cursor and the queue
    shadowStore.write(shadow); // after the local write: a crash in between only replays the pull
    if (result.overridden.length) options.onOverridden?.(result.overridden);
  }

  /* -------------------------------------------------------------- local → outbox */

  function enqueueAll(changes: LocalChanges): void {
    for (const food of changes.customFoods) engine.enqueueCustomFood(food);
    for (const entry of changes.entries) engine.enqueueEntry(entry);
  }

  /** Compare disk with the shadow and enqueue what differs (idempotent). */
  function flushLocal(): boolean {
    const shadow = shadowStore.read();
    const changes = observeLocal(shadow, null, local.read(), ctx());
    if (!changes.entries.length && !changes.customFoods.length) return false;
    enqueueAll(changes); // enqueue first, record second
    shadowStore.write(shadow);
    return true;
  }

  function observe(prev: LocalSnapshot, next: LocalSnapshot): void {
    if (!ready || stopped) return;
    const shadow = shadowStore.read();
    const changes = observeLocal(shadow, prev, next, ctx());
    if (!changes.entries.length && !changes.customFoods.length) return;
    enqueueAll(changes);
    shadowStore.write(shadow);
    scheduleEnqueueSync();
  }

  function scheduleEnqueueSync(): void {
    const delay = options.enqueueDelayMs ?? 1500;
    if (delay <= 0 || stopped) return;
    if (enqueueTimer) clearTimeout(enqueueTimer);
    enqueueTimer = setTimeout(() => {
      enqueueTimer = null;
      void run("enqueue");
    }, delay);
  }

  /* -------------------------------------------------------------- signed-out changes: compare-and-set */

  function noteConflict(count = 1): void {
    conflictCount += count;
    const base = signedOutChanges?.kind === "carried" ? signedOutChanges : { kind: "carried" as const, edited: 0, removed: 0, added: 0 };
    signedOutChanges = { ...base, conflicts: conflictCount };
  }

  /** Send each signed-out edit / removal ONLY if the account's row is still at the version the device last saw
   *  (the carry mark's `base`). A row the server moved past is never overwritten or deleted: the account's copy is
   *  applied to this device (as a pull would), the local copy is kept as a conflict record and reported through
   *  `onOverridden` and `signedOutChanges.conflicts`. A check that cannot be made (offline, signed out, a service
   *  error) leaves the mark in place and is retried by the next run; the change is counted as pending meanwhile.
   *
   *  Why a read-then-write and not one conditional request: the sync client (`client.ts`) hard-codes the
   *  `edit_version.lt.N or (eq.N and updated_at.lt.T)` filter for PATCH, and the engine stamps `updated_at` at push
   *  time (the pull cursor orders by arrival), so a carried change cannot be made "older". The row-level
   *  `edit_version` check done here is what makes the outcome independent of those stamps. */
  function settleCarried(): Promise<void> {
    if (settling) return settling;
    settling = (async () => {
      try {
        await settleCarriedNow();
      } finally {
        settling = null;
      }
    })();
    return settling;
  }

  async function settleCarriedNow(): Promise<void> {
    const first = shadowStore.read();
    const customIds = Object.keys(first.carry?.customs ?? {});
    const entryIds = Object.keys(first.carry?.entries ?? {});
    unverified = customIds.length + entryIds.length;
    if (!unverified) return;
    let changed = false;
    // Custom foods first: entries may point at them.
    for (const id of customIds) {
      if (stopped) return;
      let remote;
      try {
        remote = await client.getCustomFood(id);
      } catch {
        continue; // cannot check now: stays pending
      }
      if (stopped) return;
      const shadow = shadowStore.read();
      const mark = shadow.carry?.customs[id];
      if (!mark) continue;
      const remoteVersion = remote ? Number(remote.edit_version) : null;
      if (remoteVersion === null || !(remoteVersion > mark.base)) {
        engine.enqueueCustomFood(mark.next);
        shadow.customs[id] = mark.next;
        delete shadow.carry!.customs[id];
        shadowStore.write(shadow);
        changed = true;
        continue;
      }
      const winner = customFoodFromRow(remote!);
      const sameAsOurs = (winner.deletedAt != null) === (mark.next.deletedAt != null) && winner.name === mark.next.name && winner.servingGrams === mark.next.servingGrams;
      if (!applyWinner(shadow, { customFoods: [winner], entries: [] })) continue;
      delete shadow.carry!.customs[id];
      if (!sameAsOurs) {
        recordConflict(shadow, {
          kind: "custom_food", id, name: mark.next.name, madeAt: toIso(mark.madeAt), localVersion: mark.next.editVersion, remoteVersion: winner.editVersion,
        });
        noteConflict();
      }
      shadowStore.write(shadow);
      changed = true;
    }
    for (const cid of entryIds) {
      if (stopped) return;
      let remote;
      try {
        remote = await client.getEntry(cid);
      } catch {
        continue;
      }
      if (stopped) return;
      const shadow = shadowStore.read();
      const mark = shadow.carry?.entries[cid];
      if (!mark) continue;
      const known = shadow.entries[cid];
      const remoteVersion = remote ? Number(remote.edit_version) : null;
      if (!known || remoteVersion === null || !(remoteVersion > mark.base)) {
        engine.enqueueEntry(shadowToSync(mark.next, ctx().lookupFor(local.read().customFoods)));
        shadow.entries[cid] = mark.next;
        delete shadow.carry!.entries[cid];
        shadowStore.write(shadow);
        scheduleEnqueueSync();
        changed = true;
        continue;
      }
      const winner = entryFromRow(remote!, known.date, known.customFoodClientId);
      const ours = shadowToSync(mark.next, () => undefined);
      const sameAsOurs = sameEntryContent({ ...ours, editVersion: winner.editVersion }, winner);
      if (!applyWinner(shadow, { customFoods: [], entries: [winner] })) continue;
      delete shadow.carry!.entries[cid];
      if (!sameAsOurs) {
        recordConflict(shadow, {
          kind: "entry", id: cid, name: mark.next.name, date: mark.next.date, grams: mark.next.grams, meal: mark.next.meal,
          madeAt: toIso(mark.madeAt), localVersion: mark.next.editVersion, remoteVersion: winner.editVersion,
        });
        noteConflict();
        options.onOverridden?.([{ loser: ours, winner, material: ours.deletedAt == null ? winner.deletedAt != null || ours.grams !== winner.grams || ours.meal !== winner.meal : true }]);
      }
      shadowStore.write(shadow);
      changed = true;
    }
    const after = shadowStore.read();
    unverified = Object.keys(after.carry?.customs ?? {}).length + Object.keys(after.carry?.entries ?? {}).length;
    if (changed || unverified) refresh();
  }

  /** The account's copy of a row this device also changed: apply it exactly as a pull would (shadow + local). */
  function applyWinner(shadow: ShadowState, batch: { customFoods: SyncCustomFood[]; entries: RemoteBatch["entries"] }): boolean {
    const result = applyRemoteBatch(shadow, local.read(), { customFoods: batch.customFoods, days: [], entries: batch.entries }, ctx());
    if (result.changed) {
      try {
        local.write(result.local);
      } catch {
        return false; // not durable: leave the mark, try again next run
      }
    }
    return true;
  }

  /* -------------------------------------------------------------- runs + view */

  async function run(reason: SyncReason): Promise<SyncRunResult> {
    // Signed-out edits and removals are checked against the account's row before they are sent.
    if (ready && !stopped) await settleCarried();
    // Anything the user changed that this tab has not recorded yet goes out in THIS run.
    if (ready && !stopped) flushLocal();
    const result = await engine.syncNow(reason);
    if (!stopped && !result.skipped && !result.error && !result.moreToPull) {
      const box = engine.getStatus();
      if (box.pending === 0 && box.blocked === 0 && unverified === 0 && !roundTripConfirmed) {
        roundTripConfirmed = true;
        refresh();
      }
    }
    return result;
  }

  function online(): boolean {
    const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
    return nav?.onLine !== false;
  }

  function compute(): SyncViewState {
    const status = engine.getStatus();
    let phase: SyncUiPhase;
    let error = status.error;
    if (status.phase === "syncing") phase = "syncing";
    else if (status.phase === "signed-out") {
      phase = "error";
      error = { kind: "signed-out", message: "Your sign-in expired. Sign in again to sync." };
    } else if (status.phase === "offline") phase = "offline";
    else if (status.phase === "error") phase = "error";
    else phase = "idle";
    // The browser knows it is offline before any request fails: say so, and say it will sync later.
    if (!online() && phase !== "syncing") phase = "offline";
    return {
      phase,
      lastSyncedAt: status.lastSyncedAt,
      moreToPull: status.moreToPull,
      pendingCount: status.pending + unverified,
      blockedCount: status.blocked,
      error,
      roundTripConfirmed,
      migration: status.migration,
      ...(signedOutChanges ? { signedOutChanges } : {}),
    };
  }

  function refresh(): void {
    const next = compute();
    if (JSON.stringify(next) === JSON.stringify(view)) return;
    view = next;
    for (const listener of listeners) {
      try {
        listener(view);
      } catch {
        // A broken listener must not break sync.
      }
    }
  }

  engine.subscribe(refresh);

  /** Another tab changed the shared sync keys (outbox, cursors, marker): re-read the view. */
  function onStorage(event: StorageEvent): void {
    if (event.key === null || event.key.startsWith("mike:sync:")) refresh();
  }
  function onOnlineChange(): void {
    refresh();
  }

  /* -------------------------------------------------------------- bootstrap */

  function hasLiveShadowRows(): boolean {
    const shadow = shadowStore.read();
    return Object.keys(shadow.entries).length > 0 || Object.keys(shadow.customs).length > 0;
  }

  async function bootstrap(): Promise<void> {
    const snapshot = local.read();
    const marker = readGuestMarker(store);

    // This account's last-synced snapshot (kept across sign-out) becomes its shadow again, so what the
    // device changed while signed out is seen; another account's is discarded.
    const restored = restoreLastSynced(userId, store, snapshot);

    // PROVENANCE: rows the snapshot knows to belong to ANOTHER account never reach this one.
    const foreignRows = Object.entries(restored.foreign).filter(([, owner]) => owner !== userId);
    if (foreignRows.length) {
      const shadow = shadowStore.read();
      for (const [key, owner] of foreignRows) {
        shadow.foreign = { ...(shadow.foreign ?? {}), [key]: owner };
        const own = key.startsWith("entry:") ? shadow.entries[shadow.byLocalId[key.slice(6)] ?? key.slice(6)] : shadow.customs[key.slice(7)];
        if (!own) shadow.localOnly[key] = true;
      }
      shadowStore.write(shadow);
    }

    let carried: LocalChanges = { entries: [], customFoods: [] };
    if (restored.status === "restored") {
      const shadow = shadowStore.read();
      carried = carriedChanges(shadow, restored.pending, ctx().lookupFor(snapshot.customFoods));
      if (marker?.claimedBy === userId && marker.status === "completed") {
        // Explicit changes (journal) and positive evidence, as compare-and-set marks. Written below.
        const plan = planSignedOutCarry(shadow, snapshot, ctx(), restored.journal, restored.savedAt ?? now());
        const total = plan.counts.edited + plan.counts.removed + plan.counts.added;
        if (total > 0) signedOutChanges = { kind: "carried", ...plan.counts };
        else if (plan.declined > 0) signedOutChanges = { kind: "unknown" };
        carried = { entries: carried.entries, customFoods: carried.customFoods };
        for (const entry of plan.adds.entries) carried.entries.push(entry);
        for (const food of plan.adds.customFoods) carried.customFoods.push(food);
        shadowStore.write(shadow);
      } else {
        const counts = countSignedOutChanges(shadow, snapshot, ctx());
        if (counts.edited + counts.removed + counts.added > 0) signedOutChanges = { kind: "carried", ...counts };
      }
    } else if (
      (restored.status === "none" || restored.status === "discarded") &&
      marker?.claimedBy === userId && marker.status === "completed" &&
      snapshot.diary.length > 0 && !hasLiveShadowRows()
    ) {
      // This account handed the diary over before, yet the device has no record of what it last held: the
      // difference cannot be told from an edit. Nothing is removed on either side; say so.
      signedOutChanges = { kind: "unknown" };
    }

    if (marker?.claimedBy && marker.claimedBy !== userId) {
      // This device's diary already belongs to another account: it never reaches this one.
      const shadow = shadowStore.read();
      markAllLocalOnly(shadow, snapshot);
      shadowStore.write(shadow);
      ready = true;
      await run("signin");
      return;
    }

    if (marker?.claimedBy === userId && marker.status === "completed") {
      // Already handed over on this device (an earlier sign-in, or a reload): catch up.
      enqueueAll(carried); // changes that were still queued when the account signed out, and rows added since
      flushLocal();
      ready = true;
      await run("signin"); // checks the signed-out edits / removals against the account's rows, then sends them
      return;
    }

    // Unclaimed, or claimed by this account but not finished: the migration path.
    const hasLocal = snapshot.diary.length > 0 || snapshot.customFoods.length > 0;
    if (!hasLocal && !marker?.claimedBy) {
      // Nothing to hand over: claim the (empty) diary for this account so a later account never
      // inherits whatever this one logs. No guest_migrations row (there is nothing to migrate).
      const claimed = marker ?? {
        version: 1 as const,
        clientMigrationId: options.newId ? options.newId() : `guest-${now().toString(36)}`,
        createdAt: now(),
        claimedBy: null,
        status: "unclaimed" as const,
        completedAt: null,
        importedCounts: null,
      };
      writeGuestMarker(store, { ...claimed, claimedBy: userId, status: "completed", completedAt: now(), importedCounts: { entries: 0, custom_foods: 0, days: 0 } });
      ready = true;
      await run("signin");
      return;
    }

    // Everything on this device, at the version the shadow already holds (or v1), recorded BEFORE the
    // engine enqueues: a crash in between leaves the claim pending, and the next start re-runs this path.
    const shadow = shadowStore.read();
    const all = allLocalForMigration(shadow, snapshot, ctx());
    for (const entry of carried.entries) if (!all.entries.some((e) => e.clientEntryId === entry.clientEntryId)) all.entries.push(entry);
    for (const food of carried.customFoods) if (!all.customFoods.some((f) => f.clientId === food.clientId)) all.customFoods.push(food);
    shadowStore.write(shadow);
    ready = true;
    const outcome = await engine.firstSignIn({ localEntries: all.entries, localCustomFoods: all.customFoods });
    const finished = outcome.run;
    if (!stopped && outcome.status === "synced" && finished && !finished.skipped && !finished.error && !finished.moreToPull) {
      const box = engine.getStatus();
      if (box.pending === 0 && box.blocked === 0) roundTripConfirmed = true;
    }
    refresh();
  }

  /* -------------------------------------------------------------- lifecycle */

  function stop(): void {
    stopped = true;
    ready = false;
    stopAuto?.();
    stopAuto = null;
    if (enqueueTimer) clearTimeout(enqueueTimer);
    enqueueTimer = null;
    globalThis.removeEventListener?.("storage", onStorage as EventListener);
    globalThis.removeEventListener?.("online", onOnlineChange);
    globalThis.removeEventListener?.("offline", onOnlineChange);
    listeners.clear();
  }

  function startTriggers(): void {
    if (options.autoSync === false || stopAuto) return;
    stopAuto = startAutoSync({ syncNow: (reason) => run(reason ?? "manual") }, { intervalMs: options.intervalMs ?? 60_000, ...(options.autoSyncOptions ?? {}) });
  }

  return {
    engine,
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async start() {
      if (stopped) return;
      globalThis.addEventListener?.("storage", onStorage as EventListener);
      globalThis.addEventListener?.("online", onOnlineChange);
      globalThis.addEventListener?.("offline", onOnlineChange);
      refresh();
      startTriggers();
      // Bootstrap marker decisions are made under their own lock so two tabs signing in at the same
      // moment cannot both claim the diary (the engine run itself takes the account's outbox lock).
      const claimed = await lock.run(`bootstrap:${userId}`, async () => {
        await bootstrap();
        return true;
      }).catch(() => ({ acquired: true as const, value: false }));
      if (!claimed.acquired) {
        // Another tab is bootstrapping this account: just catch up with what it leaves behind.
        flushLocal();
        ready = true;
        await run("signin");
      }
      refresh();
    },
    observe,
    syncNow: () => run("manual"),
    async retry() {
      engine.retryBlocked();
      return run("manual");
    },
    stop,
    signOut() {
      stop();
      wiped = true;
      // Keep ONLY the inert last-synced snapshot (see adapter.ts), then forget everything else.
      signOutOwnerSyncState(userId, [store, fallback], now(), shadowStore.read());
      shadowStore.clear();
      stateStore.reset();
    },
  };
}
