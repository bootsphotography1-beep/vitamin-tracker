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
 *   - UNREADABLE NEWEST COPY: every persist also writes the SAME body to a mirror
 *     key (`:prev`, written right after the main key), so a damaged main key
 *     loses nothing: the mirror holds the newest generation, including an op
 *     queued a moment ago and including the removal of a confirmed op. If the
 *     mirror cannot be written it is removed, never left stale. Ops already
 *     confirmed by the server are also recorded in a tiny separate ledger
 *     (`:done`), a second line of defence if both copies were ever older than a
 *     confirmation. A confirmed op is never re-sent. Damage nothing can recover
 *     stays quarantined and is counted in `status().unreadable`.
 *   - IDEMPOTENT RETRY: an op is only removed after the server confirmed it.
 *     A partial push leaves the unconfirmed ops queued. Re-enqueueing the
 *     same key coalesces to the newest state and bumps `rev` so an in-flight
 *     older push can never delete the newer op.
 *   - FAILURES ARE PARKED, NOT DELETED: a permanently rejected op becomes
 *     `blocked` (kept, visible, retryable by `retryBlocked`). An op that kept
 *     hitting 5xx is PARKED: `blocked` too (visible), but on a long capped backoff
 *     (10 min minimum after jitter, doubling to 1 h) it becomes due again by itself, so a healed server
 *     gets it without anyone tapping retry.
 *   - SET ASIDE: a change the server kept refusing (a permanent 4xx rejection, blocked and not parked) is, once the
 *     automatic attempts are used up, moved OUT of the queue into a small separate list (`:aside`). It is never sent again,
 *     never blocks the cursor or another op, and never touches the local entry. A fresh edit of the same row is a new
 *     op with its own life (it drops the record). Sign-out and account deletion clear the list with the rest.
 *   - CLOCK SKEW: `nextAttemptAt` is device time. A value further ahead than the
 *     longest backoff that could have produced it means the clock moved back; it is
 *     clamped to now + that backoff the first time it is seen. */

import type { SyncCustomFood, SyncDay, SyncEntry, PullCursor, SyncTable } from "./types";
import { parseTime, SyncError } from "./types";
import { compareLocalEdits } from "./merge";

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
  /** Parked after repeated 5xx: shown as `blocked`, but due again at `nextAttemptAt`. */
  parked?: boolean;
  /** How many times this op has been parked (drives the parked backoff). */
  parkCount?: number;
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

/** Longest ordinary retry delay. */
export const MAX_BACKOFF_MS = 5 * 60_000;
/** Parked (5xx) ops: first delay 10 min, doubling, never longer than 1 h. */
export const PARKED_BASE_MS = 10 * 60_000;
export const PARKED_CAP_MS = 60 * 60_000;

/** Largest queue body (UTF-16 units, ≈ 100 ops) that still gets a `:prev` mirror. Bigger queues
 *  keep one copy only, so the outbox never takes 2× its size from the shared localStorage quota. */
export const MIRROR_MAX_CHARS = 100_000;

/** Delay before a parked op is tried again; `parkCount` ≥ 1. Jittered to [50 %, 100 %], capped. */
export function parkedDelay(parkCount: number, random: () => number = Math.random): number {
  const exp = Math.min(PARKED_CAP_MS, PARKED_BASE_MS * 2 ** Math.max(0, parkCount - 1));
  return Math.round(exp * (0.5 + random() * 0.5));
}

/** The wait actually used for a parked op: the jittered step, but never under the documented 10 min floor. */
function parkedWait(parkCount: number, random: () => number): number {
  return Math.min(PARKED_CAP_MS, Math.max(PARKED_BASE_MS, parkedDelay(parkCount, random)));
}

export interface OutboxStatus {
  pending: number;
  blocked: number;
  /** `blocked` ops the server REFUSED (not parked 5xx): the only ones that can be set aside. */
  refused: number;
  /** `blocked` ops parked after repeated 5xx (a server failure, never set aside). */
  parked: number;
  /** Refused changes set aside for good (not in the queue any more). */
  setAside: number;
  /** Damaged stored copies that no readable copy could replace (kept quarantined; may
   *  have held queued ops that need manual recovery). 0 in the normal case. */
  unreadable: number;
  /** False when the last write could not reach storage (memory shadow only). */
  durable: boolean;
}

