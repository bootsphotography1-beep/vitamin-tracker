import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TIMEOUT_MS,
  MIRROR_MAX_CHARS,
  PARKED_BASE_MS,
  SyncError,
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncClient,
  createSyncEngine,
  createSyncStateStore,
  outboxStorageKey,
  parkedDelay,
  type KeyValueStore,
  type SyncClient,
  type SyncEntry,
} from "../src/lib/sync";

/* S-01F-RETEST (independent re-test after fix round 2, commit 72be200).
 * Attacks each round-2 fix with NEW tests, and adds a storage-size regression check.
 * No network: stub SyncClient, fetch doubles and in-memory stores only.
 *
 * Conventions: a plain `it` is a fix that holds. `it.fails` is an OPEN defect: its
 * assertion states the expected behaviour, the test passes while the defect is present,
 * and it starts failing (flip it to `it`) once fixed. Every `it.fails` names its finding id. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;

function entry(id: string, over: Partial<SyncEntry> = {}): SyncEntry {
  return {
    clientEntryId: id,
    date: "2026-12-01",
    refType: "catalogue",
    customFoodClientId: null,
    name: "Lentils",
    qualifier: null,
    source: "usda",
    fdcId: null,
    catalogueVersion: null,
    per100gSnapshot: { energy: 116, iron: null },
    servingsSnapshot: null,
    grams: 100,
    meal: "dinner",
    addedAt: "2026-12-01T18:00:00.000Z",
    updatedAt: "2026-12-01T18:00:00.000Z",
    editVersion: 1,
    deletedAt: null,
    ...over,
  };
}

const serverError = () => new SyncError("server", "The sync service failed on this change.", 500, "XX000");

const DAY_ROW = { id: "day-1", owner_id: OWNER, local_date: "2026-12-01", timezone: "UTC", completed_at: null, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z" };

/** Store with a byte-ish budget (UTF-16 units, like localStorage's quota). A write that would push
 *  the total over `limit` throws QuotaExceededError; removals always succeed. */
