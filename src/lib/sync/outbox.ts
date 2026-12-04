/** Sync core · durable, owner-scoped outbox + persisted sync state.
 *
 *  Guarantees (each one is asserted in tests/sync-outbox.test.ts):
 *   - OWNER SCOPED: the storage key contains the owner id; one account's
 *     queue is never read, pushed or cleared by another account.
 *   - DURABLE-FIRST: every mutation is read-modify-write against storage,
 *     so a second tab's enqueue is not clobbered by this tab's later write.
 *   - NEVER DROPS FOOD: when localStorage rejects a write (quota, blocked),
 *     the queue is kept in a memory shadow, tried on the optional fallback
 *     store, and re-persisted on the next mutation. `durable` reports the
 *     truth. A corrupt payload is quarantined, not deleted: the copy's key is
 *     a hash of its content, so the same raw text is stored once across
 *     reloads and restarts, and two different payloads never share a key.
 *   - NO RESURRECTION: every persisted body carries a generation counter
 *     (max seen + 1). A copy in the primary or fallback store whose
 *     generation is lower than the newest copy is superseded and ignored, so
 *     a stale fallback that could not be cleared can never bring back ops
 *     that were already confirmed and removed.
 *   - UNREADABLE NEWEST COPY: when the newest generation is damaged (so its
 *     counter cannot be read), the queue falls back to the last readable
 *     generation (the other store, or the `:prev` backup written before every
 *     persist). Ops already confirmed by the server are recorded in a tiny
 *     separate ledger (`:done`), so that older generation can never bring them
 *     back: a confirmed op is never re-sent.
 *   - IDEMPOTENT RETRY: an op is only removed after the server confirmed it.
 *     A partial push leaves the unconfirmed ops queued. Re-enqueueing the
 *     same key coalesces to the newest state and bumps `rev` so an in-flight
 *     older push can never delete the newer op.
 *   - FAILURES ARE PARKED, NOT DELETED: a permanently rejected op becomes
 *     `blocked` (kept, visible, retryable by `retryBlocked`). */

import type { SyncCustomFood, SyncDay, SyncEntry, PullCursor, SyncTable } from "./types";
import { parseTime, SyncError } from "./types";
import { compareVersions } from "./merge";

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** In-memory store (tests, or when localStorage is unavailable). */
export function createMemoryStore(): KeyValueStore & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    dump: () => Object.fromEntries(map),
  };
}

/** `window.localStorage` as a KeyValueStore, or null when blocked. */
export function browserStore(): KeyValueStore | null {
  try {
    const store = (globalThis as { localStorage?: Storage }).localStorage;
    return store ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ ops */

export type OutboxKind = "entry" | "custom_food" | "day";

interface OpBase {
  /** Stable queue identity: `${kind}:${naturalKey}`. */
  key: string;
  ownerId: string;
  /** Monotonic enqueue order (FIFO). */
  seq: number;
  /** Bumped whenever the payload is replaced (coalescing). */
  rev: number;
  enqueuedAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: "pending" | "blocked";
  lastError: string | null;
  lastErrorKind: string | null;
  /** The `updated_at` actually sent, stamped once at first attempt so every
   *  retry is byte-identical and the cursor orders by ARRIVAL, not edit time. */
  wireUpdatedAt: string | null;
  /** Tagged ops belong to the guest migration with this client id. */
  migration: string | null;
  /** Unique for the life of one queued op (kept across coalescing). Lets the
   *  confirmed-ops ledger tell this op from a later one under the same key. */
  uid?: string;
}
export type OutboxOp =
  | (OpBase & { kind: "entry"; payload: SyncEntry })
  | (OpBase & { kind: "custom_food"; payload: SyncCustomFood })
  | (OpBase & { kind: "day"; payload: SyncDay });

export type OutboxInput =
  | { kind: "entry"; payload: SyncEntry; migration?: string | null }
  | { kind: "custom_food"; payload: SyncCustomFood; migration?: string | null }
  | { kind: "day"; payload: SyncDay; migration?: string | null };

export function opKey(input: OutboxInput): string {
  switch (input.kind) {
    case "entry":
      return `entry:${input.payload.clientEntryId}`;
    case "custom_food":
      return `custom_food:${input.payload.clientId}`;
    default:
      return `day:${input.payload.date}`;
  }
}

/** Exponential backoff with jitter. `random` in [0,1). Capped. */
export function backoffDelay(attempts: number, random: () => number = Math.random, baseMs = 2_000, capMs = 5 * 60_000): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempts - 1));
  return Math.round(exp * (0.5 + random() * 0.5));
}