export interface EnqueueResult {
  op: OutboxOp;
  /** The op is on storage (primary or fallback). False = memory shadow only. */
  durable: boolean;
}

/** Result of a batch enqueue: one op per input (in input order; a repeated key shows the op as it stood after that step)
 *  and ONE durability flag, because the batch is a single write: all of it reached storage, or all of it is in the memory shadow. */
export interface EnqueueManyResult {
  ops: OutboxOp[];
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
  /** Enqueue many ops with ONE load and ONE persist. Per-op semantics are exactly those of calling `enqueue` for each input in order
   *  (coalescing by key, `rev` bumps, consecutive `seq`, migration stamps; a repeated key inside the batch coalesces in order).
   *  All-or-nothing: when the write is refused the whole batch goes to the memory shadow (`durable: false`). An empty batch touches nothing. */
  enqueueMany(inputs: readonly OutboxInput[]): EnqueueManyResult;
  list(): OutboxOp[];
  /** Ops ready to try: pending and past their backoff (or all pending when `force`). */
  due(force?: boolean): OutboxOp[];
  /** Remove after a confirmed push. No-op when the op was replaced meanwhile (`rev`). */
  complete(key: string, rev: number): boolean;
  /** `complete` for many ops with ONE load, ONE confirmed-ledger write and ONE persist. Returns, per item, whether it was removed
   *  (false = replaced meanwhile, or not queued). Same guarantee: only ops the caller says the server confirmed leave the queue. */
  completeMany(items: readonly { key: string; rev: number }[]): boolean[];
  /** Record a retryable failure: attempts++ and schedule the next try. */
  recordFailure(key: string, rev: number, error: SyncError, maxAttempts?: number): "retry" | "blocked";
  /** Park an op after a permanent rejection. Never deletes it. */
  block(key: string, rev: number, error: SyncError): void;
  /** Park an op that kept hitting 5xx: `blocked` for display, retried by itself on a long capped backoff. */
  park(key: string, rev: number, error: SyncError): void;
  /** Stamp the wire `updated_at` once; returns the stamped value. */
  stampWire(key: string, rev: number, value: string): string;
  /** Re-open blocked ops (e.g. after a server fix) with attempts reset. */
  retryBlocked(): number;
  /** Move every REFUSED op (blocked, not parked) out of the queue into the persisted set-aside list. Returns how many.
   *  0 (and the ops stay queued) when the list could not be written: nothing is ever dropped. */
  setAsideRefused(): number;
  status(): OutboxStatus;
  countMigration(migration: string): number;
}

const OUTBOX_VERSION = 1;

/** One change set aside: enough to tell it from a later edit of the same row (never the payload; the local entry holds that). */
export interface SetAsideRecord {
  key: string;
  /** The op's identity (`opIdentity`) and the highest `rev` that was set aside. */
  uid: string;
  rev: number;
  kind: OutboxKind;
  at: number;
  error: string | null;
}

export function outboxStorageKey(ownerId: string): string {
  return `mike:sync:outbox:v${OUTBOX_VERSION}:${ownerId}`;
}

/** The set-aside list of an account (cleared with the outbox on sign-out and account deletion). */
export function setAsideStorageKey(ownerId: string): string {
  return `${outboxStorageKey(ownerId)}:aside`;
}

function parseAside(raw: string | null, ownerId: string): SetAsideRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { version?: number; ownerId?: string; items?: unknown } | null;
    if (!parsed || parsed.version !== 1 || parsed.ownerId !== ownerId || !Array.isArray(parsed.items)) return [];
    return (parsed.items as SetAsideRecord[]).filter(
      (item) => item && typeof item.key === "string" && typeof item.uid === "string" && typeof item.rev === "number",
    );
  } catch {
    return [];
  }
}