function budgetStore(limit: number) {
  const map = new Map<string, string>();
  const control = { limit, failKeys: null as RegExp | null };
  const used = () => [...map.values()].reduce((sum, value) => sum + value.length, 0);
  const store: KeyValueStore & { dump(): Record<string, string>; used(): number } = {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem(key, value) {
      if (control.failKeys?.test(key)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      const before = map.get(key)?.length ?? 0;
      if (used() - before + value.length > control.limit) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key) => void map.delete(key),
    dump: () => Object.fromEntries(map),
    used,
  };
  return { store, control, map };
}

/** Store whose writes to matching keys throw; everything else behaves like memory. */
function failingStore(inner = createMemoryStore()) {
  const control = { failKeys: null as RegExp | null };
  const store: KeyValueStore & { inner: typeof inner } = {
    inner,
    getItem: (key) => inner.getItem(key),
    setItem(key, value) {
      if (control.failKeys?.test(key)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
  };
  return { store, control };
}

const exact = (key: string) => new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

function stubClient() {
  const client = {
    ensureDay: vi.fn(async (date: string) => ({ id: "day-1", owner_id: OWNER, local_date: date, timezone: "UTC", completed_at: null, updated_at: "1970-01-01T00:00:00.000Z" })),
    getDaysByIds: vi.fn(async () => [DAY_ROW]),
    getDay: vi.fn(async () => null),
    patchDay: vi.fn(async () => null),
    insertCustomFood: vi.fn(async () => null),
    patchCustomFood: vi.fn(async () => null),
    getCustomFood: vi.fn(async () => null),
    getCustomFoodsByIds: vi.fn(async () => []),
    insertEntry: vi.fn(async (row: { client_entry_id: string }) => row as never),
    patchEntry: vi.fn(async () => null),
    getEntry: vi.fn(async () => null),
    pull: vi.fn(async () => []),
    getMigration: vi.fn(async () => null),
    insertMigration: vi.fn(async () => null),
    completeMigration: vi.fn(async () => ({}) as never),
  };
  return client as typeof client & SyncClient;
}

function engineWith(
  client: ReturnType<typeof stubClient>,
  options: {
    store?: KeyValueStore;
    clock?: { t: number };
    pageSize?: number;
    maxPages?: number;
    maxAttempts?: number;
    getCredentials?: () => Promise<unknown>;
    credentialsTimeoutMs?: number;
  } = {},
) {
  const store = options.store ?? createMemoryStore();
  const clock = options.clock ?? { t: T0 };
  const now = () => clock.t;
  const engine = createSyncEngine({
    ownerId: OWNER,
    client,
    outbox: createOutbox({ ownerId: OWNER, store, now, random: () => 0.5 }),
    state: createSyncStateStore(OWNER, store),
    lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => `h-${Math.random()}` }),
    getCredentials: (options.getCredentials ?? (async () => ({ userId: OWNER, accessToken: "token-x" }))) as never,
    applyRemote: () => undefined,
    guestStore: createMemoryStore(),
    now,
    timezone: () => "UTC",
    newId: () => "marker",
    pageSize: options.pageSize,
    maxPages: options.maxPages,
    maxAttempts: options.maxAttempts,
    credentialsTimeoutMs: options.credentialsTimeoutMs,
    overlapMs: 0,
  });
  return { engine, store, clock };
}

const makeOutbox = (store: KeyValueStore, clock: { t: number }, random = () => 0.5, fallback?: KeyValueStore) =>
  createOutbox({ ownerId: OWNER, store, fallback, now: () => clock.t, random });

/* ================================================================== 1 · F-1a / F-3a: hung credentials and header bound */

describe("S-01F-RETEST · 1. a hung credentials provider is bounded (F-1a, F-3a)", () => {
  it("engine: a provider that never answers ends the run as a retryable timeout (phase offline), clears inflight, and the next run pushes", async () => {
    const client = stubClient();
    let calls = 0;
    const getCredentials = () => {
      calls += 1;
      return calls === 1 ? new Promise(() => undefined) : Promise.resolve({ userId: OWNER, accessToken: "token-x" });
    };
    const { engine } = engineWith(client, { getCredentials, credentialsTimeoutMs: 50 });
    engine.enqueueEntry(entry("e1"));
    const first = await engine.syncNow("manual");
    expect(first.error).toMatchObject({ kind: "timeout", retryable: true });
    expect(engine.getStatus()).toMatchObject({ phase: "offline", pending: 1 });
    expect(client.insertEntry).not.toHaveBeenCalled();
    const second = await engine.syncNow("manual");
    expect(second.pushed).toBe(1);
    expect(engine.getStatus()).toMatchObject({ pending: 0, phase: "idle" });
  });

  it("engine: with the default bound, a silent provider is still pending at 14.999 s and settles as timeout at 15 s", async () => {
    vi.useFakeTimers();
    try {
      const client = stubClient();
      const { engine } = engineWith(client, { getCredentials: () => new Promise(() => undefined) });
      expect(DEFAULT_TIMEOUT_MS).toBe(15_000);
      let settled: string | null = null;
      void engine.syncNow("manual").then((result) => (settled = result.error?.kind ?? "ok"));
      await vi.advanceTimersByTimeAsync(14_999);
      expect(settled).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe("timeout");
    } finally {
      vi.useRealTimers();
    }
  });

  it("engine: a provider that answers after the bound is not used late: no request, and the run is already settled", async () => {
    const client = stubClient();
    let late: ((value: unknown) => void) | null = null;
    const getCredentials = () => new Promise((resolve) => (late = resolve));
    const { engine } = engineWith(client, { getCredentials, credentialsTimeoutMs: 20 });
    engine.enqueueEntry(entry("e1"));
    const run = await engine.syncNow("manual");
    expect(run.error?.kind).toBe("timeout");
    late?.({ userId: OWNER, accessToken: "token-x" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.insertEntry).not.toHaveBeenCalled();
    expect(engine.getStatus().pending).toBe(1);
  });

  it("client: a credentials promise that resolves after the bound never reaches fetch", async () => {
    const fetchImpl = vi.fn(async () => new Response("[]", { status: 200 }));
    let late: ((value: unknown) => void) | null = null;
    const client = createSyncClient({
      baseUrl: "https://sync-test.invalid",
      anonKey: "anon",
      ownerId: OWNER,
      timeoutMs: 20,
      getCredentials: () => new Promise((resolve) => (late = resolve)) as never,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const error = await client.getDay("2026-12-01").then(() => null, (e: unknown) => e as SyncError);
    expect(error).toMatchObject({ kind: "timeout" });
    late?.({ userId: OWNER, accessToken: "token-x" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("client: a response whose body stream ignores the abort is still rejected as a retryable timeout at the bound", async () => {
    const client = createSyncClient({
      baseUrl: "https://sync-test.invalid",
      anonKey: "anon",
      ownerId: OWNER,
      timeoutMs: 20,
      getCredentials: async () => ({ userId: OWNER, accessToken: "token-x" }),
      fetchImpl: (async () => ({ ok: true, status: 200, text: () => new Promise<string>(() => undefined) }) as unknown as Response) as unknown as typeof fetch,
    });
    const outcome = await Promise.race([
      client.getDay("2026-12-01").then(() => "settled", (error: unknown) => (error as SyncError).kind),
      new Promise((resolve) => setTimeout(() => resolve("hung"), 300)),
    ]);
    expect(outcome).toBe("timeout");
  });

  it("client: a credentials provider that declares signed-out keeps that kind (not timeout, not network)", async () => {
    const client = createSyncClient({
      baseUrl: "https://sync-test.invalid",
      anonKey: "anon",
      ownerId: OWNER,
      getCredentials: async () => null,
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    await expect(client.getDay("2026-12-01")).rejects.toMatchObject({ kind: "signed-out" });
  });
});

/* ================================================================== 2 · F-2a / F-2c: :prev mirror */

describe("S-01F-RETEST · 2. the :prev mirror (F-2a, F-2c)", () => {
  it("a quota failure on the mirror write leaves no stale :prev behind, and the op stays durable on the main key", () => {
    const { store, control } = failingStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("a") }); // main + mirror written
    expect(store.inner.getItem(`${outboxStorageKey(OWNER)}:prev`)).not.toBeNull();
    control.failKeys = exact(`${outboxStorageKey(OWNER)}:prev`);
    const second = outbox.enqueue({ kind: "entry", payload: entry("b") });
    control.failKeys = null;
    expect(second.durable).toBe(true);
    expect(store.inner.getItem(`${outboxStorageKey(OWNER)}:prev`)).toBeNull(); // removed, never one generation behind
    expect(makeOutbox(store, clock).list().map((op) => op.key)).toEqual(["entry:a", "entry:b"]);
  });

  it("when main is damaged and the mirror was refused, the mirror is not used to resurrect a stale generation", () => {
    const { store, control } = failingStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("a") });
    const a = outbox.list()[0];
    control.failKeys = exact(`${outboxStorageKey(OWNER)}:prev`);
    outbox.complete(a.key, a.rev); // confirmed; the mirror write is refused and removed
    control.failKeys = null;
    store.inner.setItem(outboxStorageKey(OWNER), '{"version":1,"ownerId":"x","gen":3,"ops":[');
    const reloaded = makeOutbox(store, clock).list().map((op) => op.key);
    expect(reloaded).not.toContain("entry:a");
  });

  it("a mirror one generation NEWER than main wins (the newest generation is the one listed)", () => {
    const store = createMemoryStore();
    const key = outboxStorageKey(OWNER);
    const a = { kind: "entry", payload: entry("a"), ownerId: OWNER, seq: 1, rev: 1, enqueuedAt: T0, attempts: 0, nextAttemptAt: 0, status: "pending", lastError: null, lastErrorKind: null, wireUpdatedAt: null, migration: null, uid: "u-a", key: "entry:a" };
    const b = { ...a, key: "entry:b", seq: 2, uid: "u-b", payload: entry("b") };
    store.setItem(key, JSON.stringify({ version: 1, ownerId: OWNER, gen: 1, ops: [a] }));
    store.setItem(`${key}:prev`, JSON.stringify({ version: 1, ownerId: OWNER, gen: 2, ops: [a, b] }));
    expect(makeOutbox(store, { t: T0 }).list().map((op) => op.key)).toEqual(["entry:a", "entry:b"]);
  });

  it("a mirror one generation OLDER than main is ignored (main lists the newest state)", () => {
    const store = createMemoryStore();
    const key = outboxStorageKey(OWNER);
    const a = { kind: "entry", payload: entry("a"), ownerId: OWNER, seq: 1, rev: 1, enqueuedAt: T0, attempts: 0, nextAttemptAt: 0, status: "pending", lastError: null, lastErrorKind: null, wireUpdatedAt: null, migration: null, uid: "u-a", key: "entry:a" };
    const b = { ...a, key: "entry:b", seq: 2, uid: "u-b", payload: entry("b") };
    store.setItem(key, JSON.stringify({ version: 1, ownerId: OWNER, gen: 2, ops: [a, b] }));
    store.setItem(`${key}:prev`, JSON.stringify({ version: 1, ownerId: OWNER, gen: 1, ops: [a] }));
    expect(makeOutbox(store, { t: T0 }).list().map((op) => op.key)).toEqual(["entry:a", "entry:b"]);
  });

  it("both copies damaged, nothing else: the payload is quarantined (not deleted) and counted in status.unreadable", () => {
    const store = createMemoryStore();
    const key = outboxStorageKey(OWNER);
    store.setItem(key, "{damaged");
    store.setItem(`${key}:prev`, "{damaged");
    const outbox = makeOutbox(store, { t: T0 });
    expect(outbox.list()).toHaveLength(0);
    expect(outbox.status().unreadable).toBe(1);
    expect(Object.keys(store.dump()).some((k) => k.startsWith(`${key}:corrupt:`))).toBe(true);
  });

  it("both copies damaged while the :done ledger is intact: a confirmed op is NOT resurrected", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("x") });
    outbox.enqueue({ kind: "entry", payload: entry("y") });
    const x = outbox.list().find((op) => op.key === "entry:x")!;
    outbox.complete(x.key, x.rev);
    const key = outboxStorageKey(OWNER);
    store.setItem(key, '{"version":1,"ownerId":"x","gen":');
    store.setItem(`${key}:prev`, '{"version":1,"ownerId":"x","gen":');
    const reloaded = makeOutbox(store, clock);
    const keys = reloaded.list().map((op) => op.key);
    expect(keys).not.toContain("entry:x");
    expect(store.getItem(`${key}:done`)).not.toBeNull();
  });

  it("quota fails on :done AND on :prev after a confirmation, then the newest copy is damaged: the confirmed op is not resurrected", () => {
    const { store, control } = failingStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("x") });
    const x = outbox.list()[0];
    control.failKeys = new RegExp(`^${outboxStorageKey(OWNER).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(:prev|:done)$`);
    expect(outbox.complete(x.key, x.rev)).toBe(true);
    control.failKeys = null;
    store.inner.setItem(outboxStorageKey(OWNER), "{damaged");
    expect(makeOutbox(store, clock).list().map((op) => op.key)).not.toContain("entry:x");
  });

  /* F-2d (new, low): double fault. The mirror was refused (quota) and removed, the other store
   * still holds an OLDER generation, and the newest main copy is damaged with its generation
   * header unreadable. The loss is then counted as covered by the older generation, so the
   * newest op ("b") is silently dropped and status.unreadable stays 0. */
  it("F-2d (new, low): a header-less damaged newest copy that is newer than every readable copy is counted as unreadable, not silently covered", () => {
    const primary = failingStore();
    const fallback = failingStore();
    const clock = { t: T0 };
    const key = outboxStorageKey(OWNER);
    // 1. primary refuses the main write, so generation 1 [a] lands in the fallback.
    primary.control.failKeys = exact(key);
    const first = makeOutbox(primary.store, clock, () => 0.5, fallback.store);
    first.enqueue({ kind: "entry", payload: entry("a") });
    primary.control.failKeys = null;
    // 2. primary writes generation 2 [a, b]; its mirror is refused (removed); the fallback's main write is refused too.
    primary.control.failKeys = exact(`${key}:prev`);
    fallback.control.failKeys = exact(key);
    makeOutbox(primary.store, clock, () => 0.5, fallback.store).enqueue({ kind: "entry", payload: entry("b") });
    primary.control.failKeys = null;
    fallback.control.failKeys = null;
    // 3. the only copy that holds "b" is damaged with no readable generation header.
    primary.store.inner.setItem(key, "garbled-without-header");
    const reloaded = makeOutbox(primary.store, clock, () => 0.5, fallback.store);
    expect(reloaded.list().map((op) => op.key)).toContain("entry:b");
  });
});

/* ================================================================== 3 · F-1b: parked 5xx ops */

describe("S-01F-RETEST · 3. parked 5xx ops (F-1b)", () => {
  it("a parked op that keeps getting 5xx waits longer each time (10 min, 20 min, … capped at 1 h) and never more than 1 h", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock, () => 1 - Number.EPSILON);
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    const op = outbox.list()[0];
    outbox.park(op.key, op.rev, serverError());
    const waits: number[] = [];
    for (let n = 0; n < 10; n += 1) {
      const current = outbox.list()[0];
      outbox.recordFailure(current.key, current.rev, serverError());
      waits.push(outbox.list()[0].nextAttemptAt - clock.t);
    }
    expect(waits[0]).toBeGreaterThanOrEqual(PARKED_BASE_MS * 2 - 1);
    for (let i = 1; i < waits.length; i += 1) expect(waits[i]).toBeGreaterThanOrEqual(waits[i - 1]);
    expect(Math.max(...waits)).toBeLessThanOrEqual(HOUR);
  });

  it("a 4xx on a parked op makes it a permanent block: it is never due again, even ten hours later", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    const op = outbox.list()[0];
    outbox.park(op.key, op.rev, serverError());
    outbox.block(op.key, op.rev, new SyncError("client", "bad row", 400));
    clock.t += 10 * HOUR;
    expect(outbox.due()).toHaveLength(0);
    const after = outbox.list()[0];
    expect(after.status).toBe("blocked");
    expect(after.parked).toBeUndefined();
  });

  it("retryBlocked reopens a parked op at once (due now, not after its park delay)", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    const op = outbox.list()[0];
    outbox.park(op.key, op.rev, serverError());
    expect(outbox.due()).toHaveLength(0);
    expect(outbox.retryBlocked()).toBe(1);
    expect(outbox.due().map((item) => item.key)).toEqual(["entry:p"]);
  });

  it("parkedDelay is jittered within [50 %, 100 %] of its step and capped at 1 h", () => {
    for (let count = 1; count <= 20; count += 1) {
      const exp = Math.min(HOUR, PARKED_BASE_MS * 2 ** (count - 1));
      expect(parkedDelay(count, () => 0)).toBe(Math.round(exp * 0.5));
      expect(parkedDelay(count, () => 0.999999)).toBeLessThanOrEqual(HOUR);
    }
  });

  /* F-1b-doc (new, low): the engine and outbox docs say a parked op is retried "10 min doubling
   * to 1 h". With the documented jitter, the FIRST park delay can be 5 min (random → 0), so the
   * promised 10 min floor is not held. Expected: not due before 10 min. Actual: due at 5 min. */
  it("F-1b-doc (new, low): a freshly parked op is not due before the documented 10 min first delay, even at the minimum jitter", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock, () => 0);
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    const op = outbox.list()[0];
    outbox.park(op.key, op.rev, serverError());
    clock.t += 10 * MIN - 1;
    expect(outbox.due()).toHaveLength(0);
  });
});

