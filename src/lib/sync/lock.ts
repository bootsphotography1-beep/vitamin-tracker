/** Sync core · single-writer lock (plan §8.3 "cross-tab").
 *
 *  Only one tab/engine may drain the outbox at a time, or two tabs would
 *  push the same op twice and race the cursor. Two interchangeable
 *  implementations behind one interface:
 *   - `createWebLock`: `navigator.locks` (Web Locks API). The browser
 *     releases it when the tab closes or crashes, so it can never wedge.
 *   - `createLeaseLock`: a localStorage lease for browsers/WebViews without
 *     Web Locks. A lease has a TTL and a random holder token; it is renewed
 *     by a heartbeat while work runs, verified after writing (localStorage
 *     has no compare-and-set), and released in `finally`, so a thrown push
 *     or a failed network call never leaves it held. A crashed holder is
 *     recovered when the TTL expires.
 *    If the lease cannot be written (storage full), it degrades to an
 *    in-process mutex rather than stalling sync: cross-tab exclusivity is
 *    lost for that run, and idempotent pushes make the overlap harmless.
 *  Both are non-blocking: if someone else holds the lock, `run` returns
 *  `{ acquired: false }` and the caller simply skips this cycle. */

import type { KeyValueStore } from "./outbox";

export type LockResult<T> = { acquired: true; value: T } | { acquired: false };

export interface SyncLock {
  run<T>(name: string, work: () => Promise<T>): Promise<LockResult<T>>;
}

interface LockManagerLike {
  request<T>(
    name: string,
    options: { ifAvailable: boolean; mode?: "exclusive" },
    callback: (lock: unknown) => Promise<T>,
  ): Promise<T>;
}

/** navigator.locks based lock. `manager` is injectable for tests. */
export function createWebLock(manager?: LockManagerLike): SyncLock {
  const resolved = manager ?? (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  return {
    async run<T>(name: string, work: () => Promise<T>): Promise<LockResult<T>> {
      if (!resolved) throw new Error("Web Locks are not available.");
      return resolved.request<LockResult<T>>(`mike-sync:${name}`, { ifAvailable: true, mode: "exclusive" }, async (lock) => {
        if (!lock) return { acquired: false };
        return { acquired: true, value: await work() };
      });
    },
  };
}

export interface LeaseLockOptions {
  /** Lease lifetime without a heartbeat. */
  ttlMs?: number;
  /** How often the holder renews. Must be well under ttlMs. */
  heartbeatMs?: number;
  /** Wait between writing the lease and re-reading it to confirm ownership. */
  verifyDelayMs?: number;
  now?: () => number;
  token?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

interface Lease {
  holder: string;
  expiresAt: number;
}

function readLease(store: KeyValueStore, key: string): Lease | null {
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Lease>;
    if (typeof parsed.holder === "string" && typeof parsed.expiresAt === "number") return parsed as Lease;
  } catch {
    // A corrupt lease is treated as no lease.
  }
  return null;
}

/** Names held through the in-process fallback (lease storage unwritable). */
const memoryHeld = new Set<string>();

export function createLeaseLock(store: KeyValueStore, options: LeaseLockOptions = {}): SyncLock {
  const ttl = options.ttlMs ?? 30_000;
  const heartbeat = options.heartbeatMs ?? Math.max(1000, Math.floor(ttl / 3));
  const verifyDelay = options.verifyDelayMs ?? 15;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const newToken = options.token ?? (() => `${now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

  return {
    async run<T>(name: string, work: () => Promise<T>): Promise<LockResult<T>> {
      const key = `mike:sync:lease:v1:${name}`;
      const holder = newToken();
      const current = readLease(store, key);
      if (current && current.holder !== holder && current.expiresAt > now()) return { acquired: false };
      try {
        store.setItem(key, JSON.stringify({ holder, expiresAt: now() + ttl } satisfies Lease));
      } catch {
        // Storage is blocked or full — exactly when the queue most needs to drain.
        // Do not give up syncing: fall back to an in-process mutex. Cross-tab
        // exclusivity is lost for this run, which is safe because every push is
        // idempotent (insert-if-absent + compare-and-set), just redundant.
        if (memoryHeld.has(key)) return { acquired: false };
        memoryHeld.add(key);
        try {
          return { acquired: true, value: await work() };
        } finally {
          memoryHeld.delete(key);
        }
      }
      await sleep(verifyDelay);
      if (readLease(store, key)?.holder !== holder) return { acquired: false };

      let timer: ReturnType<typeof setInterval> | null = null;
      try {
        timer = setInterval(() => {
          try {
            if (readLease(store, key)?.holder === holder) {
              store.setItem(key, JSON.stringify({ holder, expiresAt: now() + ttl } satisfies Lease));
            }
          } catch {
            // A missed heartbeat only risks the lease expiring early.
          }
        }, heartbeat);
        return { acquired: true, value: await work() };
      } finally {
        if (timer) clearInterval(timer);
        try {
          // Release only our own lease, even after a thrown error.
          if (readLease(store, key)?.holder === holder) store.removeItem(key);
        } catch {
          // The TTL will expire it.
        }
      }
    },
  };
}

/** Prefer Web Locks, fall back to the localStorage lease. */
export function createSyncLock(store: KeyValueStore, options?: LeaseLockOptions): SyncLock {
  const hasWebLocks = typeof (globalThis as { navigator?: { locks?: unknown } }).navigator?.locks === "object" &&
    (globalThis as { navigator?: { locks?: unknown } }).navigator?.locks != null;
  return hasWebLocks ? createWebLock() : createLeaseLock(store, options);
}