export interface OutboxStatus {
  pending: number;
  blocked: number;
  /** False when the last write could not reach storage (memory shadow only). */
  durable: boolean;
}

export interface EnqueueResult {
  op: OutboxOp;
  /** The op is on storage (primary or fallback). False = memory shadow only. */
  durable: boolean;
}

export interface OutboxOptions {
  ownerId: string;
  store: KeyValueStore;
  /** Tried when the primary store rejects a write (e.g. sessionStorage). */
  fallback?: KeyValueStore | null;
  now?: () => number;
  random?: () => number;
}

export interface Outbox {
  enqueue(input: OutboxInput): EnqueueResult;
  list(): OutboxOp[];
  /** Ops ready to try: pending and past their backoff (or all pending when `force`). */
  due(force?: boolean): OutboxOp[];
  /** Remove after a confirmed push. No-op when the op was replaced meanwhile (`rev`). */
  complete(key: string, rev: number): boolean;
  /** Record a retryable failure: attempts++ and schedule the next try. */
  recordFailure(key: string, rev: number, error: SyncError, maxAttempts?: number): "retry" | "blocked";
  /** Park an op after a permanent rejection. Never deletes it. */
  block(key: string, rev: number, error: SyncError): void;
  /** Stamp the wire `updated_at` once; returns the stamped value. */
  stampWire(key: string, rev: number, value: string): string;
  /** Re-open blocked ops (e.g. after a server fix) with attempts reset. */
  retryBlocked(): number;
  status(): OutboxStatus;
  countMigration(migration: string): number;
}

const OUTBOX_VERSION = 1;

export function outboxStorageKey(ownerId: string): string {
  return `mike:sync:outbox:v${OUTBOX_VERSION}:${ownerId}`;
}

/** `corrupt` = the whole payload is unusable; `malformed` = how many individual
 *  records were skipped from an otherwise valid queue. Either one means the raw
 *  text holds something the next write would destroy, so the caller quarantines it. */
function parseOps(raw: string | null, ownerId: string): { ops: OutboxOp[]; corrupt: boolean; malformed: number; gen: number } {
  if (!raw) return { ops: [], corrupt: false, malformed: 0, gen: 0 };
  try {
    const parsed = JSON.parse(raw) as { version?: number; ownerId?: string; ops?: unknown; gen?: unknown } | null;
    if (!parsed || parsed.version !== OUTBOX_VERSION || !Array.isArray(parsed.ops)) return { ops: [], corrupt: true, malformed: 0, gen: 0 };
    // A payload for another owner is never ours to read.
    if (parsed.ownerId !== ownerId) return { ops: [], corrupt: false, malformed: 0, gen: 0 };
    const ops = (parsed.ops as OutboxOp[]).filter(
      (op) => op && typeof op.key === "string" && op.ownerId === ownerId && typeof op.kind === "string" && op.payload,
    );
    const gen = typeof parsed.gen === "number" && Number.isFinite(parsed.gen) && parsed.gen > 0 ? Math.floor(parsed.gen) : 0;
    return { ops, corrupt: false, malformed: parsed.ops.length - ops.length, gen };
  } catch {
    return { ops: [], corrupt: true, malformed: 0, gen: 0 };
  }
}

/** Stable 53-bit content hash (cyrb53) → base36. Only used to name quarantine copies. */
function contentHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + text.length.toString(36);
}

/** Identity of one queued op's lifetime (legacy ops, written before `uid`, fall back to seq+time). */
function opIdentity(op: OutboxOp): string {
  return op.uid ?? `L${op.seq}:${op.enqueuedAt}`;
}