/* ================================================================== 4 · F-5a: clock skew in retry times */

describe("S-01F-RETEST · 4. a backwards clock correction cannot freeze retries (F-5a)", () => {
  it("a legitimate pending backoff inside the cap is not shortened: the op is not due early", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock, () => 1 - Number.EPSILON);
    outbox.enqueue({ kind: "entry", payload: entry("e1") });
    const op = outbox.list()[0];
    outbox.recordFailure(op.key, op.rev, new SyncError("server", "boom", 500));
    const due = outbox.list()[0].nextAttemptAt;
    expect(due - T0).toBeGreaterThan(0);
    clock.t = due - 1;
    expect(outbox.due()).toHaveLength(0);
    clock.t = due;
    expect(outbox.due().map((item) => item.key)).toEqual(["entry:e1"]);
  });

  it("the clamp is persisted: a reload after the correction sees the pulled-in time, not the two-day-old one", () => {
    const store = createMemoryStore();
    const clock = { t: T0 + 2 * 24 * HOUR };
    const outbox = makeOutbox(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("e1") });
    const op = outbox.list()[0];
    outbox.recordFailure(op.key, op.rev, serverError());
    clock.t = T0;
    expect(outbox.due()).toHaveLength(0); // the clamp runs here and is written back
    const reloaded = makeOutbox(store, clock).list()[0];
    expect(reloaded.nextAttemptAt - T0).toBeLessThanOrEqual(5 * MIN);
  });

  it("engine: a lastSyncedAt in the future does not stall the throttle: the focus run executes, resets lastSyncedAt, and the next focus inside the window is throttled", async () => {
    const client = stubClient();
    const store = createMemoryStore();
    const clock = { t: T0 };
    const { engine } = engineWith(client, { store, clock });
    store.setItem(
      `mike:sync:state:v1:${OWNER}`,
      JSON.stringify({ version: 1, cursors: {}, dayIds: {}, dayDates: {}, customIds: {}, customClientIds: {}, lastSyncedAt: T0 + 2 * 24 * HOUR, lastFullPullAt: null }),
    );
    const first = await engine.syncNow("focus");
    expect(first.skipped).toBeNull();
    expect(client.pull).toHaveBeenCalled();
    expect(engine.getStatus().lastSyncedAt).toBe(T0);
    clock.t += 1_000;
    const second = await engine.syncNow("focus");
    expect(second.skipped).toBe("throttled");
  });
});

