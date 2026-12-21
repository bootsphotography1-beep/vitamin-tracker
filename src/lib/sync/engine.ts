/** Sync core · engine: push the outbox, pull by cursor, merge, first-sign-in
 *  union. Plan §8.3. Standalone: it is handed its client, storage, lock,
 *  credentials and an `applyRemote` callback, and touches no React state.
 *
 *  M2 wiring (S-02/S-03) only has to:
 *   1. build the engine once per signed-in user (`createSyncEngine`),
 *   2. call `enqueueEntry` / `enqueueCustomFood` / `enqueueDay` after each
 *      local mutation (mapping local → `SyncEntry` is theirs),
 *   3. merge `applyRemote(batch)` into state with `mergeEntries` & friends,
 *   4. call `syncNow(reason)` on sign-in, focus, visibility and an 8 s tick
 *      while visible (`startAutoSync` wires the triggers), and render
 *      `getStatus()` truthfully. After a failed run the controller's own
 *      automatic re-sync (5, 10, 20, 40, 80 s) calls `syncNow("retry")`.
 *
 *  DELIVERY GUARANTEE: an op leaves the outbox only after the server
 *  confirmed it (or proved it already holds the same or newer version).
 *  Anything else — offline, 5xx, expired token, a crash mid-push, a thrown
 *  `applyRemote` — leaves it queued with backoff. The cursor only advances
 *  after `applyRemote` resolved for that page.
 *
 *  FAILURE ISOLATION: a request with no answer (network, timeout), a 429 or an
 *  auth failure stops the run. A 5xx on one op does not: the op is parked with
 *  exponential, jittered, persisted backoff and the run goes on. After 3 back-to-back
 *  5xx with no success between, this run stops PUSHING (looks like an outage) but still
 *  PULLS (the pull is the probe: if it works the outage theory was wrong and the untried
 *  ops are pushed; if it fails the run ends with that error). A 5xx that keeps hitting
 *  one op after the pull worked is PARKED after `maxAttempts`: shown as `blocked` (kept,
 *  visible) but retried BY ITSELF on a long capped backoff (10 min doubling to 1 h, see
 *  `parkedDelay`), so it is sent once the server heals; `retryBlocked` reopens it at once.
 *  A permanent 4xx rejection (validation, forbidden) stays blocked until `retryBlocked`.
 *
 *  CREDENTIALS: `getCredentials` is bounded like a request (`credentialsTimeoutMs`, default
 *  15 s). A provider that never answers ends the run as a retryable `timeout` (phase
 *  "offline"), never as "signed out", and never holds the run (or `inflight`) forever.
 *
 *  PULL CAP: a pull that stops at `maxPages` with pages remaining is NOT "synced":
 *  `lastSyncedAt` stays put, `moreToPull` is set (run result, status and the persisted sync
 *  state, so it survives a restart) and the next run continues from the saved cursor. It is
 *  only reported when a one-row probe past the last page confirms rows really remain.
 *  Phases: "offline" = no answer at all; anything the service answered is "error".
 *
 *  KNOWN SCHEMA LIMITS (no server change assumed; see types.ts header):
 *   - `updated_at` is a client clock and no trigger maintains it (R6-SYNC: it never decides a conflict; `edit_version` does). To make
 *     the pull cursor order by ARRIVAL, the wire `updated_at` is stamped at
 *     first push attempt (max(now, edit time)) and kept identical on every
 *     retry. Pulls also re-read an overlap window (default 2 min) to absorb
 *     small clock skew; the merge is idempotent so the overlap is free.
 *     Residual risk: a device whose clock is wrong by MORE than the overlap
 *     can publish rows older than another device's cursor. `fullPull()`
 *     (no cursor) is the repair and runs on every first sign-in. A server
 *     `before update … set updated_at = now()` trigger would remove the risk.
 *   - Guaranteed idempotency uses the existing unique keys only:
 *     (owner_id, client_entry_id), (owner_id, local_date),
 *     (user_id, client_migration_id). */

import type { SyncLock } from "./lock";
import {
  ensureGuestMarker,
  readGuestMarker,
  writeGuestMarker,
  type GuestMarker,
  type KeyValueStore,
  type Outbox,
  type OutboxInput,
  type OutboxKind,
  type OutboxOp,
  type SyncStateStore,
} from "./outbox";
import {
  DEFAULT_TIMEOUT_MS,
  customFoodFromRow,
  customFoodToRow,
  dayFromRow,
  entryFromRow,
  entryToRow,
  overlapFrom,
  type SyncClient,
  type PullRequest,
} from "./client";
import { sameCustomContent, unionDiaries, type UnionResult } from "./merge";
import {
  SyncError,
  isRemoteIdentity,
  isUuid,
  parseTime,
  sameInstant,
  toIso,
  toSyncError,
  type CredentialsProvider,
  type CustomFoodRow,
  type DayRow,
  type EntryRow,
  type PullCursor,
  type SyncCustomFood,
  type SyncDay,
  type SyncEntry,
  type SyncTable,
} from "./types";
import { t } from "../../i18n";

/** One page of remote rows, already mapped to domain types. The app merges
 *  these into its own state (`mergeEntries`, `mergeCustomFoods`, `mergeDay`)
 *  and MUST make that durable before resolving; the cursor moves after. */
export interface RemoteBatch {
  customFoods: SyncCustomFood[];
  days: SyncDay[];
  entries: SyncEntry[];
  /** S-02-R4: set when this batch is the row a CONDITIONAL PUSH just lost to (zero rows affected: another device moved
   *  the row past the version the change was made on). The server's copy is the winner; the app keeps its own copy as a
   *  conflict record instead of re-merging by timestamp. Absent on an ordinary pull. */
  afterConflict?: boolean;
  /** S-02-R5: with `afterConflict`, the local changes that lost (exactly what was queued, and the server row that won). The app
   *  keeps each material loser as a record the person can see; nothing is dropped without one. */
  lost?: PushConflict[];
}

/** "retry" = one of the automatic re-sync attempts after a failed run (the controller schedules them 5, 10, 20, 40 and 80 s apart):
 *  like "manual" it ignores per-op backoff, so every queued change is really tried again. */
export type SyncReason = "signin" | "focus" | "visibility" | "interval" | "online" | "manual" | "enqueue" | "realtime" | "retry";
export type SyncPhase = "signed-out" | "idle" | "syncing" | "offline" | "error";