/** `[key, identity, highest confirmed rev]` — the confirmed-ops ledger. */
type LedgerEntry = [string, string, number];
const LEDGER_LIMIT = 500;

function parseLedger(raw: string | null): LedgerEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is LedgerEntry => Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "string" && typeof item[2] === "number",
    );
  } catch {
    return [];
  }
}

/** Newest payload wins when the same key exists in two stores/tabs. */
function newerPayload(a: OutboxOp, b: OutboxOp): OutboxOp {
  if (a.kind === "day" && b.kind === "day") {
    return parseTime(a.payload.updatedAt) >= parseTime(b.payload.updatedAt) ? a : b;
  }
  if (a.kind !== "day" && b.kind !== "day") {
    return compareVersions(a.payload, b.payload as typeof a.payload) >= 0 ? a : b;
  }
  return a;
}

export function createOutbox(options: OutboxOptions): Outbox {
  const { ownerId, store } = options;
  const fallback = options.fallback ?? null;
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const key = outboxStorageKey(ownerId);
  /** Ops that could not be written anywhere; merged back on every load. */
  let shadow: OutboxOp[] = [];
  let durable = true;
  /** Raw payloads already copied to a quarantine key (never write the same copy twice). */
  const quarantined = new Set<string>();
  /** Stores whose current raw text holds unreadable data we could NOT quarantine.
   *  They are never overwritten or removed, so the damaged payload stays on disk. */
  const protectedStores = new Set<KeyValueStore>();

  /** Copy `raw` to a content-addressed key. The same text maps to the same key
   *  (found again after a reload = nothing new written); different text can never
   *  overwrite an earlier copy, even on a hash collision or under a frozen clock. */
  function quarantine(source: KeyValueStore, raw: string): boolean {
    if (quarantined.has(raw)) return true;
    const base = `${key}:corrupt:${contentHash(raw)}`;
    for (const target of [source, store, fallback]) {
      if (!target) continue;
      try {
        for (let n = 0; n < 8; n += 1) {
          const qKey = n === 0 ? base : `${base}-${n}`;
          const existing = target.getItem(qKey);
          if (existing === raw) {
            quarantined.add(raw);
            return true;
          }
          if (existing == null) {
            target.setItem(qKey, raw);
            quarantined.add(raw);
            return true;
          }
        }
      } catch {
        // try the next store
      }
    }
    return false;
  }

  /** Highest generation seen by the last `load()`; the next persist is one above it. */
  let loadedGen = 0;
  const prevKey = `${key}:prev`;
  const doneKey = `${key}:done`;
  /** Confirmed ops (oldest first), merged from both stores on every load. */
  let ledger: LedgerEntry[] = [];

  function readLedger(): LedgerEntry[] {
    const merged = new Map<string, LedgerEntry>();
    for (const source of [store, fallback]) {
      if (!source) continue;
      let raw: string | null = null;
      try {
        raw = source.getItem(doneKey);
      } catch {
        continue;
      }
      for (const entry of parseLedger(raw)) {
        const id = `${entry[0]}\u0000${entry[1]}`;
        const known = merged.get(id);
        if (!known || known[2] < entry[2]) merged.set(id, entry);
      }
    }
    for (const entry of ledger) {
      const id = `${entry[0]}\u0000${entry[1]}`;
      const known = merged.get(id);
      if (!known || known[2] < entry[2]) merged.set(id, entry);
    }
    return [...merged.values()].slice(-LEDGER_LIMIT);
  }

  function writeLedger(): void {
    const body = JSON.stringify(ledger);
    for (const target of [store, fallback]) {
      if (!target) continue;
      try {
        target.setItem(doneKey, body);
      } catch {
        // best effort: the in-memory copy still protects this session
      }
    }
  }

  function recordConfirmed(op: OutboxOp): void {
    const identity = opIdentity(op);
    ledger = ledger.filter((entry) => !(entry[0] === op.key && entry[1] === identity));
    ledger.push([op.key, identity, op.rev]);
    if (ledger.length > LEDGER_LIMIT) ledger = ledger.slice(-LEDGER_LIMIT);
    writeLedger();
  }

  function isConfirmed(op: OutboxOp): boolean {
    const identity = opIdentity(op);
    return ledger.some((entry) => entry[0] === op.key && entry[1] === identity && op.rev <= entry[2]);
  }

  /** The last readable generation kept beside a store's current copy (never quarantined). */
  function readPrev(source: KeyValueStore | null): { ops: OutboxOp[]; gen: number } {
    if (!source) return { ops: [], gen: 0 };
    try {
      const { ops, corrupt, gen } = parseOps(source.getItem(prevKey), ownerId);
      return corrupt ? { ops: [], gen: 0 } : { ops, gen };
    } catch {
      return { ops: [], gen: 0 };
    }
  }

  function read(source: KeyValueStore | null): { ops: OutboxOp[]; gen: number } {
    if (!source) return { ops: [], gen: 0 };
    let raw: string | null = null;
    try {
      raw = source.getItem(key);
    } catch {
      return { ops: [], gen: 0 };
    }
    const { ops, corrupt, malformed, gen } = parseOps(raw, ownerId);
    if (raw && (corrupt || malformed > 0)) {
      // Quarantine instead of overwriting: a damaged queue (or a damaged record
      // next to valid ones) may still be recoverable by hand. If no store accepts
      // the copy, protect the original from the next persist so it is never lost.
      if (quarantine(source, raw)) protectedStores.delete(source);
      else protectedStores.add(source);
    } else {
      protectedStores.delete(source);
    }
    return { ops, gen };
  }

  function load(): OutboxOp[] {
    // An unreadable copy reports generation 0, so the newest READABLE generation wins:
    // the other store, or the `:prev` backup. Ops confirmed since are filtered by the ledger.
    const copies = [read(store), read(fallback), readPrev(store), readPrev(fallback)];
    ledger = readLedger();
    loadedGen = Math.max(0, ...copies.map((copy) => copy.gen));
    const byKey = new Map<string, OutboxOp>();
    // A copy older than the newest one was superseded by a later persist that had
    // already merged it in: whatever it still lists was confirmed and removed since.
    // The memory shadow is unwritten data and always counts.
    const live = copies.filter((copy) => copy.gen === loadedGen).flatMap((copy) => copy.ops);
    for (const op of [...live, ...shadow].filter((candidate) => !isConfirmed(candidate))) {
      const existing = byKey.get(op.key);
      if (!existing) byKey.set(op.key, op);
      else {
        const winner = newerPayload(existing, op);
        const base = winner === existing ? existing : op;
        byKey.set(op.key, { ...base, rev: Math.max(existing.rev, op.rev), seq: Math.min(existing.seq, op.seq) });
      }
    }
    return [...byKey.values()].sort((a, b) => a.seq - b.seq);
  }

  /** Best effort: keep the other store identical, or empty, so a stale copy is not left around.
   *  Correctness never depends on this succeeding (see the generation counter). */
  function tidy(target: KeyValueStore | null, body: string): void {
    if (!target || protectedStores.has(target)) return;
    try {
      if (target.getItem(key) == null) return;
    } catch {
      return;
    }
    try {
      target.setItem(key, body);
      return;
    } catch {
      // cannot mirror; try to clear it
    }
    try {
      target.removeItem(key);
    } catch {
      // The generation counter makes the stale copy harmless.
    }
  }

  /** Keep the copy about to be replaced as the last readable generation, but only when it
   *  IS readable: a damaged copy must never overwrite a good backup. */
  function backupCurrent(target: KeyValueStore): void {
    try {
      const raw = target.getItem(key);
      if (!raw) return;
      const parsed = parseOps(raw, ownerId);
      if (parsed.corrupt || parsed.gen === 0) return;
      target.setItem(prevKey, raw);
    } catch {
      // best effort
    }
  }

  function persist(ops: OutboxOp[]): boolean {
    const gen = loadedGen + 1;
    const body = JSON.stringify({ version: OUTBOX_VERSION, ownerId, gen, ops });
    for (const target of [store, fallback]) {
      if (!target || protectedStores.has(target)) continue;
      try {
        backupCurrent(target);
        target.setItem(key, body);
        loadedGen = gen;
        // The other copy now holds an older generation: mirror or clear it.
        tidy(target === store ? fallback : store, body);
        shadow = [];
        durable = true;
        return true;
      } catch {
        // try the next store
      }
    }
    shadow = ops;
    durable = false;
    return false;
  }

  function mutate<T>(fn: (ops: OutboxOp[]) => T): T {
    const ops = load();
    const result = fn(ops);
    persist(ops);
    return result;
  }

  function nextSeq(ops: OutboxOp[]): number {
    return ops.reduce((max, op) => Math.max(max, op.seq), 0) + 1;
  }

  return {
    enqueue(input) {
      const op = mutate((ops) => {
        const k = opKey(input);
        const existing = ops.find((op) => op.key === k);
        const base: OpBase = {
          key: k,
          ownerId,
          seq: existing?.seq ?? nextSeq(ops),
          rev: (existing?.rev ?? 0) + 1,
          enqueuedAt: existing?.enqueuedAt ?? now(),
          // A fresh edit gets a fresh chance: reset backoff and un-block.
          attempts: 0,
          nextAttemptAt: 0,
          status: "pending",
          lastError: null,
          lastErrorKind: null,
          wireUpdatedAt: null,
          migration: input.migration ?? existing?.migration ?? null,
          ...(existing ? (existing.uid ? { uid: existing.uid } : {}) : { uid: String(loadedGen + 1) }),
        };
        let op: OutboxOp;
        if (existing && existing.kind === input.kind && existing.kind !== "day" && input.kind !== "day") {
          // Never let an older edit replace a newer queued one (out-of-order callers).
          const keepExisting = compareVersions(existing.payload, input.payload as typeof existing.payload) > 0;
          op = keepExisting ? { ...existing, rev: base.rev } : ({ ...base, kind: input.kind, payload: input.payload } as OutboxOp);
        } else {
          op = { ...base, kind: input.kind, payload: input.payload } as OutboxOp;
        }
        if (existing) ops[ops.indexOf(existing)] = op;
        else ops.push(op);
        return op;
      });
      return { op, durable };
    },
    list: () => load(),
    due(force = false) {
      const t = now();
      return load().filter((op) => op.status === "pending" && (force || op.nextAttemptAt <= t));
    },
    complete(opKeyValue, rev) {
      return mutate((ops) => {
        const index = ops.findIndex((op) => op.key === opKeyValue);
        if (index < 0 || ops[index].rev !== rev) return false;
        recordConfirmed(ops[index]);
        ops.splice(index, 1);
        return true;
      });
    },
    recordFailure(opKeyValue, rev, error, maxAttempts = 8) {
      return mutate((ops) => {
        const op = ops.find((item) => item.key === opKeyValue);
        if (!op || op.rev !== rev) return "retry" as const;
        op.attempts += 1;
        op.lastError = error.message;
        op.lastErrorKind = error.kind;
        // Connectivity errors never park an op: food stays queued for as long as it takes.
        const parks = !error.stopsRun && op.attempts >= maxAttempts;
        if (parks) {
          op.status = "blocked";
          return "blocked" as const;
        }
        op.nextAttemptAt = now() + backoffDelay(op.attempts, random);
        return "retry" as const;
      });
    },
    block(opKeyValue, rev, error) {
      mutate((ops) => {
        const op = ops.find((item) => item.key === opKeyValue);
        if (!op || op.rev !== rev) return;
        op.status = "blocked";
        op.lastError = error.message;
        op.lastErrorKind = error.kind;
      });
    },
    stampWire(opKeyValue, rev, value) {
      return mutate((ops) => {
        const op = ops.find((item) => item.key === opKeyValue);
        if (!op || op.rev !== rev) return value;
        if (!op.wireUpdatedAt) op.wireUpdatedAt = value;
        return op.wireUpdatedAt;
      });
    },
    retryBlocked() {
      return mutate((ops) => {
        let count = 0;
        for (const op of ops) {
          if (op.status !== "blocked") continue;
          op.status = "pending";
          op.attempts = 0;
          op.nextAttemptAt = 0;
          count += 1;
        }
        return count;
      });
    },
    status() {
      const ops = load();
      return {
        pending: ops.filter((op) => op.status === "pending").length,
        blocked: ops.filter((op) => op.status === "blocked").length,
        durable,
      };
    },
    countMigration(migration) {
      return load().filter((op) => op.migration === migration).length;
    },
  };
}