/* ================================================================== 5 · F-2b: unique uids */

describe("S-01F-RETEST · 5. uids are unique (F-2b)", () => {
  it("1,000 ops enqueued across fresh stores and resets never share a uid", () => {
    const uids = new Set<string>();
    const clock = { t: T0 };
    for (let round = 0; round < 10; round += 1) {
      const store = createMemoryStore();
      const outbox = makeOutbox(store, clock);
      for (let i = 0; i < 100; i += 1) {
        const { op } = outbox.enqueue({ kind: "entry", payload: entry(`r${round}-${i}`) });
        expect(op.uid).toBeTruthy();
        uids.add(op.uid as string);
      }
    }
    expect(uids.size).toBe(1_000);
  });

  it("a coalesced edit keeps its uid; completing the superseded rev is a no-op, and the new rev is still pending", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    const first = outbox.enqueue({ kind: "entry", payload: entry("c", { grams: 100 }) }).op;
    const second = outbox.enqueue({ kind: "entry", payload: entry("c", { grams: 300 }) }).op;
    expect(second.uid).toBe(first.uid);
    expect(second.rev).toBeGreaterThan(first.rev);
    expect(outbox.complete(first.key, first.rev)).toBe(false);
    expect(outbox.list()).toHaveLength(1);
    expect(outbox.complete(second.key, second.rev)).toBe(true);
    expect(makeOutbox(store, clock).list()).toHaveLength(0);
  });
});