export interface SyncStatus {
  phase: SyncPhase;
  /** Epoch ms of the last FULL round trip (everything pushed, pull applied). */
  lastSyncedAt: number | null;
  pending: number;
  blocked: number;
  /** Of `blocked`: changes the server refused (a permanent rejection). Only these are ever set aside. */
  refused: number;
  /** Of `blocked`: changes parked after repeated 5xx (a server failure; never set aside). */
  parked: number;
  /** Refused changes set aside for good: kept on this device, out of the push queue, never sent again. */
  setAside: number;
  /** False while queued work only lives in memory (storage refused it). */
  durable: boolean;
  /** The last pull stopped at `maxPages` with rows still remaining: not fully synced. The next run continues. */
  moreToPull: boolean;
  /** Damaged stored queue copies that nothing could recover (kept quarantined, may hold lost ops). 0 normally. */
  unreadable: number;
  error: { kind: string; message: string } | null;
  migration: "none" | "pending" | "completed";
}

/** A queued local edit that lost to a newer remote row at push time. By the §8.3
 *  rules the remote row wins and has already been handed to `applyRemote`; this
 *  record lets the caller show or log what the local edit was. Nothing is dropped
 *  silently: `local` is the exact queued payload. */
export interface PushConflict {
  kind: OutboxKind;
  /** Outbox key, e.g. `entry:<clientEntryId>`. */
  key: string;
  local: SyncEntry | SyncCustomFood | SyncDay;
  remote: SyncEntry | SyncCustomFood | SyncDay;
  /** True when the loser differed in grams/meal/name/serving/completion, or was live against a tombstone. */
  material: boolean;
}

export interface SyncRunResult {
  skipped: "locked" | "throttled" | "signed-out" | null;
  pushed: number;
  /** Ops where the server already held the same or a newer version. */
  superseded: number;
  /** Local edits that lost to a newer remote row this run (they count in `superseded` too). */
  conflicts: PushConflict[];
  /** Ops that failed this run and stay queued. */
  failed: number;
  blocked: number;
  /** The run itself broke off (the service did not answer, timed out, errored, or the pull failed): not only refused changes. */
  halted?: true;
  pulled: { customFoods: number; days: number; entries: number };
  /** The pull hit `maxPages` with pages remaining; the cursor is saved and the next run continues. */
  moreToPull: boolean;
  /** Remote rows seen during this run (only when `collect` was requested). */
  collected: RemoteBatch | null;
  error: SyncError | null;
}

export interface FirstSignInInput {
  localEntries: readonly SyncEntry[];
  localCustomFoods: readonly SyncCustomFood[];
  localDays?: readonly SyncDay[];
}

export interface FirstSignInResult {
  status: "synced" | "pending" | "already-migrated" | "skipped";
  reason?: "claimed-by-other-account";
  /** Union of the local diary and the account diary (null until the pull finished). */
  union: UnionResult | null;
  run: SyncRunResult | null;
  clientMigrationId: string;
}

export interface SyncEngineConfig {
  ownerId: string;
  client: SyncClient;
  outbox: Outbox;
  state: SyncStateStore;
  lock: SyncLock;
  getCredentials: CredentialsProvider;
  applyRemote: (batch: RemoteBatch) => void | Promise<void>;
  /** Where the guest marker lives (device-level, NOT owner scoped). */
  guestStore: KeyValueStore;
  now?: () => number;
  random?: () => number;
  newId?: () => string;
  timezone?: () => string;
  /** S-02-R4 (privacy): false = this row belongs to another account on this device and must never be sent to this one.
   *  Asked at enqueue AND again right before a push. Default: everything is pushable. */
  canPush?: (kind: "entry" | "custom_food", id: string) => boolean;
  /** S-02-R4: true = when this row's conditional write loses, the SERVER's copy wins whatever the versions say (a signed-out
   *  edit must never beat a change another device made meanwhile). Default false: the higher edit_version wins, and a
   *  winning local edit is re-sent on top of the row that moved. */
  serverWins?: (kind: "entry" | "custom_food", id: string) => boolean;
  /** A local change that won the merge after a lost conditional write was re-queued at `payload.editVersion` on top of the
   *  row that moved: the app's ledger must follow. `replaced` is the other device's row this change is about to overwrite:
   *  the app keeps its value as a copy (R6-SYNC), so a winning edit never drops a value silently either. */
  onRebase?: (kind: "entry" | "custom_food", payload: SyncEntry | SyncCustomFood, replaced: SyncEntry | SyncCustomFood) => void;
  pageSize?: number;
  overlapMs?: number;
  maxAttempts?: number;
  /** Focus/visibility/interval triggers are skipped inside this window. */
  minIntervalMs?: number;
  maxPages?: number;
  /** Bound on `getCredentials` (default 15 s, the same as a request). On expiry the run ends as a retryable `timeout`. */
  credentialsTimeoutMs?: number;
}

export interface EnqueueBatch {
  customFoods?: readonly SyncCustomFood[];
  days?: readonly SyncDay[];
  entries?: readonly SyncEntry[];
}

export interface SyncEngine {
  enqueueEntry(entry: SyncEntry): { durable: boolean };
  enqueueCustomFood(food: SyncCustomFood): { durable: boolean };
  enqueueDay(day: SyncDay): { durable: boolean };
  /** Enqueue many rows in ONE outbox write and announce it ONCE (custom foods, then days, then entries; `canPush` filters apply
   *  as for the single calls). All-or-nothing durability: `durable` is false when the whole batch only reached memory. */
  enqueueBatch(rows: EnqueueBatch): { durable: boolean; count: number };
  syncNow(reason?: SyncReason, options?: { force?: boolean }): Promise<SyncRunResult>;
  /** Pull everything (no cursor). The repair for clock-skew misses. */
  fullPull(): Promise<SyncRunResult>;
  firstSignIn(input: FirstSignInInput): Promise<FirstSignInResult>;
  /** R6-SYNC: an Add that is NOT the first hand-over of the device's diary (a second account's Add, or this account's Add of rows
   *  made later) still records itself: one `guest_migrations` row, completed with what was added. Idempotent by id; false when
   *  the service could not be reached (the caller keeps the record and tries again). */
  recordAdoption(clientMigrationId: string, counts: Record<string, number>): Promise<boolean>;
  retryBlocked(): number;
  /** Set the refused changes aside for good (see `Outbox.setAsideRefused`). Returns how many. */
  setAsideRefused(): number;
  getStatus(): SyncStatus;
  subscribe(listener: (status: SyncStatus) => void): () => void;
}

function emptyRun(): SyncRunResult {
  return { skipped: null, pushed: 0, superseded: 0, conflicts: [], failed: 0, blocked: 0, pulled: { customFoods: 0, days: 0, entries: 0 }, moreToPull: false, collected: null, error: null };
}

function cursorOf(row: { updated_at: string; id?: string }): PullCursor {
  return { updatedAt: row.updated_at, id: row.id ?? "" };
}

function cursorAfter(a: PullCursor, b: PullCursor): boolean {
  const ta = parseTime(a.updatedAt);
  const tb = parseTime(b.updatedAt);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta > tb;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return a.id > b.id;
}

