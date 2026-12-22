/** Sync wiring · the per-account controller (S-02, plan §8.3).
 *
 *  One controller exists per SIGNED-IN, remote account (the React provider builds it and tears it
 *  down; a guest never gets one, so a guest makes ZERO sync requests by construction).
 *
 *    - builds the engine (client, outbox, state, lock) for the account,
 *    - runs the bootstrap: a plain catch-up. Guest data (rows and documents nobody owns) is NEVER handed to the account
 *      by the bootstrap: the view says `adoption` and waits for the person's Add (`adoptGuestData()`: the first-sign-in
 *      union + one `guest_migrations` row) or Keep (`keepGuestData()`); see adoption.ts,
 *    - feeds the outbox from local state transitions (`observe`),
 *    - merges pulled remote rows into the local store (`applyRemote`, durable BEFORE the cursor moves),
 *    - starts the triggers (focus, visibility, online, an 8 s poll while visible, debounced enqueue; a live Realtime nudge only when asked for),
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
  adoptRecordKey,
  clearLegacySessionOwner,
  clearSessionOwner,
  countSignedOutChanges,
  createRowOwners,
  createShadowStore,
  isSnapshotFoodId,
  LAST_SYNCED_KEY,
  markAllLocalOnly,
  observeLocal,
  ownerSyncKeys,
  planSignedOutCarry,
  recordConflict,
  restoreLastSynced,
  shadowToSync,
  shadowStorageKey,
  signOutOwnerSyncState,
  type AdapterContext,
  type ConflictRecord,
  type FoodLookup,
  type LocalChanges,
  type LocalSnapshot,
  type RemoteApplyResult,
  type ShadowState,
  type ShadowStore,
} from "./adapter";
import { EMPTY_GUEST, guestTotal, readAdoptionChoice, sameGuest, writeAdoptionChoice, type GuestSummary } from "./adoption";
import { createSyncClient, customFoodFromRow, entryFromRow } from "./client";
import { createDocumentsSync, dropRetainedDocumentsBaseline, type DocumentsLocal, type DocumentsSync } from "./documents";
import {
  createSyncEngine,
  startAutoSync,
  DEFAULT_POLL_INTERVAL_MS,
  type AutoSyncOptions,
  type RemoteBatch,
  type SyncEngine,
  type SyncReason,
  type SyncRunResult,
  type SyncStatus,
} from "./engine";
import { createSyncLock, type SyncLock } from "./lock";
import { REALTIME_TABLES, createRealtimeSync, type RealtimeOptions, type RealtimeSync } from "./realtime";
import {
  createOutbox,
  createSyncStateStore,
  readGuestMarker,
  writeGuestMarker,
  type KeyValueStore,
} from "./outbox";
import { sameCustomContent, sameEntryContent } from "./merge";
import { isUuid, toIso, type CredentialsProvider, type SyncCustomFood, type SyncEntry } from "./types";
import type { DiaryEntry } from "../storage";
import { t } from "../../i18n";

/* ------------------------------------------------------------------ public view */

export type SyncUiPhase = "idle" | "syncing" | "offline" | "error" | "disabled";

/** Automatic re-sync after a failed run: up to 5 attempts, each after a longer wait (5, 10, 20, 40, then 80 s). The owner's rule
 *  (2026-12-04): there is no Retry button; if the fifth attempt also fails, sync stops and the person is told to reload. */
export const RESYNC_DELAYS_MS: readonly number[] = Object.freeze([5_000, 10_000, 20_000, 40_000, 80_000]);
export const RESYNC_ATTEMPTS = RESYNC_DELAYS_MS.length;
/** Triggers that start a run by themselves. While a re-sync sequence runs (or after it stalled) they start nothing; `online`
 *  runs the next attempt at once instead. */