/* ================================================================== 6 · F-4a / F-4b: moreToPull */

describe("S-01F-RETEST · 6. moreToPull is truthful (F-4a, F-4b)", () => {
  function pagedRows(count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: `row-${i + 1}`, owner_id: OWNER, diary_day_id: "day-1", client_entry_id: `r${i + 1}`,
      food_ref_type: "catalogue", food_ref_id: null, food_name: `Remote ${i + 1}`, food_qualifier: null, food_source: "usda",
      fdc_id: null, catalogue_version: null, per_100g_snapshot: { energy: 10 }, servings_snapshot: null,
      grams: 50, meal: "snacks", added_at: `2026-12-03T09:0${i + 1}:00.000Z`, updated_at: `2026-12-03T09:0${i + 1}:00.000Z`,
      edit_version: 1, deleted_at: null,
    }));
  }
  function pager(rows: ReturnType<typeof pagedRows>) {
    return async (table: string, request: { after?: { updatedAt: string }; from?: string; limit?: number }) => {
      if (table !== "diary_entries") return [] as never;
      const start = request.after ? rows.findIndex((row) => row.updated_at > request.after!.updatedAt) : 0;
      return (start < 0 ? [] : rows.slice(start, start + (request.limit ?? 1))) as never;
    };
  }

  it("a capped pull whose final page is exactly full with nothing behind is NOT reported as more-to-pull, and a 2-page cap with 5 rows is", async () => {
    const exact4 = stubClient();
    exact4.pull.mockImplementation(pager(pagedRows(4)));
    const a = engineWith(exact4, { pageSize: 2, maxPages: 2 }).engine;
    expect((await a.syncNow("manual")).moreToPull).toBe(false);

    const five = stubClient();
    five.pull.mockImplementation(pager(pagedRows(5)));
    const b = engineWith(five, { pageSize: 2, maxPages: 2 }).engine;
    expect((await b.syncNow("manual")).moreToPull).toBe(true);
  });

  it("after the pull reaches the end on a later run, a restart reports moreToPull false (the persisted flag is cleared)", async () => {
    const store = createMemoryStore();
    const client = stubClient();
    client.pull.mockImplementation(pager(pagedRows(5)));
    await engineWith(client, { store, pageSize: 2, maxPages: 2 }).engine.syncNow("manual");
    expect(engineWith(client, { store, pageSize: 2, maxPages: 2 }).engine.getStatus().moreToPull).toBe(true);
    // the rest is pulled by a later run (maxPages large enough to reach the end)
    await engineWith(client, { store, pageSize: 2, maxPages: 5 }).engine.syncNow("manual");
    expect(engineWith(client, { store, pageSize: 2, maxPages: 5 }).engine.getStatus().moreToPull).toBe(false);
  });
});