/** Focus, visibility and interval runs closer than this to the last finished run are skipped (a double focus event, a
 *  tab switch burst). Short on purpose: coming back to a tab must show the other device's change at once. */
export const DEFAULT_MIN_INTERVAL_MS = 2_000;
/** How often a visible page looks for changes made elsewhere when no live connection says so. */
export const DEFAULT_POLL_INTERVAL_MS = 8_000;

export function createSyncEngine(config: SyncEngineConfig): SyncEngine {
  if (!isUuid(config.ownerId)) {
    // On-device accounts (`acct-…`) have no remote identity: never sync them.
    throw new SyncError("signed-out", t("Only a signed-in cloud account can sync."));
  }
  const { ownerId, client, outbox, state, lock } = config;
  const now = config.now ?? (() => Date.now());
  const newId =
    config.newId ??
    (() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${now().toString(16)}-${Math.random().toString(16).slice(2)}`));
  const timezone = config.timezone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const pageSize = config.pageSize ?? 200;
  const overlapMs = config.overlapMs ?? 120_000;
  const maxAttempts = config.maxAttempts ?? 8;
  const minIntervalMs = config.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const maxPages = config.maxPages ?? 500;
  const credentialsTimeoutMs = config.credentialsTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  const listeners = new Set<(status: SyncStatus) => void>();
  let phase: SyncPhase = "idle";
  let lastError: SyncError | null = null;
  let inflight: Promise<SyncRunResult> | null = null;
  let rerun: SyncReason | null = null;
  /** The run in progress (one at a time per engine); push helpers report conflicts into it. */
  let currentRun: SyncRunResult | null = null;
  /** True after a pull stopped at `maxPages` with rows left; cleared by a pull that reached the end.
   *  Persisted in the sync state, so a restart reports it truthfully until a pull reaches the end. */
  let moreToPull = state.read().moreToPull === true;

  /* ------------------------------------------------------------ status */

  function migrationState(): SyncStatus["migration"] {
    const marker = readGuestMarker(config.guestStore);
    if (!marker || marker.claimedBy !== ownerId) return "none";
    return marker.status === "completed" ? "completed" : "pending";
  }

  function getStatus(): SyncStatus {
    const box = outbox.status();
    return {
      phase,
      lastSyncedAt: state.read().lastSyncedAt,
      pending: box.pending,
      blocked: box.blocked,
      refused: box.refused,
      parked: box.parked,
      setAside: box.setAside,
      durable: box.durable,
      moreToPull,
      unreadable: box.unreadable,
      error: lastError ? { kind: lastError.kind, message: lastError.message } : null,
      migration: migrationState(),
    };
  }

  function emit(): void {
    const snapshot = getStatus();
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch {
        // A broken listener must not break sync.
      }
    }
  }

  function setPhase(next: SyncPhase, error: SyncError | null = null): void {
    phase = next;
    lastError = error;
    emit();
  }

  /* ------------------------------------------------------------ credentials */

  async function gate(): Promise<void> {
    let creds = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Bounded like a request: a provider that never answers must not hold the run (and `inflight`) forever.
      creds = await Promise.race([
        (async () => config.getCredentials())(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new SyncError("timeout", t("Checking your sign-in took too long."))), credentialsTimeoutMs);
        }),
      ]);
    } catch (error) {
      // A hang is not "signed out": it is retryable. Any other failure means there are no credentials.
      if (error instanceof SyncError && error.kind === "timeout") throw error;
      creds = null;
    } finally {
      clearTimeout(timer);
    }
    if (!isRemoteIdentity(creds)) throw new SyncError("signed-out", t("Sign in to sync."));
    if (creds.userId !== ownerId) throw new SyncError("owner-mismatch", t("The signed-in account changed."));
  }

  /* ------------------------------------------------------------ push */

  async function dayIdFor(date: string): Promise<string> {
    const known = state.read().dayIds[date];
    if (known) return known;
    const row = await client.ensureDay(date, timezone());
    rememberDay(row);
    return row.id;
  }

  function rememberDay(row: DayRow): void {
    state.update((s) => {
      s.dayIds[row.local_date] = row.id;
      s.dayDates[row.id] = row.local_date;
    });
  }

  function rememberCustom(row: CustomFoodRow): void {
    if (!row.id) return;
    const clientId = row.client_entry_id ?? row.id;
    state.update((s) => {
      s.customIds[clientId] = row.id as string;
      s.customClientIds[row.id as string] = clientId;
    });
  }

  async function resolveCustomId(clientId: string): Promise<string> {
    const cached = state.read().customIds[clientId];
    if (cached) return cached;
    let row = await client.getCustomFood(clientId);
    if (!row) {
      // Not on the server yet: push the queued custom food first (dependency order).
      const queued = outbox.list().find((op) => op.key === `custom_food:${clientId}` && op.status === "pending");
      if (queued) {
        await pushOp(queued);
        outbox.complete(queued.key, queued.rev);
        row = await client.getCustomFood(clientId);
      }
    }
    if (!row?.id) throw new SyncError("dependency", t("A custom food used by this entry is not on the server yet."));
    rememberCustom(row);
    return row.id;
  }

  function wireStamp(op: OutboxOp): string {
    return outbox.stampWire(op.key, op.rev, toIso(Math.max(now(), parseTime(op.payload.updatedAt) || 0)));
  }

  type PushOutcome = "done" | "superseded";

  /** The version each key was last written at by THIS engine (so an in-flight push whose op was replaced meanwhile
   *  can rebase the replacement onto what the server now holds). */
  const written = new Map<string, number>();
  /** Keys re-queued after a lost conditional write whose local change won the re-merge: sent again within the same run. */
  const requeued = new Set<string>();

  const permitted = (kind: "entry" | "custom_food", id: string): boolean => (config.canPush ? config.canPush(kind, id) : true);

  /** `queued`: the queue read ONCE for a whole batch (key → op); without it each call reads the queue itself. */
  function baseOf(kind: "entry" | "custom_food", payload: SyncEntry | SyncCustomFood, queued?: Map<string, OutboxOp>): number {
    if (typeof payload.baseVersion === "number") return payload.baseVersion;
    const key = kind === "entry" ? `entry:${(payload as SyncEntry).clientEntryId}` : `custom_food:${(payload as SyncCustomFood).clientId}`;
    const existing = queued ? queued.get(key) : outbox.list().find((op) => op.key === key && op.kind === kind);
    if (existing && existing.kind !== "day" && existing.kind === kind) {
      return typeof existing.payload.baseVersion === "number" ? existing.payload.baseVersion : existing.payload.editVersion - 1;
    }
    return payload.editVersion - 1;
  }

  /** Stored only when it differs from the default (`editVersion - 1`), so an ordinary payload is unchanged. */
  function withBase<T extends SyncEntry | SyncCustomFood>(kind: "entry" | "custom_food", payload: T, queued?: Map<string, OutboxOp>): T {
    const base = baseOf(kind, payload, queued);
    if (base === payload.editVersion - 1) {
      if (payload.baseVersion === undefined) return payload;
      const { baseVersion: _drop, ...rest } = payload;
      void _drop;
      return rest as T;
    }
    return { ...payload, baseVersion: base };
  }

  /** The op that replaced `done` while it was in flight was made on top of a version the server has now passed (our
   *  own write): rebase it, or its conditional write would see our own change as another device's. */
  function rebaseReplaced(done: OutboxOp): void {
    if (done.kind === "day") return;
    const version = written.get(done.key);
    if (version === undefined) return;
    const current = outbox.list().find((op) => op.key === done.key && op.kind === done.kind);
    if (!current || current.kind === "day" || current.rev <= done.rev) return;
    const base = typeof current.payload.baseVersion === "number" ? current.payload.baseVersion : current.payload.editVersion - 1;
    if (!(base < version && current.payload.editVersion > version)) return;
    if (current.kind === "entry") outbox.enqueue({ kind: "entry", payload: { ...current.payload, baseVersion: version }, migration: current.migration ?? null });
    else outbox.enqueue({ kind: "custom_food", payload: { ...current.payload, baseVersion: version }, migration: current.migration ?? null });
  }

  /** Who wins a conditional write that affected zero rows (another device moved the row past the version this change was
   *  made on). R6-SYNC: NO clock decides. `updated_at` is a client clock (the pushing device's), an arrival stamp is not an
   *  edit time, and neither can prove which edit came last, so neither is ever read here:
   *    1. a carried signed-out edit never beats another device's change (`serverWins`);
   *    2. the higher `edit_version` (more edits on top of the same base) wins;
   *    3. at the same version the SERVER's row wins and the local change is kept as a copy.
   *  Whoever loses is never silent: a losing local change is kept as a record (see `RemoteBatch.lost`), and when the local
   *  change wins, the row it replaces is handed to `onRebase` as `replaced` so the app keeps that value as a copy too. */
  function localWinsLost(kind: "entry" | "custom_food", id: string, local: SyncEntry | SyncCustomFood, remote: SyncEntry | SyncCustomFood): boolean {
    if (config.serverWins?.(kind, id) ?? false) return false;
    return local.editVersion > remote.editVersion;
  }

  function entryMaterial(local: SyncEntry, remote: SyncEntry): boolean {
    return (local.deletedAt != null) !== (remote.deletedAt != null) || local.grams !== remote.grams || local.meal !== remote.meal || !sameInstant(local.addedAt, remote.addedAt);
  }

  async function pushEntry(op: Extract<OutboxOp, { kind: "entry" }>): Promise<PushOutcome> {
    const entry = op.payload;
    const stamp = wireStamp(op);
    const dayId = await dayIdFor(entry.date);
    const foodRefId = entry.refType === "custom" && entry.customFoodClientId ? await resolveCustomId(entry.customFoodClientId) : null;
    if (entry.refType === "custom" && !foodRefId) throw new SyncError("client", t("A custom entry has no custom food id."));
    const row = entryToRow(entry, ownerId, dayId, foodRefId, stamp);

    const base = entry.baseVersion ?? entry.editVersion - 1;
    if (await client.insertEntry(row)) {
      written.set(op.key, entry.editVersion);
      return "done";
    }
    // ONE conditional write: only if the row is still at the version this change was made on.
    if (base > 0 && (await client.patchEntry(row, base))) {
      written.set(op.key, entry.editVersion);
      return "done";
    }

    // Neither wrote: the row exists and has moved. Decide which way.
    const remote = await client.getEntry(entry.clientEntryId);
    if (!remote) throw new SyncError("conflict", t("The entry is not readable yet."));
    if (remote.diary_day_id !== dayId) {
      throw new SyncError("client", t("This entry already exists on another day; the snapshot is immutable. Create a new entry instead."));
    }
    const remoteEntry = entryFromRow(remote, entry.date, entry.customFoodClientId);
    // The server is BEHIND the version this change was made on (e.g. earlier intermediate versions never arrived):
    // nobody else wrote past it, so apply the change on top of exactly what the server holds, still conditionally.
    if (remoteEntry.editVersion <= base && remoteEntry.editVersion < entry.editVersion && (await client.patchEntry(row, remoteEntry.editVersion))) {
      written.set(op.key, entry.editVersion);
      return "done";
    }
    const same =
      remoteEntry.editVersion === entry.editVersion &&
      (remoteEntry.deletedAt != null) === (entry.deletedAt != null) &&
      remoteEntry.grams === entry.grams &&
      remoteEntry.meal === entry.meal;
    if (same) return "done"; // a retried push whose first reply was lost
    // Re-decide the row that moved (see `localWinsLost`). A local change that still wins is re-sent as the NEXT version on
    // top of it (a version is never reused for different content); one that loses is handed back with the winner.
    if (localWinsLost("entry", entry.clientEntryId, entry, remoteEntry)) {
      const rebased: SyncEntry = { ...entry, editVersion: remoteEntry.editVersion + 1, baseVersion: remoteEntry.editVersion };
      outbox.enqueue({ kind: "entry", payload: rebased, migration: op.migration ?? null });
      config.onRebase?.("entry", rebased, remoteEntry);
      requeued.add(op.key);
      return "superseded";
    }
    const conflict: PushConflict = { kind: "entry", key: op.key, local: entry, remote: remoteEntry, material: entryMaterial(entry, remoteEntry) };
    currentRun?.conflicts.push(conflict);
    await deliver({ customFoods: [], days: [], entries: [remoteEntry], afterConflict: true, lost: [conflict] });
    return "superseded";
  }

  async function pushCustomFood(op: Extract<OutboxOp, { kind: "custom_food" }>): Promise<PushOutcome> {
    const food = op.payload;
    const row = customFoodToRow(food, ownerId, wireStamp(op));
    const base = food.baseVersion ?? food.editVersion - 1;
    const wrote = (await client.insertCustomFood(row)) ?? (base > 0 ? await client.patchCustomFood(row, base) : null);
    if (wrote) {
      rememberCustom(wrote);
      written.set(op.key, food.editVersion);
      return "done";
    }
    const remote = await client.getCustomFood(food.clientId);
    if (!remote) throw new SyncError("conflict", t("The custom food is not readable yet."));
    rememberCustom(remote);
    const remoteFood = customFoodFromRow(remote);
    if (remoteFood.editVersion <= base && remoteFood.editVersion < food.editVersion) {
      const retried = await client.patchCustomFood(row, remoteFood.editVersion);
      if (retried) {
        rememberCustom(retried);
        written.set(op.key, food.editVersion);
        return "done";
      }
    }
    // Equal version is "a retried push whose first reply was lost" only when EVERY synced column matches. Two devices that
    // each made version N from N-1 with different content is a conflict, never "done" (S-02-R5).
    if (remoteFood.editVersion === food.editVersion && sameCustomContent(food, remoteFood)) return "done";
    if (localWinsLost("custom_food", food.clientId, food, remoteFood)) {
      const rebased: SyncCustomFood = { ...food, editVersion: remoteFood.editVersion + 1, baseVersion: remoteFood.editVersion };
      outbox.enqueue({ kind: "custom_food", payload: rebased, migration: op.migration ?? null });
      config.onRebase?.("custom_food", rebased, remoteFood);
      requeued.add(op.key);
      return "superseded";
    }
    const conflict: PushConflict = { kind: "custom_food", key: op.key, local: food, remote: remoteFood, material: !sameCustomContent(food, remoteFood) };
    currentRun?.conflicts.push(conflict);
    await deliver({ customFoods: [remoteFood], days: [], entries: [], afterConflict: true, lost: [conflict] });
    return "superseded";
  }

  /** Days have no edit_version, so precedence is `updated_at` alone (the same rule
   *  `mergeDay` applies on pull): the later write wins. The edit's own time
   *  (`payload.updatedAt`) is compared with the remote row's stamp BEFORE patching;
   *  the arrival stamp sent on the wire is only the cursor-ordering device and must
   *  not let an older offline edit overwrite a newer completion from another device.
   *  GAP: the remote stamp is an arrival time, not the remote edit time, so a remote
   *  edit that was made earlier but synced later still looks "newer". A real fix
   *  needs an `edit_version` (or edited_at) column on diary_days. */
  async function pushDay(op: Extract<OutboxOp, { kind: "day" }>): Promise<PushOutcome> {
    const day = op.payload;
    const row = await client.ensureDay(day.date, day.timezone || timezone());
    rememberDay(row);
    if (sameInstant(row.completed_at ?? null, day.completedAt)) return "done";
    const remoteTime = parseTime(row.updated_at);
    const editTime = parseTime(day.updatedAt);
    const remoteIsNewer = Number.isFinite(remoteTime) && Number.isFinite(editTime) && remoteTime > editTime;
    if (!remoteIsNewer) {
      const patched = await client.patchDay(day.date, { completed_at: day.completedAt, updated_at: wireStamp(op) });
      if (patched) return "done";
    }
    // Someone wrote a later stamp (or we raced one): read what is there now and let it win.
    const latest = (await client.getDay(day.date)) ?? row;
    if (sameInstant(latest.completed_at ?? null, day.completedAt)) return "done";
    const remoteDay = dayFromRow(latest);
    currentRun?.conflicts.push({ kind: "day", key: op.key, local: day, remote: remoteDay, material: true });
    await deliver({ customFoods: [], days: [remoteDay], entries: [] });
    return "superseded";
  }

  async function pushOp(op: OutboxOp): Promise<PushOutcome> {
    // Privacy: a row that belongs to another account on this device is never sent (checked at enqueue too).
    if (op.kind === "entry" && !permitted("entry", op.payload.clientEntryId)) return "superseded";
    if (op.kind === "custom_food" && !permitted("custom_food", op.payload.clientId)) return "superseded";
    if (op.kind === "entry") return pushEntry(op);
    if (op.kind === "custom_food") return pushCustomFood(op);
    return pushDay(op);
  }

  /** Hand remote rows to the app. A throw keeps everything queued/uncursored. */
  async function deliver(batch: RemoteBatch): Promise<void> {
    try {
      await config.applyRemote(batch);
    } catch (error) {
      throw new SyncError("apply", error instanceof Error ? t("Couldn’t save synced entries here: {message}", { message: error.message }) : t("Couldn’t save synced entries here."));
    }
  }

  /** A 5xx on one op is ambiguous: a deterministic server-side failure for THAT row
   *  (bad data, a constraint, a trigger) or a real outage. Treating it as an outage
   *  starves every other op and every pull forever. So the run carries on past it and
   *  only calls it systemic after this many back-to-back 5xx with no success between. */
  const SYSTEMIC_SERVER_FAILURES = 3;

  interface Suspect {
    key: string;
    rev: number;
    error: SyncError;
  }

  /** Confirmed ops are removed from the queue in chunks of this many (one load + one persist + one ledger write per chunk,
   *  instead of per op). An op still leaves the queue only AFTER the server confirmed it: the ack is merely written a few
   *  ops later. A crash inside a chunk leaves up to this many confirmed ops queued; pushing them again is safe because every
   *  push is idempotent (insert-if-absent, then a compare-and-set, then "the server already holds this version" = done, with
   *  the wire `updated_at` stamped once and persisted so a retry is byte-identical). */
  const ACK_CHUNK = 50;

  /** Pushes `due` in order. After `SYSTEMIC_SERVER_FAILURES` back-to-back 5xx it stops pushing
   *  (the rest are returned as `untried`) but does NOT throw: the caller still pulls, which
   *  tells an outage from a bad row, and pushes the untried ops if the pull worked. */
  async function push(due: OutboxOp[], result: SyncRunResult): Promise<{ suspects: Suspect[]; untried: string[] }> {
    const suspects: Suspect[] = [];
    let consecutiveServer = 0;
    let confirmed: { op: OutboxOp; outcome: PushOutcome }[] = [];
    /** Remove the confirmed ops in one write. An op replaced since its push (`rev` moved) stays queued and, when its push
     *  succeeded, is rebased onto what the server now holds, exactly as an immediate ack would have done. */
    const flushAcks = (): void => {
      if (!confirmed.length) return;
      const batch = confirmed;
      confirmed = [];
      const removed = outbox.completeMany(batch.map(({ op }) => ({ key: op.key, rev: op.rev })));
      batch.forEach(({ op, outcome }, i) => {
        if (!removed[i] && outcome === "done") rebaseReplaced(op);
      });
    };
    try {
      for (let index = 0; index < due.length; index += 1) {
        const op = due[index];
        try {
          const outcome = await pushOp(op);
          confirmed.push({ op, outcome });
          if (confirmed.length >= ACK_CHUNK) flushAcks();
          consecutiveServer = 0;
          if (outcome === "done") result.pushed += 1;
          else result.superseded += 1;
        } catch (raw) {
          const error = toSyncError(raw);
          result.error = error;
          if (error.kind === "signed-out" || error.kind === "owner-mismatch" || error.kind === "auth") throw error;
          if (error.kind === "server") {
            outbox.recordFailure(op.key, op.rev, error, maxAttempts); // exponential, jittered, persisted backoff; never parked here
            result.failed += 1;
            consecutiveServer += 1;
            suspects.push({ key: op.key, rev: op.rev, error });
            if (consecutiveServer >= SYSTEMIC_SERVER_FAILURES) return { suspects, untried: due.slice(index + 1).map((item) => item.key) };
            continue;
          }
          if (error.stopsRun) {
            outbox.recordFailure(op.key, op.rev, error, maxAttempts);
            result.failed += 1;
            throw error;
          }
          if (!error.retryable) {
            outbox.block(op.key, op.rev, error);
            result.blocked += 1;
            continue;
          }
          const next = outbox.recordFailure(op.key, op.rev, error, maxAttempts);
          if (next === "blocked") result.blocked += 1;
          else result.failed += 1;
        }
      }
      return { suspects, untried: [] };
    } finally {
      // Whatever ended the pass (done, systemic failure, auth error, a stopping error): every confirmed op is acked now.
      flushAcks();
    }
  }

  function dueOps(force: boolean): OutboxOp[] {
    // FIFO, custom foods before the entries that may point at them.
    return outbox
      .due(force)
      .sort((a, b) => (a.kind === "custom_food" ? 0 : 1) - (b.kind === "custom_food" ? 0 : 1) || a.seq - b.seq);
  }

  /** Each pass backs off at least `SYSTEMIC_SERVER_FAILURES` ops, so a few passes drain any queue
   *  whose failures are isolated, and an outage costs at most this many × 3 requests. */
  const MAX_PUSH_PASSES = 4;

  /** After the pull also worked, a 5xx that keeps coming back for one op is that op's
   *  problem, not an outage: park it once its retries are exhausted, so it stops costing a
   *  request on every run. Parked = shown as blocked, retried by itself on a long capped
   *  backoff (it is sent once the server heals); `retryBlocked` reopens it immediately. */
  function parkIsolated(suspects: Suspect[], result: SyncRunResult): void {
    if (!suspects.length) return;
    const queue = outbox.list();
    for (const suspect of suspects) {
      const op = queue.find((item) => item.key === suspect.key && item.rev === suspect.rev);
      if (!op || op.status !== "pending" || op.attempts < maxAttempts) continue;
      outbox.park(suspect.key, suspect.rev, suspect.error);
      result.blocked += 1;
      result.failed = Math.max(0, result.failed - 1);
    }
  }

  /* ------------------------------------------------------------ pull */

  async function unknownDayDates(rows: EntryRow[]): Promise<void> {
    const missing = [...new Set(rows.map((row) => row.diary_day_id).filter((id) => !state.read().dayDates[id]))];
    if (!missing.length) return;
    for (const row of await client.getDaysByIds(missing)) rememberDay(row);
  }

  async function unknownCustomIds(rows: EntryRow[]): Promise<void> {
    const missing = [
      ...new Set(
        rows
          .filter((row) => row.food_ref_type === "custom" && row.food_ref_id && !state.read().customClientIds[row.food_ref_id])
          .map((row) => row.food_ref_id as string),
      ),
    ];
    if (!missing.length) return;
    for (const row of await client.getCustomFoodsByIds(missing)) rememberCustom(row);
  }

  /** Resolves true when the page cap was hit with pages still remaining. */
  async function pullTable(table: SyncTable, full: boolean, result: SyncRunResult, collect: RemoteBatch | null): Promise<boolean> {
    let cursor = full ? undefined : state.read().cursors[table];
    let request: PullRequest = { limit: pageSize, ...(cursor ? { from: overlapFrom(cursor, overlapMs) } : {}) };
    for (let page = 0; page < maxPages; page += 1) {
      const rows = (await client.pull(table as "diary_entries", request)) as Array<CustomFoodRow | DayRow | EntryRow>;
      if (!rows.length) return false;

      const batch: RemoteBatch = { customFoods: [], days: [], entries: [] };
      if (table === "custom_foods") {
        for (const row of rows as CustomFoodRow[]) {
          rememberCustom(row);
          batch.customFoods.push(customFoodFromRow(row));
        }
      } else if (table === "diary_days") {
        for (const row of rows as DayRow[]) {
          rememberDay(row);
          batch.days.push(dayFromRow(row));
        }
      } else {
        const entries = rows as EntryRow[];
        await unknownDayDates(entries);
        await unknownCustomIds(entries);
        for (const row of entries) {
          const date = state.read().dayDates[row.diary_day_id];
          const customClient = row.food_ref_id ? state.read().customClientIds[row.food_ref_id] ?? null : null;
          if (!date || (row.food_ref_type === "custom" && !customClient)) {
            // Never skip a row we cannot place: hold the cursor and retry.
            throw new SyncError("dependency", t("A synced entry points at a day or custom food that is not readable yet."));
          }
          batch.entries.push(entryFromRow(row, date, customClient));
        }
      }
      await deliver(batch);
      result.pulled.customFoods += batch.customFoods.length;
      result.pulled.days += batch.days.length;
      result.pulled.entries += batch.entries.length;
      if (collect) {
        collect.customFoods.push(...batch.customFoods);
        collect.days.push(...batch.days);
        collect.entries.push(...batch.entries);
      }

      const last = cursorOf(rows[rows.length - 1] as { updated_at: string; id?: string });
      if (!cursor || cursorAfter(last, cursor)) {
        cursor = last;
        state.update((s) => {
          s.cursors[table] = last;
        });
      }
      if (rows.length < pageSize) return false;
      request = { limit: pageSize, after: last };
    }
    // The cap was reached on a full page. Ask for one more row past it: only a row that really
    // exists means "more to pull" (a full last page with nothing behind it is simply done).
    const probe = (await client.pull(table as "diary_entries", { ...request, limit: 1 })) as unknown[];
    return probe.length > 0;
  }

  async function pull(full: boolean, result: SyncRunResult, collect: RemoteBatch | null): Promise<void> {
    // Customs → days → entries: an entry can always be placed when it arrives.
    const more = [
      await pullTable("custom_foods", full, result, collect),
      await pullTable("diary_days", full, result, collect),
      await pullTable("diary_entries", full, result, collect),
    ];
    moreToPull = more.some(Boolean);
    result.moreToPull = moreToPull;
    if ((state.read().moreToPull === true) !== moreToPull) state.update((s) => void (s.moreToPull = moreToPull));
    // A capped full pull has not covered everything: it is not the clock-skew repair yet.
    if (full && !moreToPull) state.update((s) => void (s.lastFullPullAt = now()));
  }

  /* ------------------------------------------------------------ guest migration */

  async function ensureMigrationRow(marker: GuestMarker): Promise<void> {
    await client.insertMigration(marker.clientMigrationId); // ignore-duplicates: safe on every run
  }

  async function finalizeMigration(): Promise<void> {
    const marker = readGuestMarker(config.guestStore);
    if (!marker || marker.claimedBy !== ownerId || marker.status !== "pending") return;
    if (outbox.countMigration(marker.clientMigrationId) > 0) return; // some local food is not on the server yet
    const counts = marker.importedCounts ?? {};
    const done = await client.completeMigration(marker.clientMigrationId, counts, toIso(now()));
    if (!done) throw new SyncError("conflict", t("The migration record is not readable yet."));
    writeGuestMarker(config.guestStore, { ...marker, status: "completed", completedAt: now() });
  }

  /* ------------------------------------------------------------ run */

  /** "Offline" only for a request that never got an answer. A 5xx, a rate limit, an
   *  expired token or a rejected row ARE answers from the service: they are errors. */
  function phaseFor(error: SyncError): SyncPhase {
    return error.kind === "network" || error.kind === "timeout" ? "offline" : "error";
  }

  /** The failure that is keeping queued work waiting, from the outbox's own record. */
  function pendingError(): SyncError | null {
    const waiting = outbox.list().filter((op) => op.status === "pending" && op.lastErrorKind);
    if (!waiting.length) return null;
    const worst = waiting.reduce((a, b) => (b.attempts > a.attempts ? b : a));
    return new SyncError(worst.lastErrorKind as SyncError["kind"], worst.lastError ?? t("Sync is waiting to retry."));
  }

  async function execute(reason: SyncReason, force: boolean, full: boolean, collect: boolean, pullFirst = false): Promise<SyncRunResult> {
    const result = emptyRun();
    if (collect) result.collected = { customFoods: [], days: [], entries: [] };
    const last = state.read().lastSyncedAt;
    const background = reason === "focus" || reason === "visibility" || reason === "interval";
    if (!force && background && !moreToPull && last != null && now() - last >= 0 && now() - last < minIntervalMs && outbox.status().pending === 0) {
      result.skipped = "throttled";
      return result;
    }
    try {
      await gate();
    } catch (error) {
      const err = toSyncError(error);
      result.error = err;
      if (err.kind === "timeout") {
        // The credentials provider did not answer: retryable, not "signed out". Queued work stays queued.
        result.halted = true;
        setPhase(phaseFor(err), err);
        return result;
      }
      result.skipped = "signed-out";
      setPhase(err.kind === "signed-out" ? "signed-out" : "error", err.kind === "signed-out" ? null : err);
      return result;
    }

    const outcome = await lock.run(`outbox:${ownerId}`, async () => {
      currentRun = result;
      setPhase("syncing");
      try {
        const marker = readGuestMarker(config.guestStore);
        if (marker && marker.claimedBy === ownerId && marker.status === "pending") await ensureMigrationRow(marker);
        // First sign-in reads the account BEFORE pushing, so "what the account already had"
        // is observable (the union report) and the local diary can adopt it first.
        if (pullFirst) await pull(full, result, result.collected);
        const pushForce = force || reason === "manual" || reason === "signin" || reason === "retry";
        const first = await push(dueOps(pushForce), result);
        const suspects = first.suspects;
        let untried = first.untried;
        // A change that lost its conditional write but won the re-merge was re-queued on top of the row that moved:
        // send it now (bounded: each pass needs another device to have written in between).
        for (let pass = 0; requeued.size && pass < 3; pass += 1) {
          const again = new Set(requeued);
          requeued.clear();
          const next = await push(dueOps(pushForce).filter((op) => again.has(op.key)), result);
          suspects.push(...next.suspects);
          untried = [...untried, ...next.untried];
        }
        await pull(pullFirst ? false : full, result, pullFirst ? null : result.collected);
        // The pull worked, so a run of 5xx was not an outage: push what was left untried.
        for (let pass = 1; untried.length && pass < MAX_PUSH_PASSES; pass += 1) {
          const wanted = new Set(untried);
          const next = await push(dueOps(pushForce).filter((op) => wanted.has(op.key)), result);
          suspects.push(...next.suspects);
          untried = next.untried;
        }
        parkIsolated(suspects, result);
        // A capped pull has not seen everything: keep the migration open until it has.
        if (!moreToPull) await finalizeMigration();
        const box = outbox.status();
        if (box.blocked > 0) {
          result.error = result.error ?? new SyncError("client", t("Some entries couldn’t be synced."));
          setPhase("error", result.error);
        } else if (box.pending > 0) {
          // Waiting out a backoff (or a dependency): honest about it, not "synced".
          // A run that skipped the failing op (it was not due yet) carries no error of its
          // own, so report the one that parked it instead of an error-phase with no error.
          const why = result.error ?? pendingError();
          if (why) {
            result.error = why;
            setPhase(phaseFor(why), why);
          } else {
            // Work arrived mid-run and nothing has failed: not an error, and not "synced"
            // either (lastSyncedAt stays put; `pending` tells the UI).
            setPhase("idle");
          }
        } else if (moreToPull) {
          // Everything queued is pushed, but the pull stopped at its page cap: not "synced".
          // lastSyncedAt stays put; `moreToPull` tells the UI, and the next run continues.
          result.error = null;
          setPhase("idle");
        } else {
          state.update((s) => void (s.lastSyncedAt = now()));
          result.error = null;
          setPhase("idle");
        }
      } catch (raw) {
        const error = toSyncError(raw);
        result.error = error;
        result.halted = true;
        if (error.kind === "signed-out") setPhase("signed-out");
        else setPhase(phaseFor(error), error);
      } finally {
        currentRun = null;
      }
    });
    if (!outcome.acquired) {
      result.skipped = "locked";
      emit();
    }
    return result;
  }

  function syncNow(reason: SyncReason = "manual", options: { force?: boolean } = {}): Promise<SyncRunResult> {
    if (inflight) {
      // One run at a time per engine. A trigger that arrives mid-run is
      // remembered so the work it announced is not lost.
      if (reason !== "interval" && reason !== "focus" && reason !== "visibility") rerun = reason;
      return inflight;
    }
    const start = (why: SyncReason): Promise<SyncRunResult> => {
      const running = execute(why, options.force ?? (why === "manual" || why === "signin" || why === "retry"), false, false).finally(() => {
        inflight = null;
        if (rerun) {
          const next = rerun;
          rerun = null;
          void syncNow(next, options);
        }
      });
      inflight = running;
      return running;
    };
    return start(reason);
  }

  async function fullPull(): Promise<SyncRunResult> {
    if (inflight) await inflight;
    const running = execute("manual", true, true, false).finally(() => {
      inflight = null;
    });
    inflight = running;
    return running;
  }

  async function firstSignIn(input: FirstSignInInput): Promise<FirstSignInResult> {
    const marker = ensureGuestMarker(config.guestStore, newId, now());
    const id = marker.clientMigrationId;
    if (marker.claimedBy && marker.claimedBy !== ownerId) {
      // This diary was already adopted by another account: never leak it into this one.
      return { status: "skipped", reason: "claimed-by-other-account", union: null, run: null, clientMigrationId: id };
    }
    if (marker.claimedBy === ownerId && marker.status === "completed") {
      return { status: "already-migrated", union: null, run: null, clientMigrationId: id };
    }

    const counts = {
      entries: input.localEntries.length,
      custom_foods: input.localCustomFoods.length,
      days: (input.localDays ?? []).length,
    };
    // Claim BEFORE enqueueing so a crash between the two cannot hand the diary to a second account.
    if (!writeGuestMarker(config.guestStore, { ...marker, claimedBy: ownerId, status: "pending", importedCounts: counts })) {
      return { status: "pending", union: null, run: null, clientMigrationId: id };
    }
    // One outbox write for the whole guest diary (was one load + one persist per row), announced once.
    outbox.enqueueMany(batchInputs({ customFoods: input.localCustomFoods, days: input.localDays ?? [], entries: input.localEntries }, id));
    emit();

    // The migration run is a FULL pull so nothing the account already holds is missed.
    if (inflight) await inflight;
    const running = execute("signin", true, true, true, true).finally(() => {
      inflight = null;
    });
    inflight = running;
    const run = await running;

    const completed = readGuestMarker(config.guestStore)?.status === "completed";
    const union = run.collected && !run.error && !run.skipped ? unionDiaries(input.localEntries, run.collected.entries) : null;
    return { status: completed ? "synced" : "pending", union, run, clientMigrationId: id };
  }

  async function recordAdoption(clientMigrationId: string, counts: Record<string, number>): Promise<boolean> {
    try {
      await client.insertMigration(clientMigrationId); // ignore-duplicates: safe to repeat
      const done = await client.completeMigration(clientMigrationId, counts, toIso(now()));
      return !!done;
    } catch {
      return false;
    }
  }

  /* ------------------------------------------------------------ public */

  function afterEnqueue(result: { durable: boolean }): { durable: boolean } {
    emit();
    return { durable: result.durable };
  }

  /** Outbox inputs for a batch, in order: custom foods, days, entries; `canPush` filters applied; the queue is read once
   *  (not once per row) for the base versions. */
  function batchInputs(rows: EnqueueBatch, migration?: string): OutboxInput[] {
    const foods = (rows.customFoods ?? []).filter((food) => permitted("custom_food", food.clientId));
    const entries = (rows.entries ?? []).filter((entry) => permitted("entry", entry.clientEntryId));
    const days = rows.days ?? [];
    if (!foods.length && !days.length && !entries.length) return [];
    const queued = new Map<string, OutboxOp>();
    if (foods.length || entries.length) for (const op of outbox.list()) queued.set(op.key, op);
    const inputs: OutboxInput[] = [];
    const tag = migration === undefined ? {} : { migration };
    for (const food of foods) {
      const payload = withBase("custom_food", food, queued);
      inputs.push({ kind: "custom_food", payload, ...tag });
      queued.set(`custom_food:${food.clientId}`, { kind: "custom_food", payload } as OutboxOp); // a repeated key later in the batch sees this one
    }
    for (const day of days) inputs.push({ kind: "day", payload: day, ...tag });
    for (const entry of entries) {
      const payload = withBase("entry", entry, queued);
      inputs.push({ kind: "entry", payload, ...tag });
      queued.set(`entry:${entry.clientEntryId}`, { kind: "entry", payload } as OutboxOp);
    }
    return inputs;
  }

  return {
    enqueueEntry: (entry) => (permitted("entry", entry.clientEntryId) ? afterEnqueue(outbox.enqueue({ kind: "entry", payload: withBase("entry", entry) })) : { durable: true }),
    enqueueCustomFood: (food) =>
      permitted("custom_food", food.clientId) ? afterEnqueue(outbox.enqueue({ kind: "custom_food", payload: withBase("custom_food", food) })) : { durable: true },
    enqueueDay: (day) => afterEnqueue(outbox.enqueue({ kind: "day", payload: day })),
    enqueueBatch(rows) {
      const inputs = batchInputs(rows);
      if (!inputs.length) return { durable: true, count: 0 };
      const result = outbox.enqueueMany(inputs);
      emit();
      return { durable: result.durable, count: inputs.length };
    },
    syncNow,
    fullPull,
    firstSignIn,
    recordAdoption,
    retryBlocked() {
      const count = outbox.retryBlocked();
      emit();
      return count;
    },
    setAsideRefused() {
      const count = outbox.setAsideRefused();
      if (count > 0) {
        // The run that found them refused had pushed and pulled everything else: with them out of the queue the account is
        // as up to date as it can be, so the status turns "synced" now instead of showing the old error until the next poll.
        const box = outbox.status();
        if (phase === "error" && box.blocked === 0 && box.pending === 0 && !moreToPull) {
          state.update((s) => void (s.lastSyncedAt = now()));
          setPhase("idle");
          return count;
        }
      }
      emit();
      return count;
    },
    getStatus,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/* ------------------------------------------------------------------ triggers */

export interface AutoSyncOptions {
  /** 8 000 by default (`DEFAULT_POLL_INTERVAL_MS`). */
  intervalMs?: number;
  /** Return true to skip this interval tick (a live connection is delivering changes, so the poll can relax). */
  skipTick?: () => boolean;
  win?: Pick<Window, "addEventListener" | "removeEventListener">;
  doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  setIntervalFn?: (fn: () => void, ms: number) => unknown;
  clearIntervalFn?: (handle: unknown) => void;
}

/** Wire the triggers: focus, visibility change, online, and a poll every 8 s while visible (the live connection's
 *  safety net). Returns `stop()`. Sign-in is the caller's own `engine.syncNow("signin")`; there is no manual trigger. */
export function startAutoSync(engine: Pick<SyncEngine, "syncNow">, options: AutoSyncOptions = {}): () => void {
  const win = options.win ?? (typeof window !== "undefined" ? window : undefined);
  const doc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const setTimer = options.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms));
  const clearTimer = options.clearIntervalFn ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>));
  const visible = () => !doc || doc.visibilityState !== "hidden";
  const run = (reason: SyncReason) => void engine.syncNow(reason).catch(() => undefined);
  const onFocus = () => run("focus");
  const onVisibility = () => {
    if (visible()) run("visibility");
  };
  const onOnline = () => run("online");
  win?.addEventListener("focus", onFocus);
  win?.addEventListener("online", onOnline);
  doc?.addEventListener("visibilitychange", onVisibility);
  const timer = setTimer(() => {
    if (visible() && !options.skipTick?.()) run("interval");
  }, options.intervalMs ?? DEFAULT_POLL_INTERVAL_MS);
  return () => {
    win?.removeEventListener("focus", onFocus);
    win?.removeEventListener("online", onOnline);
    doc?.removeEventListener("visibilitychange", onVisibility);
    clearTimer(timer);
  };
}