const AUTOMATIC_REASONS: ReadonlySet<SyncReason> = new Set<SyncReason>(["focus", "visibility", "interval", "realtime", "enqueue", "online"]);
/** Errors a re-run cannot fix: the person has to sign in again. */
const NEEDS_SIGN_IN = new Set(["signed-out", "owner-mismatch"]);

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
  /** Changes the server refused. Each automatic re-sync attempt reopens them. */
  blockedCount: number;
  /** Additive (owner, 2026-12-04, "set aside is best"): changes the server kept refusing through all five automatic attempts.
   *  They are kept on this device, out of the push queue for good, and never sent again. Omitted when 0. The status shows one
   *  quiet line about them; sync itself is healthy. */
  setAsideCount?: number;
  error: { kind: string; message: string } | null;
  /** Automatic re-sync is under way: a run failed, and attempt `attempt` of `of` is waiting or running (5, 10, 20, 40, 80 s apart).
   *  Omitted when sync is healthy, stalled or the sign-in expired. A success clears it. */
  retrying?: { attempt: number; of: number };
  /** The fifth automatic attempt failed too: every automatic attempt and the poll have stopped. Reloading starts sync fresh.
   *  Changes keep saving on the device. */
  stalled?: true;
  /** True only after a successful push + pull round trip for THIS account in THIS session. */
  roundTripConfirmed: boolean;
  /** The guest-diary → account hand-over. */
  migration: "none" | "pending" | "completed";
  /** Additive (S-02-R2): set after the account signs in again on a device that was edited while signed out. */
  signedOutChanges?: SignedOutChanges;
  /** Additive (M2-D1): the account documents (goals profile, preferences, recipes, saved portions). Present ONLY when
   *  something needs attention: `pending` = not on the account yet, `unavailable` = the account has no documents
   *  table yet (they stay on this device; the diary sync is unaffected), `error` = the last document sync failed. */
  documents?: { state: "pending" | "unavailable" | "error"; pending: number };
  /** Additive (S-02-R5): local changes that LOST to another device's change and are kept as copies, never dropped (a
   *  signed-in edit or delete that met a newer or equal-version change, a signed-out edit whose row moved). Omitted when none.
   *  Persisted with the account's ledger on this device, so it survives a reload. `count` is every kept copy (newest
   *  50 are in `records`; the oldest fall off); show "1 change kept as a copy" from it, and call `dismissKeptCopies()` once the
   *  person has seen them. `signedOutChanges.conflicts` counts the subset found at sign-in. */
  keptCopies?: { count: number; records: ConflictRecord[] };
  /** Additive (R5-D1LEGACY): this device holds GUEST data (diary rows, custom foods, goals, preferences, recipes, saved portions
   *  that no account owns) and the signed-in account has not answered "Add this iPhone's diary to your account?" yet. The counts
   *  are what Add would send. Nothing of it is sent until `adoptGuestData()`; `keepGuestData()` leaves it on the device for good.
   *  Omitted when there is nothing to ask, or the account chose Keep. Closing the question without an answer asks again at
   *  the next start. */
  adoption?: GuestSummary;
  /** Additive (S-02-R5): rows on this device that no account may receive because nothing proves whose they are (made while no
   *  account was signed in, or by a session that cannot be told apart from another account's). They stay on this device only
   *  and are NOT backed up. Omitted when 0. */
  unattributedCount?: number;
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
  /** 8 000 by default (the poll that backs up the live connection). */
  intervalMs?: number;
  minIntervalMs?: number;
  /** After a local change, push after this quiet period. 500 by default (never later than 1 000 after the first change of a
   *  burst); 0 disables. */
  enqueueDelayMs?: number;
  /** Live trigger: a Realtime socket whose events (not their data) start a pull. OFF unless set (the owner chose the 8 s poll on
   *  2026-12-04); nothing in the app sets it.
   *  `WebSocketImpl` and the timings exist for tests. */
  realtime?: boolean | Partial<Pick<RealtimeOptions, "WebSocketImpl" | "coalesceMs" | "heartbeatMs" | "backoffBaseMs" | "backoffMaxMs" | "random" | "doc" | "win">>;
  /** While the live connection is joined, the poll relaxes to one run per this many ms. 30 000 by default. */
  relaxedPollMs?: number;
  /** Disable focus/visibility/online/interval triggers (tests drive runs by hand). */
  autoSync?: boolean;
  autoSyncOptions?: AutoSyncOptions;
  /** Reports remote rows that beat an unsynced local edit (never dropped silently). */
  onOverridden?: (rows: RemoteApplyResult["overridden"]) => void;
  /** The account documents (profile / goals, preferences, recipes, saved portions). Absent = not synced (tests). */
  documents?: DocumentsLocal;
  /** How often to look for a document change that no event announces (the goals profile). 2500 by default; 0 disables. */
  documentsWatchMs?: number;
  /** Called after each automatic or manual run that was not skipped and did not error (`reason` says what started it). Not
   *  called for "signin": start() reports that one exactly once, after the bootstrap. Used by the shadow-foods pull (S3). */
  onRunSettled?: (reason: SyncReason) => void;
  /** Extra tables the live trigger listens to, on top of the synced ones (same rules: INSERT and UPDATE, owner only). */
  extraRealtimeTables?: readonly string[];
}

export interface SyncController {
  getView(): SyncViewState;
  subscribe(listener: (view: SyncViewState) => void): () => void;
  /** Run the bootstrap (migration or catch-up) and start the triggers. */
  start(): Promise<void>;
  /** A local transition of THIS tab's state: feed the outbox. */
  observe(prev: LocalSnapshot, next: LocalSnapshot): void;
  /** A document (goals, preferences, recipes, saved portions) may have changed on this device: push it soon. */
  documentsChanged(): void;
  syncNow(): Promise<SyncRunResult>;
  /** Stop triggers and timers. Keeps the stored sync state (a reload resumes it). */
  stop(): void;
  /** Sign-out: `stop()` and forget the account's outbox, cursors, ledger, shadow and status. The diary stays.
   *  Only an inert, owner-scoped last-synced snapshot (no token, outbox, cursor or status) is kept. */
  signOut(): void;
  /** The person has seen the kept copies (`keptCopies`): forget them. */
  dismissKeptCopies(): void;
  /** "Add": every guest item on this device becomes this account's and is sent (one `guest_migrations` row when the device's
   *  diary had not been handed over yet). Resolves when the run ends. */
  adoptGuestData(): Promise<void>;
  /** "Keep on this iPhone only": the guest data stays on the device, unowned and never sent; this account is not asked again. */
  keepGuestData(): void;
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
  /** Which account created / pulled each local row (S-02-R4). Device-level, shared by every tab; written while signed in. */
  const owners = createRowOwners(store, fallback);
  /** Only rows stamped with this account are admitted: guest rows (no owner) are never enqueued by any path but the person's Add,
   *  which stamps them first (R5-D1LEGACY). */
  const ctx = (): AdapterContext => ({ lookupFor: options.lookupFor, now: now(), owners: { userId, ownerOf: owners.ownerOf } });

  /** NEVER push a row another account owns (enforced at enqueue and again at push). Unowned rows are the guest's. */
  function mayPush(kind: "entry" | "custom_food", id: string): boolean {
    const keys = kind === "entry" ? [`entry:${id}`, `entry:${shadowStore.read().entries[id]?.localId ?? id}`] : [`custom:${id}`];
    return keys.every((key) => {
      const owner = owners.ownerOf(key);
      return owner === null || owner === userId;
    });
  }

  /** Rows this account is about to send become this account's (adoption), so no later account can claim them. */
  function stampEnqueued(changes: LocalChanges): void {
    const shadow = shadowStore.read();
    const keys: string[] = [];
    for (const food of changes.customFoods) keys.push(`custom:${food.clientId}`);
    for (const entry of changes.entries) keys.push(`entry:${shadow.entries[entry.clientEntryId]?.localId ?? entry.clientEntryId}`);
    owners.stamp(userId, keys);
  }
  /** Signed-out edits whose row was moved by another device meanwhile (counted in `signedOutChanges.conflicts`). */
  const carriedKeys = new Set<string>();