/* ================================================================== 7 · storage size with a large outbox */

describe("S-01F-RETEST · 7. storage size of a 2000-op outbox (regression)", () => {
  const N = 2000;

  function fill(outbox: ReturnType<typeof makeOutbox>): number {
    let refused = 0;
    for (let i = 0; i < N; i += 1) {
      if (!outbox.enqueue({ kind: "entry", payload: entry(`n${i}`, { name: `Food item number ${i} with a longer name` }) }).durable) refused += 1;
    }
    return refused;
  }

  /* Cost: every enqueue re-reads (JSON.parse) and re-writes (JSON.stringify) the WHOLE queue, so a
   * 2000-op fill is O(n^2) in the outbox itself (profiled: ~83 % of a fill is parse + stringify of
   * ~300 KB bodies; the store fake is ~0.5 %). That is intended behaviour of the production outbox
   * (see the timing test), so the harness avoids repeating identical fills instead of changing it.
   * The healthy fill (unlimited budget, clock T0, same 2000 entries) was run FOUR times before: by
   * the healthy-reload test, by the timing test, and as the "one copy" size probe of F-S1 and F-S2.
   * It is the same deterministic run each time, so it now runs once, lazily, and each test gets a
   * fresh store seeded from its snapshot. The budgeted fills of F-S1 and F-S2 stay as they were:
   * their per-write quota behaviour is the thing under test. */
  let healthyRun: { snapshot: Array<[string, string]>; refused: number; cpuMs: number; oneCopy: number } | null = null;
  function healthy() {
    if (!healthyRun) {
      const { store, map } = budgetStore(Number.MAX_SAFE_INTEGER);
      const started = process.cpuUsage();
      const refused = fill(makeOutbox(store, { t: T0 }));
      const used = process.cpuUsage(started);
      healthyRun = { snapshot: [...map], refused, cpuMs: (used.user + used.system) / 1000, oneCopy: store.getItem(outboxStorageKey(OWNER))!.length };
    }
    return healthyRun;
  }
  /** A fresh unlimited store holding exactly what the shared healthy fill left behind. */
  function healthyStore() {
    const { store, map } = budgetStore(Number.MAX_SAFE_INTEGER);
    for (const [k, v] of healthy().snapshot) map.set(k, v);
    return store;
  }

  it("healthy store: all 2000 ops survive a reload, nothing is refused, and a queue this large keeps NO :prev mirror (R3 budget policy, MIRROR_MAX_CHARS)", () => {
    expect(healthy().refused).toBe(0);
    const store = healthyStore();
    const clock = { t: T0 };
    const key = outboxStorageKey(OWNER);
    expect(store.getItem(key)!.length).toBeGreaterThan(MIRROR_MAX_CHARS);
    expect(store.getItem(`${key}:prev`)).toBeNull(); // round 3: big queues keep one copy (F-S1); small ones are mirrored (tests/sync-outbox.test.ts)
    expect(makeOutbox(store, clock).list()).toHaveLength(N);
  }, 120_000);

  /* F-S2 (new, important): the queue has a knife-edge stall. Once the `:prev` copy and the main
   * copy both fit (2 × body ≤ budget), the next main write needs body_k + body_k+1 ≤ budget. When
   * that fails, persist() falls through to shadow WITHOUT clearing the stale `:prev`, so every
   * later write is refused too: the queue stops reaching storage although one copy would fit.
   * Measured with a budget of 1.5 × one copy (2000 ops): 499 refused, 1,501 survive a reload.
   * Pre-existing: f39270f (round 1, backupCurrent) stalls the same way at 1.5 × its copy. */
  it("F-S2 (new, important): with a budget that holds one copy but not two, all 2000 ops reach storage (no stall, nothing lost on reload)", () => {
    const oneCopy = healthy().oneCopy;

    const { store } = budgetStore(Math.round(oneCopy * 1.5));
    const clock = { t: T0 };
    const refused = fill(makeOutbox(store, clock));
    expect(refused).toBe(0);
    expect(makeOutbox(store, clock).list()).toHaveLength(N);
  }, 120_000);

  it("budget too small for even one copy: the write is refused, status.durable is false, and the op stays visible for this session", () => {
    const { store } = budgetStore(100);
    const clock = { t: T0 };
    const outbox = makeOutbox(store, clock);
    const result = outbox.enqueue({ kind: "entry", payload: entry("big") });
    expect(result.durable).toBe(false);
    expect(outbox.status().durable).toBe(false);
    expect(outbox.list().map((op) => op.key)).toEqual(["entry:big"]);
  });

  /* F-S1 (new, medium, PRE-EXISTING, not a round-2 regression): the outbox keeps two full copies
   * (main + `:prev`) on the origin's shared localStorage quota, so with room for ~2.5 copies a
   * 0.6-copy write under another key (the app's own diary data) is refused. f39270f (round 1,
   * backupCurrent) refuses the same write; round 2 kept the footprint. Expected: the app's write
   * succeeds. Actual: QuotaExceededError. */
  it("F-S1 (new, medium): with a 2000-op queue near quota, the :prev mirror must not make the app's own localStorage write fail", () => {
    const oneCopy = healthy().oneCopy;
    const { store } = budgetStore(Math.round(oneCopy * 2.5));
    fill(makeOutbox(store, { t: T0 }));
    const appWrite = () => store.setItem("mike:diary:v1", "x".repeat(Math.round(oneCopy * 0.6)));
    expect(appWrite).not.toThrow();
  }, 120_000);

  it("timing: 2000 enqueues on a healthy store finish within 30 s (each write re-reads and re-writes the whole queue)", () => {
    // The reading comes from the shared healthy fill (see healthy() above), so this test does not repeat it.
    // The fill is fully synchronous (no I/O, no timers): its CPU time equals its wall time on an idle machine.
    // CPU time is used instead of Date.now() because wall time also counts every moment this process waits
    // for a core while other suites run. Under load the wall-clock version of this bound failed (79 s for a
    // fill that needs about 5 s of CPU). A real slowdown (e.g. O(n^3)) still trips the CPU bound.
    const elapsed = healthy().cpuMs;
    expect(elapsed).toBeLessThan(30_000);
  }, 120_000);
});