/** `corrupt` = the whole payload is unusable; `malformed` = how many individual
 *  records were skipped from an otherwise valid queue. Either one means the raw
 *  text holds something the next write would destroy, so the caller quarantines it. */
function parseOps(raw: string | null, ownerId: string): { ops: OutboxOp[]; corrupt: boolean; malformed: number; gen: number; foreign?: boolean } {
  if (!raw) return { ops: [], corrupt: false, malformed: 0, gen: 0 };
  try {
    const parsed = JSON.parse(raw) as { version?: number; ownerId?: string; ops?: unknown; gen?: unknown } | null;
    if (!parsed || parsed.version !== OUTBOX_VERSION || !Array.isArray(parsed.ops)) return { ops: [], corrupt: true, malformed: 0, gen: 0 };
    // A payload for another owner is never ours to read.
    if (parsed.ownerId !== ownerId) return { ops: [], corrupt: false, malformed: 0, gen: 0, foreign: true };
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

/** Unique across generation resets, tabs and devices (a counter would repeat after the queue copies are lost). */
function newUid(clock: number): string {
  try {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    // fall through
  }
  return `${clock.toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The generation a damaged payload claimed, when its header is still readable. */
function guessGen(raw: string): number | null {
  const match = /"gen"\s*:\s*(\d+)/.exec(raw);
  return match ? Number(match[1]) : null;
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
    return compareLocalEdits(a.payload, b.payload as typeof a.payload) >= 0 ? a : b;
  }
  return a;
}

function backoffCapOf(op: OutboxOp): number {
  return op.parked ? PARKED_CAP_MS : MAX_BACKOFF_MS;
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
  const asideKey = setAsideStorageKey(ownerId);
  /** Confirmed ops (oldest first), merged from both stores on every load. */
  let ledger: LedgerEntry[] = [];
  /** Changes set aside (merged from both stores on every load; a memory copy covers a store that refused the write). */
  let aside: SetAsideRecord[] = [];

  function readAside(): SetAsideRecord[] {
    const merged = new Map<string, SetAsideRecord>();
    const add = (item: SetAsideRecord): void => {
      const id = `${item.key}\u0000${item.uid}`;
      const known = merged.get(id);
      if (!known || known.rev < item.rev) merged.set(id, item);
    };
    for (const source of [store, fallback]) {
      if (!source) continue;
      try {
        for (const item of parseAside(source.getItem(asideKey), ownerId)) add(item);
      } catch {
        // unreadable store: the memory copy still protects this session
      }
    }
    for (const item of aside) add(item);
    return [...merged.values()];
  }

  /** Persist the list to the first store that accepts it; false when none does (the memory copy still holds it). */
  function writeAside(items: SetAsideRecord[]): boolean {
    const body = JSON.stringify({ version: 1, ownerId, items });
    for (const target of [store, fallback]) {
      if (!target) continue;
      try {
        if (items.length === 0) target.removeItem(asideKey);
        else target.setItem(asideKey, body);
        if (target === store && fallback && items.length > 0) removeQuietly(fallback, asideKey);
        return true;
      } catch {
        // try the next store
      }
    }
    return false;
  }

  function isAside(op: OutboxOp): boolean {
    const identity = opIdentity(op);
    return aside.some((item) => item.key === op.key && item.uid === identity && op.rev <= item.rev);
  }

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

  /** Add one confirmed op to the in-memory ledger (not yet written). */
  function noteConfirmed(op: OutboxOp): void {
    const identity = opIdentity(op);
    ledger = ledger.filter((entry) => !(entry[0] === op.key && entry[1] === identity));
    ledger.push([op.key, identity, op.rev]);
    if (ledger.length > LEDGER_LIMIT) ledger = ledger.slice(-LEDGER_LIMIT);
  }

  function recordConfirmed(op: OutboxOp): void {
    noteConfirmed(op);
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

  /** Damaged raw payloads seen this session that no readable copy covered (`status().unreadable`). */
  const unrecovered = new Set<string>();

  function read(source: KeyValueStore | null): { ops: OutboxOp[]; gen: number; damaged: string | null; foreign: boolean } {
    if (!source) return { ops: [], gen: 0, damaged: null, foreign: false };
    let raw: string | null = null;
    try {
      raw = source.getItem(key);
    } catch {
      return { ops: [], gen: 0, damaged: null, foreign: false };
    }
    const { ops, corrupt, malformed, gen, foreign } = parseOps(raw, ownerId);
    if (raw && (corrupt || malformed > 0)) {
      // Quarantine instead of overwriting: a damaged queue (or a damaged record
      // next to valid ones) may still be recoverable by hand. If no store accepts
      // the copy, protect the original from the next persist so it is never lost.
      if (quarantine(source, raw)) protectedStores.delete(source);
      else protectedStores.add(source);
    } else {
      protectedStores.delete(source);
    }
    return { ops, gen, damaged: raw && (corrupt || malformed > 0) ? raw : null, foreign: foreign === true };
  }

  function load(): OutboxOp[] {
    // An unreadable copy reports generation 0, so the newest READABLE generation wins:
    // the other store, or the `:prev` backup. Ops confirmed since are filtered by the ledger.
    const mains = [read(store), read(fallback)];
    // Another owner's payload under this key is not damage, it is not ours at all: nothing here to mirror-recover.
    const copies = [...mains, ...[store, fallback].map((source, index) => (mains[index].foreign ? { ops: [] as OutboxOp[], gen: 0 } : readPrev(source)))];
    ledger = readLedger();
    aside = readAside();
    loadedGen = Math.max(0, ...copies.map((copy) => copy.gen));
    for (const main of mains) {
      if (!main.damaged) continue;
      // The mirror normally holds the same generation as the damaged main copy: nothing lost.
      // Only a damaged copy that claims a NEWER generation than anything readable (or one with
      // no readable header while nothing else is readable) may have held ops nobody has.
      const claimed = guessGen(main.damaged);
      // A readable header (`main.gen > 0`) means only individual records were damaged: no copy has them.
      // With no readable header the generation is unknown: only a readable MIRROR (written right
      // beside the main copy, same body) proves nothing newer was lost. A readable older main copy
      // in the other store proves nothing, it may well be a generation behind.
      const hasMirror = copies.slice(2).some((copy) => copy.gen > 0);
      const covered = main.gen > 0 ? false : claimed != null ? loadedGen >= claimed && loadedGen > 0 : hasMirror;
      if (!covered) unrecovered.add(main.damaged);
    }
    const byKey = new Map<string, OutboxOp>();
    // A copy older than the newest one was superseded by a later persist that had
    // already merged it in: whatever it still lists was confirmed and removed since.
    // The memory shadow is unwritten data and always counts.
    const live = copies.filter((copy) => copy.gen === loadedGen).flatMap((copy) => copy.ops);
    for (const op of [...live, ...shadow].filter((candidate) => !isConfirmed(candidate) && !isAside(candidate))) {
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

  function removeQuietly(target: KeyValueStore | null, itemKey: string): void {
    if (!target) return;
    try {
      target.removeItem(itemKey);
    } catch {
      // nothing more to do
    }
  }

  /** Mirror the body just written to `target`. Small queues only (see MIRROR_MAX_CHARS). A mirror
   *  that cannot be refreshed is removed, never left one generation behind (it could list an op
   *  that was confirmed since); when the target's own store refuses it, the other store gets it. */
  function mirror(target: KeyValueStore, body: string): void {
    const other = target === store ? fallback : store;
    if (body.length > MIRROR_MAX_CHARS) {
      removeQuietly(target, prevKey);
      if (other && !protectedStores.has(other)) removeQuietly(other, prevKey);
      return;
    }
    try {
      target.setItem(prevKey, body);
      return;
    } catch {
      removeQuietly(target, prevKey);
    }
    if (other && !protectedStores.has(other)) {
      try {
        other.setItem(prevKey, body);
      } catch {
        removeQuietly(other, prevKey);
      }
    }
  }

  /** Write the main copy. When the store refuses, the expendable keys give way first: the mirror, then
   *  the confirmed-ops ledger (rewritten afterwards, best effort). The main queue always wins. */
  function writeMain(target: KeyValueStore, body: string): boolean {
    try {
      target.setItem(key, body);
      return true;
    } catch {
      // free the mirror and retry
    }
    removeQuietly(target, prevKey);
    try {
      target.setItem(key, body);
      return true;
    } catch {
      // free the ledger and retry
    }
    removeQuietly(target, doneKey);
    try {
      target.setItem(key, body);
      writeLedger();
      return true;
    } catch {
      return false;
    }
  }

  function persist(ops: OutboxOp[]): boolean {
    const gen = loadedGen + 1;
    const body = JSON.stringify({ version: OUTBOX_VERSION, ownerId, gen, ops });
    for (const target of [store, fallback]) {
      if (!target || protectedStores.has(target)) continue;
      if (!writeMain(target, body)) continue;
      loadedGen = gen;
      mirror(target, body);
      // The other copy now holds an older generation: mirror or clear it.
      tidy(target === store ? fallback : store, body);
      shadow = [];
      durable = true;
      return true;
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

  /** Lookup state for one enqueue batch: position of each key in the loaded queue and the highest `seq` so far, so a
   *  batch of N ops costs O(N) instead of a scan of the queue per op. */
  interface EnqueueIndex {
    at: Map<string, number>;
    maxSeq: number;
  }

  function indexOps(ops: OutboxOp[]): EnqueueIndex {
    const at = new Map<string, number>();
    let maxSeq = 0;
    ops.forEach((op, i) => {
      at.set(op.key, i);
      if (op.seq > maxSeq) maxSeq = op.seq;
    });
    return { at, maxSeq };
  }

  /** Apply one enqueue to the loaded queue (in place) and return the op. Pure queue logic: no load, no persist. */
  function enqueueInto(ops: OutboxOp[], index: EnqueueIndex, input: OutboxInput): OutboxOp {
    const k = opKey(input);
    const at = index.at.get(k);
    const existing = at === undefined ? undefined : ops[at];
    const base: OpBase = {
      key: k,
      ownerId,
      seq: existing?.seq ?? index.maxSeq + 1,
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
      ...(existing ? (existing.uid ? { uid: existing.uid } : {}) : { uid: newUid(now()) }),
    };
    let op: OutboxOp;
    if (existing && existing.kind === input.kind && existing.kind !== "day" && input.kind !== "day") {
      // Never let an older edit replace a newer queued one (out-of-order callers).
      const keepExisting = compareLocalEdits(existing.payload, input.payload as typeof existing.payload) > 0;
      op = keepExisting ? { ...existing, rev: base.rev } : ({ ...base, kind: input.kind, payload: input.payload } as OutboxOp);
    } else {
      op = { ...base, kind: input.kind, payload: input.payload } as OutboxOp;
    }
    if (at !== undefined) ops[at] = op;
    else {
      index.at.set(k, ops.length);
      index.maxSeq = op.seq;
      ops.push(op);
    }
    return op;
  }

  function enqueueBatch(inputs: readonly OutboxInput[]): EnqueueManyResult {
    // Nothing to write: no load, no persist (the flag stays what the last write left it).
    if (!inputs.length) return { ops: [], durable };
    const applied = mutate((ops) => {
      const index = indexOps(ops);
      return inputs.map((input) => enqueueInto(ops, index, input));
    });
    // A fresh edit of a row whose earlier change was set aside is a new change with its own life: the record goes.
    if (aside.length && applied.some((op) => aside.some((item) => item.key === op.key))) {
      const keys = new Set(applied.map((op) => op.key));
      aside = aside.filter((item) => !keys.has(item.key));
      writeAside(aside);
    }
    return { ops: applied, durable };
  }

  return {
    enqueue(input) {
      const { ops, durable: isDurable } = enqueueBatch([input]);
      return { op: ops[0], durable: isDurable };
    },
    enqueueMany: enqueueBatch,
    list: () => load(),
    due(force = false) {
      const t = now();
      let ops = load();
      // A retry time further ahead than the longest backoff that could have set it means the
      // device clock was corrected backwards: pull it in, once, so the op is not frozen.
      if (ops.some((op) => op.nextAttemptAt > t + backoffCapOf(op))) {
        ops = mutate((list) => {
          for (const op of list) if (op.nextAttemptAt > t + backoffCapOf(op)) op.nextAttemptAt = t + backoffCapOf(op);
          return [...list];
        });
      }
      return ops.filter((op) => (op.status === "pending" ? force || op.nextAttemptAt <= t : op.status === "blocked" && op.parked === true && op.nextAttemptAt <= t));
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
    completeMany(items) {
      if (!items.length) return [];
      return mutate((ops) => {
        const index = new Map<string, number>();
        ops.forEach((op, i) => index.set(op.key, i));
        const removed = new Set<number>();
        const results = items.map((item) => {
          const i = index.get(item.key);
          if (i === undefined || removed.has(i) || ops[i].rev !== item.rev) return false;
          noteConfirmed(ops[i]);
          removed.add(i);
          return true;
        });
        if (removed.size) {
          // The ledger line is written BEFORE the queue forgets the ops (same order as `complete`), once for the whole batch.
          writeLedger();
          const kept = ops.filter((_op, i) => !removed.has(i));
          ops.length = 0;
          for (const op of kept) ops.push(op);
        }
        return results;
      });
    },
    recordFailure(opKeyValue, rev, error, maxAttempts = 8) {
      return mutate((ops) => {
        const op = ops.find((item) => item.key === opKeyValue);
        if (!op || op.rev !== rev) return "retry" as const;
        op.attempts += 1;
        op.lastError = error.message;
        op.lastErrorKind = error.kind;
        if (op.parked) {
          // Already parked: stay parked; a 5xx again lengthens the wait (capped at 1 h).
          if (error.kind === "server") {
            op.parkCount = (op.parkCount ?? 1) + 1;
            op.nextAttemptAt = now() + parkedWait(op.parkCount, random);
          } else {
            op.nextAttemptAt = now() + backoffDelay(op.attempts, random);
          }
          return "blocked" as const;
        }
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
        delete op.parked; // a permanent rejection is never retried by itself
        delete op.parkCount;
        op.lastError = error.message;
        op.lastErrorKind = error.kind;
      });
    },
    park(opKeyValue, rev, error) {
      mutate((ops) => {
        const op = ops.find((item) => item.key === opKeyValue);
        if (!op || op.rev !== rev || op.status !== "pending") return;
        op.status = "blocked";
        op.parked = true;
        op.parkCount = 1;
        op.nextAttemptAt = now() + parkedWait(1, random);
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
          delete op.parked;
          delete op.parkCount;
          count += 1;
        }
        return count;
      });
    },
    setAsideRefused() {
      const ops = load();
      const refused = ops.filter((op) => op.status === "blocked" && op.parked !== true);
      if (!refused.length) return 0;
      const at = now();
      const before = aside;
      const next = aside.filter((item) => !refused.some((op) => op.key === item.key));
      for (const op of refused) next.push({ key: op.key, uid: opIdentity(op), rev: op.rev, kind: op.kind, at, error: op.lastError });
      // The list is durable BEFORE the queue forgets the ops: if it cannot be written they stay queued, nothing is lost.
      aside = next;
      if (!writeAside(next)) {
        aside = before;
        return 0;
      }
      persist(ops.filter((op) => !refused.includes(op)));
      return refused.length;
    },
    status() {
      const ops = load();
      return {
        pending: ops.filter((op) => op.status === "pending").length,
        blocked: ops.filter((op) => op.status === "blocked").length,
        refused: ops.filter((op) => op.status === "blocked" && op.parked !== true).length,
        parked: ops.filter((op) => op.status === "blocked" && op.parked === true).length,
        setAside: aside.length,
        durable,
        unreadable: unrecovered.size,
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
  /** The last pull stopped at its page cap with rows left (survives a restart). */
  moreToPull?: boolean;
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