  let ready = false;
  let stopped = false;
  let roundTripConfirmed = false;
  let signedOutChanges: SignedOutChanges | undefined;
  /** Signed-out edits / removals still waiting for their compare-and-set check (counted as pending). */
  let unverified = 0;
  let conflictCount = 0;
  /** Kept copies (the shadow's conflict records), cached: read lazily, refreshed when they change. */
  let keptCache: ConflictRecord[] | null = null;
  const keptRecords = (): ConflictRecord[] => (keptCache ??= shadowStore.read().conflicts ?? []);
  let unattributed = 0;
  /** R5-D1LEGACY: the guest data this device holds, and whether the person is being asked about it. */
  let guest: GuestSummary = EMPTY_GUEST;
  let offered = false;
  /** Add or Keep was answered in this controller (a write the store refused must not ask again within the session). */
  let answered = false;
  /** Settles when this controller's bootstrap has finished (an Add clicked early waits for it). */
  let booted: Promise<void> = Promise.resolve();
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

  const documents: DocumentsSync | null = options.documents
    ? createDocumentsSync({ ownerId: userId, rest: client.rest, local: options.documents, store: accountStore, now })
    : null;
  let lastDocumentsAt = 0;
  let lastFingerprint = documents?.fingerprint() ?? "";
  let documentsTimer: ReturnType<typeof setInterval> | null = null;
  let realtime: RealtimeSync | null = null;
  let lastRunAt = 0;
  /** Automatic re-sync. `resyncActive` = a run failed and the sequence is under way; `resyncAttempts` = attempts STARTED in it. */
  let resyncActive = false;
  let resyncAttempts = 0;
  let attemptRunning = false;
  let resyncTimer: ReturnType<typeof setTimeout> | null = null;
  /** The sequence reached its fifth failed attempt: nothing runs automatically any more until the page is reloaded. */
  let stalled = false;