/* ------------------------------------------------------------------ sync state */

export interface SyncState {
  version: 1;
  cursors: Partial<Record<SyncTable, PullCursor>>;
  /** local_date → diary_days.id */
  dayIds: Record<string, string>;
  /** diary_days.id → local_date */
  dayDates: Record<string, string>;
  /** custom food client id → custom_foods.id */
  customIds: Record<string, string>;
  /** custom_foods.id → client id */
  customClientIds: Record<string, string>;
  lastSyncedAt: number | null;
  lastFullPullAt: number | null;
}

export function emptySyncState(): SyncState {
  return { version: 1, cursors: {}, dayIds: {}, dayDates: {}, customIds: {}, customClientIds: {}, lastSyncedAt: null, lastFullPullAt: null };
}

export interface SyncStateStore {
  read(): SyncState;
  /** Returns false when storage rejected the write (state stays in memory; a
   *  later pull just re-fetches the overlap, which is idempotent). */
  update(fn: (state: SyncState) => void): boolean;
  reset(): void;
}

export function createSyncStateStore(ownerId: string, store: KeyValueStore): SyncStateStore {
  const key = `mike:sync:state:v1:${ownerId}`;
  let memory: SyncState | null = null;
  function read(): SyncState {
    try {
      const raw = store.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as SyncState;
        if (parsed && parsed.version === 1 && typeof parsed.cursors === "object") {
          memory = { ...emptySyncState(), ...parsed };
          return memory;
        }
      }
    } catch {
      // fall through to memory/empty
    }
    return memory ?? emptySyncState();
  }
  return {
    read,
    update(fn) {
      const next = read();
      fn(next);
      memory = next;
      try {
        store.setItem(key, JSON.stringify(next));
        return true;
      } catch {
        return false;
      }
    },
    reset() {
      memory = null;
      try {
        store.removeItem(key);
      } catch {
        // nothing to clear
      }
    },
  };
}