  const engine = createSyncEngine({
    ownerId: userId,
    client,
    outbox,
    state: stateStore,
    lock,
    getCredentials: options.getCredentials,
    guestStore: accountStore,
    canPush: mayPush,
    serverWins: (kind, id) => carriedKeys.has(`${kind}:${id}`),
    onRebase: (kind, payload, replaced) => {
      // The change won the re-merge (more edits on top of the same base) and was re-queued as the next version on top of the
      // row that moved. The value it is about to overwrite is kept as a copy first (R6-SYNC), then the ledger follows.
      const shadow = shadowStore.read();
      if (kind === "entry") {
        const mine = payload as SyncEntry;
        const theirs = replaced as SyncEntry;
        const known = shadow.entries[mine.clientEntryId];
        if (known) shadow.entries[known.clientEntryId] = { ...known, editVersion: payload.editVersion };
        const material = (theirs.deletedAt != null) !== (mine.deletedAt != null) || theirs.grams !== mine.grams || theirs.meal !== mine.meal;
        if (material) {
          recordConflict(shadow, {
            kind: "entry", id: theirs.clientEntryId, name: theirs.name, date: theirs.date, grams: theirs.grams, meal: theirs.meal,
            madeAt: theirs.updatedAt, localVersion: mine.editVersion, remoteVersion: theirs.editVersion, replaced: true,
            ...(theirs.deletedAt != null ? { deleted: true as const } : {}),
          });
          keptCache = null;
        }
      } else {
        const mine = payload as SyncCustomFood;
        const theirs = replaced as SyncCustomFood;
        const known = shadow.customs[mine.clientId];
        if (known) shadow.customs[known.clientId] = { ...known, editVersion: payload.editVersion };
        if (!sameCustomContent(mine, theirs)) {
          recordConflict(shadow, {
            kind: "custom_food", id: theirs.clientId, name: theirs.name, madeAt: theirs.updatedAt, localVersion: mine.editVersion,
            remoteVersion: theirs.editVersion, replaced: true, ...(theirs.deletedAt != null ? { deleted: true as const } : {}),
          });
          keptCache = null;
        }
      }
      shadowStore.write(shadow);
    },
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
    const lost = batch.afterConflict ? yieldToServer(shadow, batch) : [];
    const result = applyRemoteBatch(shadow, disk, batch, ctx());
    if (result.changed) local.write(result.local); // throws → the engine keeps the cursor and the queue
    shadowStore.write(shadow); // after the local write: a crash in between only replays the pull
    // Pulled rows belong to this account (S-02-R4): stamped so a later account on this device can never push them.
    owners.stamp(userId, [
      ...batch.customFoods.map((food) => `custom:${food.clientId}`),
      ...batch.entries.map((entry) => `entry:${shadow.entries[entry.clientEntryId]?.localId ?? entry.clientEntryId}`),
    ]);
    if (lost.length) for (const key of lost) dropQueued(key);
    if (result.overridden.length) options.onOverridden?.(result.overridden);
  }

  /** A conditional write found the row moved by another device and the engine decided the SERVER's row wins (S-02-R4 for a
   *  carried signed-out edit, whatever the timestamps say; S-02-R5 for every other lost write, by `localWinsLost`). The local
   *  copy that lost is kept as a record (never silently dropped) and counted, and the shadow row is rewound just enough
   *  that the ordinary merge applies the server's row. Returns the outbox keys of carried changes that must not be re-sent.
   *  A change the person has edited again since (the shadow is past what was sent) is left alone: its own push decides. */
  function yieldToServer(shadow: ShadowState, batch: RemoteBatch): string[] {
    const dropped: string[] = [];
    for (const lost of batch.lost ?? []) {
      const carried = carriedKeys.delete(lost.key);
      let record: ConflictRecord;
      if (lost.kind === "entry") {
        const mine = lost.local as SyncEntry;
        const remote = lost.remote as SyncEntry;
        const known = shadow.entries[mine.clientEntryId];
        if (!known || !(carried || known.editVersion === mine.editVersion)) continue;
        if (carried) dropped.push(lost.key);
        if (known.editVersion >= remote.editVersion) shadow.entries[mine.clientEntryId] = { ...known, editVersion: remote.editVersion - 1, updatedAt: toIso(0) };
        record = {
          kind: "entry", id: mine.clientEntryId, name: mine.name, date: mine.date, grams: mine.grams, meal: mine.meal,
          madeAt: mine.updatedAt, localVersion: mine.editVersion, remoteVersion: remote.editVersion,
          ...(mine.deletedAt != null ? { deleted: true as const } : {}),
        };
      } else if (lost.kind === "custom_food") {
        const mine = lost.local as SyncCustomFood;
        const remote = lost.remote as SyncCustomFood;
        const known = shadow.customs[mine.clientId];
        if (!known || !(carried || known.editVersion === mine.editVersion)) continue;
        if (carried) dropped.push(lost.key);
        if (known.editVersion >= remote.editVersion) shadow.customs[mine.clientId] = { ...known, editVersion: remote.editVersion - 1, updatedAt: toIso(0) };
        record = {
          kind: "custom_food", id: mine.clientId, name: mine.name, madeAt: mine.updatedAt, localVersion: mine.editVersion, remoteVersion: remote.editVersion,
          ...(mine.deletedAt != null ? { deleted: true as const } : {}),
        };
      } else continue;
      if (!lost.material) continue; // the same content under another version: nothing was lost
      recordConflict(shadow, record);
      keptCache = null;
      if (carried) noteConflict();
    }
    return dropped;
  }

  /** The queued change lost to the server's row: it must not be sent again. */
  function dropQueued(key: string): void {
    const op = outbox.list().find((item) => item.key === key);
    if (op) outbox.complete(op.key, op.rev);
  }

  /* -------------------------------------------------------------- local → outbox */

  function enqueueAll(changes: LocalChanges): void {
    stampEnqueued(changes);
    // One outbox write and one status announcement for the whole batch (was one of each per changed row).
    engine.enqueueBatch({ customFoods: changes.customFoods, entries: changes.entries });
  }

  /** Compare disk with the shadow and enqueue what differs (idempotent). */
  function flushLocal(): boolean {
    const snapshot = local.read();
    const shadow = shadowStore.read();
    const changes = observeLocal(shadow, null, snapshot, ctx());
    countUnattributed(snapshot, shadow);
    if (!changes.entries.length && !changes.customFoods.length) return false;
    enqueueAll(changes); // enqueue first, record second
    shadowStore.write(shadow);
    return true;
  }

  /** GUEST rows: on this device, owned by nobody, and not in this account's own ledger (nor another account's last-synced
   *  snapshot). Nothing proves they are this account's, so they are never sent without the person's Add (R5-D1LEGACY). */
  function guestRowKeys(snapshot: LocalSnapshot, shadow: ShadowState): string[] {
    const keys: string[] = [];
    for (const entry of snapshot.diary) {
      const key = `entry:${entry.id}`;
      if (!shadow.entries[shadow.byLocalId[entry.id] ?? entry.id] && !shadow.foreign?.[key]) keys.push(key);
    }
    for (const food of snapshot.customFoods) {
      const key = `custom:${food.id}`;
      if (!isSnapshotFoodId(food.id) && !shadow.customs[food.id] && !shadow.foreign?.[key]) keys.push(key);
    }
    return keys.length ? owners.unowned(keys) : [];
  }

  function summarizeGuest(snapshot: LocalSnapshot, shadow: ShadowState): GuestSummary {
    const keys = guestRowKeys(snapshot, shadow);
    const docs = documents?.guestSummary();
    return {
      entries: keys.filter((key) => key.startsWith("entry:")).length,
      customFoods: keys.filter((key) => key.startsWith("custom:")).length,
      recipes: docs?.recipes ?? 0,
      savedPortions: docs?.savedPortions ?? 0,
      goals: docs?.goals ?? false,
      preferences: docs?.preferences ?? false,
    };
  }

  /** Rows on this device that no account may receive and nothing proves whose they are (S-02-R5): reported, never silent. */
  function countUnattributed(snapshot: LocalSnapshot, shadow: ShadowState): void {
    const count = guestRowKeys(snapshot, shadow).length;
    if (count !== unattributed) {
      unattributed = count;
      refresh();
    }
    refreshGuest(snapshot, shadow);
  }

  /** Re-count the guest data; the question closes by itself once nothing is left to ask about. */
  function refreshGuest(snapshot: LocalSnapshot = local.read(), shadow: ShadowState = shadowStore.read()): void {
    const next = summarizeGuest(snapshot, shadow);
    if (offered && guestTotal(next) === 0) offered = false;
    if (!sameGuest(next, guest)) {
      guest = next;
      refresh();
    }
  }

  /** The account has not answered yet: offer the confirm (once per start; Add / Keep close it for good). */
  function offerAdoption(): void {
    const snapshot = local.read();
    guest = summarizeGuest(snapshot, shadowStore.read());
    const choice = readAdoptionChoice(userId, store, fallback);
    offered = guestTotal(guest) > 0 && choice !== "keep" && !answered;
  }

  /** S-02-R4: a row first seen in a local transition while this account is signed in is CREATED under it. Stamped at once
   *  (before sync is ready, before anything is queued) so a tab that dies without signing out still leaves the proof. */
  function stampCreated(prev: LocalSnapshot, next: LocalSnapshot): void {
    const before = new Set(prev.diary.map((entry: DiaryEntry) => entry.id));
    const beforeFoods = new Set(prev.customFoods.map((food) => food.id));
    owners.stamp(userId, [
      ...next.diary.filter((entry) => !before.has(entry.id)).map((entry) => `entry:${entry.id}`),
      ...next.customFoods.filter((food) => !beforeFoods.has(food.id) && !isSnapshotFoodId(food.id)).map((food) => `custom:${food.id}`),
    ]);
  }

  function observe(prev: LocalSnapshot, next: LocalSnapshot): void {
    if (stopped) return;
    stampCreated(prev, next);
    if (!ready) return;
    const shadow = shadowStore.read();
    const changes = observeLocal(shadow, prev, next, ctx());
    if (!changes.entries.length && !changes.customFoods.length) return;
    enqueueAll(changes);
    shadowStore.write(shadow);
    scheduleEnqueueSync();
  }

  /** A local change is pushed after a short quiet period, but never later than ENQUEUE_MAX_WAIT_MS after the first change of a
   *  burst (typing a quantity must not hold the push back for as long as the typing lasts). */
  const ENQUEUE_MAX_WAIT_MS = 1_000;
  let enqueueSince = 0;
  function scheduleEnqueueSync(): void {
    const delay = options.enqueueDelayMs ?? 500;
    if (delay <= 0 || stopped) return;
    const at = Date.now(); // real elapsed time, not the injected sync clock
    if (enqueueTimer) {
      clearTimeout(enqueueTimer);
    } else {
      enqueueSince = at;
    }
    const wait = Math.max(0, Math.min(delay, enqueueSince + Math.max(ENQUEUE_MAX_WAIT_MS, delay) - at));
    enqueueTimer = setTimeout(() => {
      enqueueTimer = null;
      void run("enqueue");
    }, wait);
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
   *  S-02-R4: this read is only an early exit. The write itself is ONE conditional request (`edit_version=eq.<base>`, base =
   *  the mark's `base`): if another device moves the row after this read, the write affects zero rows, the engine pulls the
   *  row, and `serverWins` makes the account's copy win here too (`yieldToServer`), counted in `signedOutChanges.conflicts`. */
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
        carriedKeys.add(`custom_food:${id}`);
        engine.enqueueCustomFood({ ...mark.next, baseVersion: mark.base });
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
        carriedKeys.add(`entry:${cid}`);
        engine.enqueueEntry({ ...shadowToSync(mark.next, ctx().lookupFor(local.read().customFoods)), baseVersion: mark.base });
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
    keptCache = null; // the check above may have recorded kept copies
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

  function skippedRun(skipped: SyncRunResult["skipped"]): SyncRunResult {
    return { skipped, pushed: 0, superseded: 0, conflicts: [], failed: 0, blocked: 0, pulled: { customFoods: 0, days: 0, entries: 0 }, moreToPull: false, collected: null, error: null };
  }

  function clearResyncTimer(): void {
    if (resyncTimer) clearTimeout(resyncTimer);
    resyncTimer = null;
  }

  /** Every run goes through here: the automatic triggers are held back while a re-sync sequence runs, offline or stalled. */
  async function run(reason: SyncReason): Promise<SyncRunResult> {
    if (AUTOMATIC_REASONS.has(reason) && !stopped) {
      if (stalled) return skippedRun("throttled"); // stopped for good until a reload
      if (reason === "online" && resyncActive) return attemptNow(); // the device is back: the next attempt runs at once and counts
      if (resyncActive) return skippedRun("throttled"); // the sequence owns the schedule
      if (!online() && reason !== "online") return skippedRun("throttled"); // offline is not a failure: wait for `online`
    }
    const result = await runOnce(reason);
    afterRun(reason, result);
    if (!stopped && !result.skipped && !result.error && reason !== "signin") options.onRunSettled?.(reason);
    return result;
  }

  async function runOnce(reason: SyncReason): Promise<SyncRunResult> {
    lastRunAt = now();
    // Signed-out edits and removals are checked against the account's row before they are sent.
    if (ready && !stopped) await settleCarried();
    // Anything the user changed that this tab has not recorded yet goes out in THIS run.
    if (ready && !stopped) flushLocal();
    const result = await engine.syncNow(reason);
    if (!result.error) {
      await syncDocuments(reason);
      if (ready) await flushAdoptRecord();
    }
    if (!stopped && !result.skipped && !result.error && !result.moreToPull) {
      const box = engine.getStatus();
      if (box.pending === 0 && box.blocked === 0 && unverified === 0 && !roundTripConfirmed) {
        roundTripConfirmed = true;
        refresh();
      }
    }
    return result;
  }

  /** A run FAILED when the service errored, did not answer while the device is online, or refused changes. A run another tab holds,
   *  an expired sign-in and the browser being offline are not failures (they start no attempts). */
  function failed(result: SyncRunResult): boolean {
    if (result.error && NEEDS_SIGN_IN.has(result.error.kind)) return false;
    return !!result.error || result.failed > 0 || result.blocked > 0 || engine.getStatus().blocked > 0;
  }

  /** After the last attempt: refused changes are the ONLY problem (the run reached the service, pushed and pulled; nothing
   *  failed, timed out or errored, and no change is parked behind a server failure). */
  function onlyRefused(result: SyncRunResult): boolean {
    if (result.halted || result.failed > 0 || result.skipped) return false;
    const box = engine.getStatus();
    return box.refused > 0 && box.parked === 0;
  }

  function afterRun(reason: SyncReason, result: SyncRunResult): void {
    const wasAttempt = reason === "retry";
    if (wasAttempt) attemptRunning = false;
    if (stopped || stalled || result.skipped) {
      refresh();
      return;
    }
    if (result.error && NEEDS_SIGN_IN.has(result.error.kind)) {
      // Signing in again is the person's step, not a sync failure: no attempts.
      resetResync();
      return;
    }
    if (!failed(result)) {
      resetResync(); // any success resets the count and returns to the normal 8 s poll
      return;
    }
    if (!online()) {
      // Offline is not a failure: this attempt does not count; the next one runs the moment `online` fires.
      if (wasAttempt) resyncAttempts = Math.max(0, resyncAttempts - 1);
      clearResyncTimer();
      refresh();
      return;
    }
    if (!resyncActive) {
      resyncActive = true;
      resyncAttempts = 0;
    }
    if (wasAttempt && resyncAttempts >= RESYNC_ATTEMPTS) {
      if (onlyRefused(result) && engine.setAsideRefused() > 0) {
        // The server only ever refused those changes (everything else got through): set them aside, sync carries on.
        const box = engine.getStatus();
        if (!result.moreToPull && box.pending === 0 && unverified === 0) roundTripConfirmed = true;
        resetResync();
        return;
      }
      stall();
      return;
    }
    if (wasAttempt || !resyncTimer) scheduleAttempt(); // a manual run that fails mid-sequence keeps the running countdown
    refresh();
  }

  function resetResync(): void {
    clearResyncTimer();
    resyncActive = false;
    resyncAttempts = 0;
    attemptRunning = false;
    refresh();
  }

  /** Wait the next step of 5 / 10 / 20 / 40 / 80 s, then run the attempt. Offline at that moment: hold it for `online`. */
  function scheduleAttempt(): void {
    clearResyncTimer();
    if (stopped || stalled || resyncAttempts >= RESYNC_ATTEMPTS) return;
    resyncTimer = setTimeout(() => {
      resyncTimer = null;
      if (stopped || stalled || attemptRunning) return;
      if (!online()) return; // `online` runs it
      void attemptNow().catch(() => undefined);
    }, RESYNC_DELAYS_MS[resyncAttempts]);
  }

  /** One automatic attempt: reopen refused changes, then a forced run that ignores per-change backoff. */
  async function attemptNow(): Promise<SyncRunResult> {
    if (attemptRunning || stalled || stopped) return skippedRun("throttled");
    clearResyncTimer();
    resyncActive = true;
    attemptRunning = true;
    resyncAttempts += 1;
    engine.retryBlocked();
    refresh();
    const result = await runOnce("retry");
    afterRun("retry", result);
    // Same settle rule as `run`: a retry that got through counts as a settled run (the shadow-foods pull follows it, gated).
    if (!stopped && !result.skipped && !result.error) options.onRunSettled?.("retry");
    return result;
  }

  /** The fifth attempt failed: stop every automatic attempt and the poll. Local changes keep saving on the device. */
  function stall(): void {
    stalled = true;
    resyncActive = false;
    attemptRunning = false;
    clearResyncTimer();
    stopAuto?.();
    stopAuto = null;
    realtime?.stop();
    realtime = null;
    if (enqueueTimer) clearTimeout(enqueueTimer);
    enqueueTimer = null;
    refresh();
  }

  /** Push / pull the account documents after the diary round. A missing table or a failure here never changes the diary
   *  status; it shows up only as `documents` in the view. Throttled for the passive triggers (focus, interval…). */
  async function syncDocuments(reason: SyncReason): Promise<void> {
    if (!documents || stopped || !ready) return;
    const passive = reason === "focus" || reason === "visibility" || reason === "interval" || reason === "online";
    if (passive && now() - lastDocumentsAt < 5_000 && !documents.hasLocalChange()) return;
    lastDocumentsAt = now();
    const before = documents.fingerprint();
    let pulledAny = false;
    try {
      const outcome = await lock.run(`docs:${userId}`, () => documents.sync());
      pulledAny = outcome.acquired && outcome.value.pulled.length > 0;
    } catch {
      // never breaks the diary sync
    }
    if (stopped) return;
    // What this run pulled is already seen; an edit made while it ran is pushed by the next run.
    const after = documents.fingerprint();
    lastFingerprint = after;
    if (!pulledAny && after !== before && documents.hasLocalChange()) scheduleEnqueueSync();
    refresh();
  }

  function online(): boolean {
    const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
    return nav?.onLine !== false;
  }

  /** `snapshot`: the status the engine just announced (an enqueue's emit already read the outbox once); without it the engine is asked. */
  function compute(snapshot?: SyncStatus): SyncViewState {
    const status = snapshot ?? engine.getStatus();
    let phase: SyncUiPhase;
    let error = status.error;
    if (status.phase === "syncing") phase = "syncing";
    else if (status.phase === "signed-out") {
      phase = "error";
      error = { kind: "signed-out", message: t("Your sign-in expired. Sign in again to sync.") };
    } else if (status.phase === "offline") phase = online() ? "error" : "offline"; // no answer while the device is online is a failure
    else if (status.phase === "error") phase = "error";
    else phase = "idle";
    // The browser knows it is offline before any request fails: say so, and say it will sync later.
    if (!online() && phase !== "syncing") phase = "offline";
    if (stalled) phase = "error";
    const docs = documents?.getState();
    const records = keptRecords();
    const docsState = !docs ? null : docs.unavailable ? "unavailable" : docs.error ? "error" : docs.pending > 0 ? "pending" : null;
    return {
      phase,
      lastSyncedAt: status.lastSyncedAt,
      moreToPull: status.moreToPull,
      pendingCount: status.pending + unverified + (docs?.pending ?? 0),
      blockedCount: status.blocked,
      ...(status.setAside > 0 ? { setAsideCount: status.setAside } : {}),
      error,
      ...(stalled ? { stalled: true as const } : resyncActive ? { retrying: { attempt: Math.min(RESYNC_ATTEMPTS, attemptRunning ? resyncAttempts : resyncAttempts + 1), of: RESYNC_ATTEMPTS } } : {}),
      roundTripConfirmed,
      migration: status.migration,
      ...(signedOutChanges ? { signedOutChanges } : {}),
      ...(docsState && docs ? { documents: { state: docsState, pending: docs.pending } } : {}),
      ...(records.length ? { keptCopies: { count: records.length, records } } : {}),
      ...(unattributed > 0 ? { unattributedCount: unattributed } : {}),
      ...(offered && guestTotal(guest) > 0 ? { adoption: guest } : {}),
    };
  }

  function refresh(snapshot?: SyncStatus): void {
    const next = compute(snapshot);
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
    if (event.key === null || event.key === shadowStorageKey(userId)) keptCache = null; // another tab recorded (or cleared) kept copies
    if (event.key === null || event.key.startsWith("mike:sync:")) {
      // Another tab may have answered the question (Add stamps the rows, Keep records the choice): re-count before showing it.
      if (offered && !stopped && !answered) {
        if (readAdoptionChoice(userId, store, fallback) === "keep") offered = false;
        refreshGuest();
      }
      refresh();
    }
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
    clearLegacySessionOwner([accountStore, fallback]); // R6-SYNC: the retired session record (an older build's) is removed, never read

    keptCache = null; // the shadow may be restored below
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

    // Guest data (nobody's) is only ASKED about here, never taken (R5-D1LEGACY).
    offerAdoption();
    refresh();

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
      // The diary that was handed over to the other account is theirs and stays local. Rows THIS account created or pulled are
      // its own (stamped, or already in its ledger) and keep syncing across reloads (S-02-R5): flagging them local-only here
      // silently stopped every later edit of an account that is not the device's first.
      const keys = [...snapshot.diary.map((entry) => `entry:${entry.id}`), ...snapshot.customFoods.map((food) => `custom:${food.id}`)];
      const mine = owners.ownedBy(userId, keys);
      const known = (key: string): boolean =>
        key.startsWith("entry:") ? !!shadow.entries[shadow.byLocalId[key.slice(6)] ?? key.slice(6)] : !!shadow.customs[key.slice(7)];
      markAllLocalOnly(shadow, snapshot, (key) => !shadow.foreign?.[key] && (mine.has(key) || known(key)));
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
    if (!hasLocal && !marker?.claimedBy && !(guestTotal(guest) > 0 && offered)) {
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

    if (marker?.claimedBy !== userId) {
      // R5-D1LEGACY: the device's diary has not been handed over, and a sign-in never hands it over by itself. What this account
      // made while signed in (stamped) syncs as ordinary changes; the guest rows wait for the person's Add (`adoptGuestData`).
      flushLocal();
      ready = true;
      await run("signin");
      return;
    }

    // This account's hand-over was interrupted after its Add: everything stamped to it is sent, at the version the shadow
    // already holds (or v1), recorded BEFORE the engine enqueues; a crash in between leaves the claim pending.
    const shadow = shadowStore.read();
    const all = allLocalForMigration(shadow, snapshot, ctx());
    for (const entry of carried.entries) if (!all.entries.some((e) => e.clientEntryId === entry.clientEntryId)) all.entries.push(entry);
    for (const food of carried.customFoods) if (!all.customFoods.some((f) => f.clientId === food.clientId)) all.customFoods.push(food);
    shadowStore.write(shadow);
    stampEnqueued(all); // rows this account already owns (the hand-over of the guest rows stamped them at Add)
    ready = true;
    const outcome = await engine.firstSignIn({ localEntries: all.entries, localCustomFoods: all.customFoods });
    const finished = outcome.run;
    if (!stopped && outcome.status === "synced" && finished && !finished.skipped && !finished.error && !finished.moreToPull) {
      const box = engine.getStatus();
      if (box.pending === 0 && box.blocked === 0) roundTripConfirmed = true;
    }
    if (!finished?.error) await syncDocuments("signin");
    refresh();
  }

  /* -------------------------------------------------------------- guest data: Add / Keep (R5-D1LEGACY) */

  /** "Add": the ONLY place guest rows and documents become this account's. They are stamped first (so the same gate that guards
   *  every other path admits them), then sent: the first-sign-in union with one `guest_migrations` row when the device's diary
   *  had not been handed over, otherwise as ordinary new rows. */
  async function adoptGuestData(): Promise<void> {
    await booted;
    if (stopped) return;
    const outcome = await lock.run(`adopt:${userId}`, async () => {
      const snapshot = local.read();
      const shadow = shadowStore.read();
      const keys = guestRowKeys(snapshot, shadow);
      owners.stamp(userId, keys);
      for (const key of keys) delete shadow.localOnly[key]; // they were held back as guest rows; now they are this account's
      shadowStore.write(shadow);
      try {
        documents?.adoptGuest();
      } catch {
        // best effort: the documents stay guest and the question comes back
      }
      answered = true;
      offered = false;
      writeAdoptionChoice(userId, "add", now(), store, fallback);
      refreshGuest(snapshot, shadow);
      refresh();
      const marker = readGuestMarker(store);
      if (!marker?.claimedBy && keys.length > 0 && ready) {
        const fresh = shadowStore.read();
        const all = allLocalForMigration(fresh, snapshot, ctx());
        shadowStore.write(fresh);
        stampEnqueued(all);
        // The hand-over is the GUEST diary: what the account already holds (or queued itself) is not part of its count.
        const handedEntries = new Set(keys.filter((key) => key.startsWith("entry:")).map((key) => fresh.byLocalId[key.slice(6)] ?? key.slice(6)));
        const handedFoods = new Set(keys.filter((key) => key.startsWith("custom:")).map((key) => key.slice(7)));
        const first = await engine.firstSignIn({
          localEntries: all.entries.filter((entry) => handedEntries.has(entry.clientEntryId)),
          localCustomFoods: all.customFoods.filter((food) => handedFoods.has(food.clientId)),
        });
        const finished = first.run;
        if (!stopped && first.status === "synced" && finished && !finished.skipped && !finished.error && !finished.moreToPull) {
          const box = engine.getStatus();
          if (box.pending === 0 && box.blocked === 0) roundTripConfirmed = true;
        }
        if (!finished?.error) await syncDocuments("manual");
        refresh();
        return;
      }
      if (ready) {
        // Not the device's first hand-over (another account's, or rows made after this account's own): the Add still leaves its one
        // `guest_migrations` row, kept until the service has it (R6-SYNC).
        if (keys.length > 0) {
          writeAdoptRecord({
            id: newAdoptionId(),
            counts: {
              entries: keys.filter((key) => key.startsWith("entry:")).length,
              custom_foods: keys.filter((key) => key.startsWith("custom:")).length,
              days: 0,
            },
          });
        }
        flushLocal();
        await run("manual");
        await flushAdoptRecord();
      }
    });
    if (!outcome.acquired) refreshGuest();
  }

  interface AdoptRecord {
    id: string;
    counts: Record<string, number>;
  }
  function newAdoptionId(): string {
    const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;
    return `adopt-${random}`;
  }
  function readAdoptRecord(): AdoptRecord | null {
    try {
      const raw = accountStore.getItem(adoptRecordKey(userId));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AdoptRecord> | null;
      return parsed && typeof parsed.id === "string" && parsed.counts && typeof parsed.counts === "object" ? (parsed as AdoptRecord) : null;
    } catch {
      return null;
    }
  }
  function writeAdoptRecord(record: AdoptRecord): void {
    try {
      accountStore.setItem(adoptRecordKey(userId), JSON.stringify(record));
    } catch {
      // not durable: tried once in this session
      pendingAdoptRecord = record;
    }
  }
  let pendingAdoptRecord: AdoptRecord | null = null;
  /** Send the Add's `guest_migrations` row if one is waiting; forgotten once the service has it. */
  async function flushAdoptRecord(): Promise<void> {
    if (stopped) return;
    const record = readAdoptRecord() ?? pendingAdoptRecord;
    if (!record) return;
    if (!(await engine.recordAdoption(record.id, record.counts))) return;
    pendingAdoptRecord = null;
    try {
      accountStore.removeItem(adoptRecordKey(userId));
    } catch {
      // best effort: the next flush repeats the idempotent write
    }
  }

  /** "Keep on this iPhone only": nothing of it is ever sent, and this account is not asked again. Not an inference, not a default:
   *  it is the person's answer. */
  function keepGuestData(): void {
    if (stopped) return;
    answered = true;
    offered = false;
    writeAdoptionChoice(userId, "keep", now(), store, fallback);
    refresh();
  }

  /* -------------------------------------------------------------- lifecycle */

  function stop(): void {
    // Whatever this account edited on the device is stamped as its own before it can sign out (D1-R2 provenance).
    try {
      documents?.claim();
    } catch {
      // best effort
    }
    stopped = true;
    ready = false;
    stopAuto?.();
    stopAuto = null;
    clearResyncTimer();
    realtime?.stop();
    realtime = null;
    if (documentsTimer) clearInterval(documentsTimer);
    documentsTimer = null;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onDocumentsVisibility);
    if (enqueueTimer) clearTimeout(enqueueTimer);
    enqueueTimer = null;
    globalThis.removeEventListener?.("storage", onStorage as EventListener);
    globalThis.removeEventListener?.("online", onOnlineChange);
    globalThis.removeEventListener?.("offline", onOnlineChange);
    listeners.clear();
  }

  function documentsChanged(): void {
    if (stopped || !documents) return;
    const fingerprint = documents.fingerprint();
    if (fingerprint === lastFingerprint) return;
    lastFingerprint = fingerprint;
    documents.claim(); // an edit made now, while this account is signed in, is this account's (at once, even before the first run)
    if (ready && documents.hasLocalChange()) {
      refresh(); // the status shows "pending" at once
      scheduleEnqueueSync();
    }
  }

  /** The document watch runs once as the page hides and once as it returns, so
   *  an edit made while hidden is still claimed and pushed; the interval
   *  itself only fingerprints while visible. */
  function onDocumentsVisibility(): void {
    documentsChanged();
  }

  function startTriggers(): void {
    if (options.autoSync === false || stopAuto || stalled) return;
    const watchMs = options.documentsWatchMs ?? 2500;
    if (documents && watchMs > 0 && !documentsTimer) {
      // This module is also driven by tests with fake clocks and no document:
      // without one the watch keeps its plain interval.
      const doc = typeof document !== "undefined" ? document : null;
      if (doc) {
        documentsTimer = setInterval(() => {
          if (!doc.hidden) documentsChanged();
        }, watchMs);
        doc.addEventListener("visibilitychange", onDocumentsVisibility);
      } else {
        documentsTimer = setInterval(documentsChanged, watchMs);
      }
    }
    const relaxedMs = options.relaxedPollMs ?? 30_000;
    stopAuto = startAutoSync(
      { syncNow: (reason) => run(reason ?? "manual") },
      {
        intervalMs: options.intervalMs ?? DEFAULT_POLL_INTERVAL_MS,
        // While the live connection is joined the poll is only a safety net: one run every `relaxedMs`.
        skipTick: () => !!realtime?.joined() && now() - lastRunAt < relaxedMs,
        ...(options.autoSyncOptions ?? {}),
      },
    );
    startRealtime();
  }

  /** The live trigger. An event only starts a pull (reason "realtime"): its payload is never applied as data. */
  function startRealtime(): void {
    if (!options.realtime || realtime) return;
    const extra = typeof options.realtime === "object" ? options.realtime : {};
    realtime = createRealtimeSync({
      baseUrl: options.baseUrl,
      anonKey: options.anonKey,
      userId,
      getCredentials: options.getCredentials,
      onChange: () => void run("realtime").catch(() => undefined),
      tables: [...REALTIME_TABLES, ...(options.extraRealtimeTables ?? [])],
      ...extra,
    });
    realtime.start();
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
      const booting = lock.run(`bootstrap:${userId}`, async () => {
        await bootstrap();
        return true;
      }).catch(() => ({ acquired: true as const, value: false }));
      booted = booting.then(() => undefined);
      const claimed = await booting;
      let signinRun: SyncRunResult | null = null;
      if (!claimed.acquired) {
        // Another tab is bootstrapping this account: just catch up with what it leaves behind.
        flushLocal();
        ready = true;
        signinRun = await run("signin");
      }
      refresh();
      // Same rule as the run path: a skipped or failed run does not settle. No run here means the bootstrap alone, which does.
      if (!stopped && (signinRun === null || (!signinRun.skipped && !signinRun.error))) options.onRunSettled?.("signin");
    },
    observe,
    documentsChanged,
    syncNow: () => run("manual"),
    adoptGuestData,
    keepGuestData,
    dismissKeptCopies() {
      const shadow = shadowStore.read();
      if (!shadow.conflicts?.length) return;
      delete shadow.conflicts;
      shadowStore.write(shadow);
      keptCache = null;
      refresh();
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

/** Account DELETED, this device's data KEPT (M2-D2-R3). Nobody can sign in as that account again, so sync forgets it
 *  completely (outbox + backups, cursors, shadow, documents baseline, the retained documents baseline, the last-synced
 *  snapshot) and never writes the inert snapshot. What it deliberately does NOT touch is the ownership registries
 *  (`mike:sync:row-owners:v1` for the diary, `mike:sync:doc-owners:v1` + copies for recipes / goals / preferences):
 *  every kept row and item stays stamped to the deleted account id, so no other account ever adopts or pushes it. It
 *  stays on the device, local only. (Erasing the device is `clearOwnerSyncState`, which drops those registries too.) */
export function retireOwnerSyncState(ownerId: string, stores: Array<KeyValueStore | null | undefined>): void {
  clearSessionOwner(stores);
  for (const store of stores) {
    if (!store) continue;
    for (const key of [...ownerSyncKeys(ownerId), LAST_SYNCED_KEY]) {
      try {
        store.removeItem(key);
      } catch {
        // best effort
      }
    }
    dropRetainedDocumentsBaseline(ownerId, store);
  }
}