/* ------------------------------------------------------------------ guest marker */

/** Device-level marker for the local (guest) diary. One id per device diary:
 *  `guest_migrations(user_id, client_migration_id)` is unique, so the same
 *  guest diary can never be imported twice, and a diary already claimed by
 *  one account is never unioned into a different account. */
export interface GuestMarker {
  version: 1;
  clientMigrationId: string;
  createdAt: number;
  /** Auth user id that claimed this diary, null while unclaimed. */
  claimedBy: string | null;
  status: "unclaimed" | "pending" | "completed";
  completedAt: number | null;
  importedCounts: Record<string, number> | null;
}

export const GUEST_MARKER_KEY = "mike:sync:guest-marker:v1";

export function readGuestMarker(store: KeyValueStore): GuestMarker | null {
  try {
    const raw = store.getItem(GUEST_MARKER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GuestMarker;
    if (parsed?.version === 1 && typeof parsed.clientMigrationId === "string" && parsed.clientMigrationId) return parsed;
  } catch {
    // unreadable marker: treated as missing; ensureGuestMarker will mint a new one
  }
  return null;
}

export function writeGuestMarker(store: KeyValueStore, marker: GuestMarker): boolean {
  try {
    store.setItem(GUEST_MARKER_KEY, JSON.stringify(marker));
    return true;
  } catch {
    return false;
  }
}

export function ensureGuestMarker(store: KeyValueStore, newId: () => string, now: number): GuestMarker {
  const existing = readGuestMarker(store);
  if (existing) return existing;
  const marker: GuestMarker = {
    version: 1,
    clientMigrationId: newId(),
    createdAt: now,
    claimedBy: null,
    status: "unclaimed",
    completedAt: null,
    importedCounts: null,
  };
  writeGuestMarker(store, marker);
  return marker;
}
