import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TIMEOUT_MS,
  SyncError,
  backoffDelay,
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncClient,
  createSyncEngine,
  createSyncStateStore,
  outboxStorageKey,
  type KeyValueStore,
  type SyncClient,
  type SyncEntry,
} from "../src/lib/sync";

/* S-01F independent verification (ticket S-01F-TEST, tester = not the author).
 * Attacks the four S-01F defects in commit 234a321 plus the edges the ticket names
 * (clock skew in backoff, quota on the :done / :prev keys, :done growth).
 * Not covered by the author's tests on purpose. No network: stub SyncClient or a
 * fetch double only.
 *
 * Round 2 (S-01F-R2): every finding F-1a..F-5a is fixed, so each former `it.fails` is now a plain `it`
 * with its assertion unchanged (the F-1a test only passes a short `credentialsTimeoutMs` to the engine). */

const OWNER = "11111111-1111-4111-8111-111111111111";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const MIN = 60_000;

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

const DAY_ROW = { id: "day-1", owner_id: OWNER, local_date: "2026-12-01", timezone: "UTC", completed_at: null, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z" };

/** A full remote diary_entries row, as the pull returns it. */
function remoteRow(i: number) {
  return {
    id: `row-${i}`, owner_id: OWNER, diary_day_id: "day-1", client_entry_id: `r${i}`,
    food_ref_type: "catalogue", food_ref_id: null, food_name: `Remote ${i}`, food_qualifier: null, food_source: "usda",
    fdc_id: null, catalogue_version: null, per_100g_snapshot: { energy: 10 }, servings_snapshot: null,
    grams: 50, meal: "snacks", added_at: `2026-12-03T09:0${i}:00.000Z`, updated_at: `2026-12-03T09:0${i}:00.000Z`,
    edit_version: 1, deleted_at: null,
  };
}

/** Pages the five remote rows like PostgREST: `after` is exclusive, `from` inclusive (overlap 0). */
function pagedPull(rows: ReturnType<typeof remoteRow>[]) {
  return async (table: string, request: { after?: { updatedAt: string }; from?: string }) => {
    if (table !== "diary_entries") return [] as never;
    const start = request.after
      ? rows.findIndex((row) => row.updated_at > request.after!.updatedAt)
      : request.from
        ? rows.findIndex((row) => row.updated_at >= request.from!)
        : 0;
    return (start < 0 ? [] : rows.slice(start, start + (request as { limit?: number }).limit!)) as never;
  };
}

/** Store whose writes to matching keys can be made to throw (quota / blocked storage). */
function quotaStore(inner = createMemoryStore()) {
  const control = { failKeys: null as RegExp | null };
  const store: KeyValueStore & { inner: typeof inner } = {
    inner,
    getItem: (key) => inner.getItem(key),
    setItem: (key, value) => {
      if (control.failKeys?.test(key)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
  };
  return { store, control };
}

/** Stub engine client. `insertEntry` behaviour is set per test; the pull returns no rows by default. */
function stubClient() {
  const inserted: string[] = [];
  const client = {
    ensureDay: vi.fn(async (date: string) => ({ id: "day-1", owner_id: OWNER, local_date: date, timezone: "UTC", completed_at: null, updated_at: "1970-01-01T00:00:00.000Z" })),
    getDaysByIds: vi.fn(async () => [DAY_ROW]),
    getDay: vi.fn(async () => null),
    patchDay: vi.fn(async () => null),
    insertCustomFood: vi.fn(async () => null),
    patchCustomFood: vi.fn(async () => null),
    getCustomFood: vi.fn(async () => null),
    getCustomFoodsByIds: vi.fn(async () => []),
    insertEntry: vi.fn(async (row: { client_entry_id: string }) => {
      inserted.push(row.client_entry_id);
      return row as never;
    }),
    patchEntry: vi.fn(async () => null),
    getEntry: vi.fn(async () => null),
    pull: vi.fn(async () => []),
    getMigration: vi.fn(async () => null),
    insertMigration: vi.fn(async () => null),
    completeMigration: vi.fn(async () => ({}) as never),
  };
  return Object.assign(client, { inserted }) as typeof client & { inserted: string[] } & SyncClient;
}

function engineWith(
  client: ReturnType<typeof stubClient>,
  options: { store?: KeyValueStore; fallback?: KeyValueStore; clock?: { t: number }; pageSize?: number; maxPages?: number; maxAttempts?: number; getCredentials?: () => Promise<unknown>; credentialsTimeoutMs?: number } = {},
) {
  const store = options.store ?? createMemoryStore();
  const clock = options.clock ?? { t: T0 };
  const now = () => clock.t;
  const engine = createSyncEngine({
    ownerId: OWNER,
    client,
    outbox: createOutbox({ ownerId: OWNER, store, fallback: options.fallback, now, random: () => 0.5 }),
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

const serverError = () => new SyncError("server", "The sync service failed on this change.", 500, "XX000");

/* ================================================================== F-1: 5xx isolation */

describe("S-01F-TEST · 5xx: queue and pull keep moving", () => {
  it("every push 5xx-ing (pull healthy): the pull still runs, untried ops are pushed in the same run, and each failed op is parked with a future attempt time", async () => {
    const client = stubClient();
    client.insertEntry.mockRejectedValue(serverError());
    const { engine, store, clock } = engineWith(client);
    for (const id of ["a", "b", "c", "d", "e", "f"]) engine.enqueueEntry(entry(id));

    const run = await engine.syncNow("manual");
    expect(client.pull).toHaveBeenCalled(); // the pull is the outage probe and still runs
    expect(run.error?.kind).toBe("server");
    expect(run.blocked).toBe(0);
    // 3 back-to-back 5xx stop the first pass; the untried three are attempted once after the pull
    expect(client.insertEntry).toHaveBeenCalledTimes(6);
    const queued = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 }).list();
    expect(queued).toHaveLength(6);
    for (const op of queued) {
      expect(op.attempts).toBe(1);
      expect(op.nextAttemptAt).toBeGreaterThan(clock.t);
    }
  });

  it("a healthy op queued behind a poisoned one lands in the same run, and the poisoned one retries after its backoff, not on the next tick", async () => {
    const client = stubClient();
    client.insertEntry.mockImplementation(async (row: { client_entry_id: string }) => {
      if (row.client_entry_id === "bad") throw serverError();
      client.inserted.push(row.client_entry_id);
      return row as never;
    });
    const { engine, clock } = engineWith(client);
    engine.enqueueEntry(entry("bad"));
    engine.enqueueEntry(entry("good"));

    const run = await engine.syncNow("manual");
    expect(client.inserted).toEqual(["good"]);
    expect(run.pushed).toBe(1);

    // an interval tick 1 s later must NOT hammer the bad op: it is not due yet
    clock.t += 1_000;
    client.insertEntry.mockClear();
    await engine.syncNow("interval");
    expect(client.insertEntry).not.toHaveBeenCalled();

    // after its backoff (capped at 5 min) it is retried on an interval tick
    client.insertEntry.mockImplementation(async (row: { client_entry_id: string }) => {
      client.inserted.push(row.client_entry_id);
      return row as never;
    });
    clock.t += 5 * MIN + 1;
    await engine.syncNow("interval");
    expect(client.inserted).toEqual(["good", "bad"]);
    expect(engine.getStatus()).toMatchObject({ pending: 0, blocked: 0 });
  });

  it("a 5xx op whose pull worked is parked after maxAttempts (visible as blocked) and retryBlocked reopens it once the server heals (documented design)", async () => {
    const client = stubClient();
    client.insertEntry.mockRejectedValue(serverError());
    const { engine, clock } = engineWith(client, { maxAttempts: 2 });
    engine.enqueueEntry(entry("bad"));
    for (let run = 0; run < 3; run += 1) {
      clock.t += 6 * MIN;
      await engine.syncNow("manual");
    }
    expect(engine.getStatus()).toMatchObject({ blocked: 1, pending: 0 });
    client.insertEntry.mockImplementation(async (row: { client_entry_id: string }) => {
      client.inserted.push(row.client_entry_id);
      return row as never;
    });
    expect(engine.retryBlocked()).toBe(1);
    const healed = await engine.syncNow("manual");
    expect(healed.pushed).toBe(1);
    expect(engine.getStatus()).toMatchObject({ pending: 0, blocked: 0 });
  });

  /* F-1b (open, medium): the ticket says a 5xx op is "retried later". Once parked by
   * parkIsolated (pull healthy, maxAttempts reached) nothing reopens it on a later
   * interval/manual run; only the user's retryBlocked does. */
  it("F-1b (open, medium): a 5xx op parked after maxAttempts is retried by a later run once the server heals, without retryBlocked", async () => {
    const client = stubClient();
    client.insertEntry.mockRejectedValue(serverError());
    const { engine, clock } = engineWith(client, { maxAttempts: 2 });
    engine.enqueueEntry(entry("bad"));
    for (let run = 0; run < 3; run += 1) {
      clock.t += 6 * MIN;
      await engine.syncNow("manual");
    }
    client.insertEntry.mockImplementation(async (row: { client_entry_id: string }) => {
      client.inserted.push(row.client_entry_id);
      return row as never;
    });
    clock.t += 6 * MIN;
    await engine.syncNow("interval");
    expect(client.inserted).toEqual(["bad"]);
  });

  it("backoff is jittered inside [50 %, 100 %] of the exponential step, and capped at 5 minutes for any attempt count", () => {
    for (let attempts = 1; attempts <= 40; attempts += 1) {
      const exp = Math.min(5 * MIN, 2_000 * 2 ** Math.max(0, attempts - 1));
      expect(backoffDelay(attempts, () => 0)).toBe(Math.round(exp * 0.5));
      expect(backoffDelay(attempts, () => 0.999999)).toBeLessThanOrEqual(exp);
      expect(backoffDelay(attempts, () => 0.999999)).toBeLessThanOrEqual(5 * MIN);
    }
    expect(backoffDelay(10_000, () => 0.999)).toBeLessThanOrEqual(5 * MIN);
  });

  it("a network outage over many runs never parks food, and the first interval run after connectivity returns lands it", async () => {
    const client = stubClient();
    client.insertEntry.mockRejectedValue(new SyncError("network", "Couldn’t reach the sync service."));
    const { engine, clock } = engineWith(client);
    engine.enqueueEntry(entry("e1"));
    for (let run = 0; run < 12; run += 1) {
      clock.t += MIN;
      const result = await engine.syncNow("interval");
      expect(result.error?.kind).toBe("network");
    }
    expect(engine.getStatus()).toMatchObject({ blocked: 0, pending: 1, phase: "offline" });

    client.insertEntry.mockImplementation(async (row: { client_entry_id: string }) => {
      client.inserted.push(row.client_entry_id);
      return row as never;
    });
    clock.t += 5 * MIN + 1; // at most one capped backoff to wait out
    const back = await engine.syncNow("interval");
    expect(back.error).toBeNull();
    expect(client.inserted).toEqual(["e1"]);
  });

  /* F-1a (open): credentials are awaited before the request timer starts. */
  it("F-1a (open, important): a getCredentials that never resolves cannot hold the run forever (syncNow settles within the bound)", async () => {
    const client = stubClient();
    const { engine } = engineWith(client, { getCredentials: () => new Promise(() => undefined), credentialsTimeoutMs: 50 });
    engine.enqueueEntry(entry("e1"));
    const outcome = await Promise.race([engine.syncNow("manual").then(() => "settled"), new Promise((resolve) => setTimeout(() => resolve("hung"), 300))]);
    expect(outcome).toBe("settled");
  });
});

/* ================================================================== F-2: confirmed ops never resurrect */

describe("S-01F-TEST · confirmed ops never come back", () => {
  it("two stores: a confirmed op is gone after the newest copy is damaged; a still-pending op survives", () => {
    const primary = createMemoryStore();
    const fallback = createMemoryStore();
    const clock = { t: T0 };
    const make = () => createOutbox({ ownerId: OWNER, store: primary, fallback, now: () => clock.t, random: () => 0.5 });
    const outbox = make();
    outbox.enqueue({ kind: "entry", payload: entry("e1") });
    outbox.enqueue({ kind: "entry", payload: entry("e2") });
    const e1 = outbox.list().find((op) => op.key === "entry:e1")!;
    expect(outbox.complete(e1.key, e1.rev)).toBe(true);

    primary.setItem(outboxStorageKey(OWNER), "{not json");
    const reloaded = make().list().map((op) => op.key);
    expect(reloaded).not.toContain("entry:e1");
    expect(reloaded).toContain("entry:e2");
  });

  /* F-2a (open): the ledger write is best effort and not retried. A quota failure on the
   * :done key while the queue itself persists leaves the ledger without the confirmation;
   * then a damaged newest copy falls back to the :prev backup, which still lists the op. */
  it("F-2a (open, important): a quota failure on the :done ledger write cannot re-send a confirmed op when the newest copy is later damaged", () => {
    const { store, control } = quotaStore();
    const clock = { t: T0 };
    const make = () => createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 });
    const outbox = make();
    outbox.enqueue({ kind: "entry", payload: entry("e1") });
    const e1 = outbox.list()[0];
    control.failKeys = /:done$/;
    expect(outbox.complete(e1.key, e1.rev)).toBe(true); // the queue write itself succeeded
    control.failKeys = null;

    store.inner.setItem(outboxStorageKey(OWNER), "{damaged"); // the newest copy is now unreadable
    expect(make().list().map((op) => op.key)).not.toContain("entry:e1");
  });

  it("a NEW op under the same key after confirmation is sent exactly once (healthy store)", async () => {
    const client = stubClient();
    const clock = { t: T0 };
    const { engine } = engineWith(client, { clock });
    engine.enqueueEntry(entry("e1", { grams: 100 }));
    await engine.syncNow("manual");
    expect(client.inserted).toEqual(["e1"]);
    engine.enqueueEntry(entry("e1", { grams: 250 })); // a fresh edit after the confirm
    clock.t += MIN;
    await engine.syncNow("manual");
    await engine.syncNow("manual");
    expect(client.inserted).toEqual(["e1", "e1"]);
    expect(engine.getStatus()).toMatchObject({ pending: 0, blocked: 0 });
  });

  /* F-2c (open, medium): the newest generation is the ONLY copy of a write that has not been
   * backed up yet. If it is damaged (storage corruption), a NEW op enqueued in it is lost,
   * not re-sent: the :prev backup holds only the generation before, and the mirror copy is
   * only refreshed when the other store already held one. The report calls the loss of the
   * newest generation an accepted trade-off; this test keeps it visible. */
  it("F-2c (open, medium): a NEW op under a confirmed key is still queued once when the newest copy is damaged (no mirror store)", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const make = () => createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 });
    const first = make();
    first.enqueue({ kind: "entry", payload: entry("e1", { grams: 100 }) });
    const old = first.list()[0];
    first.complete(old.key, old.rev);
    make().enqueue({ kind: "entry", payload: entry("e1", { grams: 250 }) });
    store.setItem(outboxStorageKey(OWNER), "{damaged");
    const ops = make().list().filter((op) => op.key === "entry:e1");
    expect(ops).toHaveLength(1);
    expect(ops[0].payload.grams).toBe(250);
  });

  /* F-2b (open, low): uid is derived from the generation counter. If every copy of the
   * queue is lost but the ledger survives, a fresh op can reuse uid "1" and rev 1, which the
   * ledger still lists as confirmed, so the NEW op is silently dropped. */
  it("F-2b (open, low): a new op is not silently dropped when the queue copies are gone but the :done ledger survives", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const make = () => createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 });
    const first = make();
    first.enqueue({ kind: "entry", payload: entry("e1") });
    const old = first.list()[0];
    first.complete(old.key, old.rev);
    const base = outboxStorageKey(OWNER);
    store.removeItem(base);
    store.removeItem(`${base}:prev`);
    make().enqueue({ kind: "entry", payload: entry("e1", { grams: 5 }) });
    expect(make().list().map((op) => op.key)).toContain("entry:e1");
  });

  it("the :done ledger is pruned: after 600 confirmations it holds at most 500 entries, and the newest confirmed op is still not re-sent", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 });
    for (let i = 0; i < 600; i += 1) {
      outbox.enqueue({ kind: "entry", payload: entry(`n${i}`) });
      const op = outbox.list().find((candidate) => candidate.key === `entry:n${i}`)!;
      outbox.complete(op.key, op.rev);
    }
    const ledger = JSON.parse(store.getItem(`${outboxStorageKey(OWNER)}:done`) ?? "[]") as unknown[];
    expect(ledger.length).toBeLessThanOrEqual(500);
    expect(ledger.length).toBeGreaterThan(0);
    // confirmed ops are not queued again after a reload; a fresh op under a confirmed key is
    const reloaded = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 });
    expect(reloaded.list()).toHaveLength(0);
    reloaded.enqueue({ kind: "entry", payload: entry("n599", { grams: 7 }) });
    expect(createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 }).list().map((op) => op.key)).toEqual(["entry:n599"]);
  });
});

/* ================================================================== F-3: header wait bound */

describe("S-01F-TEST · client request bound", () => {
  it("the default bound is 15 s: a silent connection is still pending at 14.999 s and rejected as a retryable timeout at 15 s", async () => {
    vi.useFakeTimers();
    try {
      const client = createSyncClient({
        baseUrl: "https://sync-test.invalid", anonKey: "anon", ownerId: OWNER,
        getCredentials: async () => ({ userId: OWNER, accessToken: "token-x" }),
        fetchImpl: (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch,
      });
      expect(DEFAULT_TIMEOUT_MS).toBe(15_000);
      const outcome = client.getDay("2026-12-01").then(() => "ok", (error: unknown) => error);
      await vi.advanceTimersByTimeAsync(14_999);
      let settled = false;
      void outcome.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const error = await outcome;
      expect(error).toMatchObject({ kind: "timeout", retryable: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a request that answers promptly leaves no timer behind (the bound is cleared)", async () => {
    vi.useFakeTimers();
    try {
      const client = createSyncClient({
        baseUrl: "https://sync-test.invalid", anonKey: "anon", ownerId: OWNER,
        getCredentials: async () => ({ userId: OWNER, accessToken: "token-x" }),
        fetchImpl: (async () => new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch,
      });
      await expect(client.getDay("2026-12-01")).resolves.toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  /* F-3a (open, important): the bound starts after credentials resolve. */
  it("F-3a (open, important): a getCredentials that never resolves is bounded by the request timeout (rejects as timeout, not hangs)", async () => {
    const client = createSyncClient({
      baseUrl: "https://sync-test.invalid", anonKey: "anon", ownerId: OWNER, timeoutMs: 20,
      getCredentials: () => new Promise(() => undefined),
      fetchImpl: (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch,
    });
    const outcome = await Promise.race([
      client.getDay("2026-12-01").then(() => "settled", (error: unknown) => (error as SyncError).kind),
      new Promise((resolve) => setTimeout(() => resolve("hung"), 300)),
    ]);
    expect(outcome).toBe("timeout");
  });
});

/* ================================================================== F-4: maxPages cap */

describe("S-01F-TEST · maxPages cap is never 'synced'", () => {
  it("a capped run with pending ops: ops are pushed, status is not synced, lastSyncedAt stays null, and the next run resumes past the cap", async () => {
    const client = stubClient();
    client.pull.mockImplementation(pagedPull([1, 2, 3, 4, 5].map(remoteRow)));
    const { engine } = engineWith(client, { pageSize: 2, maxPages: 2 });
    engine.enqueueEntry(entry("local-1"));

    const first = await engine.syncNow("manual");
    expect(first.error).toBeNull();
    expect(first.pushed).toBe(1);
    expect(first.moreToPull).toBe(true);
    expect(engine.getStatus()).toMatchObject({ moreToPull: true, lastSyncedAt: null, pending: 0 });

    const callsBefore = client.pull.mock.calls.length;
    await engine.syncNow("manual");
    expect(client.pull.mock.calls.length).toBeGreaterThan(callsBefore);
    const resumed = client.pull.mock.calls.find(([table, req]) => table === "diary_entries" && (req as { from?: string }).from) as [string, { from?: string }] | undefined;
    expect(resumed?.[1].from).toBe("2026-12-03T09:04:00.000Z"); // resumed from the saved cursor (rows 1-4 done), not from the top
    expect(engine.getStatus().moreToPull).toBe(false);
    expect(engine.getStatus().lastSyncedAt).not.toBeNull();
  });

  /* F-4a (open, low): a page that is exactly full at the cap, with nothing left, is still
   * reported as "more to pull" until one further run finds it empty. */
  it("F-4a (open, low): a pull whose capped final page leaves nothing remaining is reported as synced in the same run", async () => {
    const client = stubClient();
    client.pull.mockImplementation(pagedPull([1, 2].map(remoteRow)));
    const { engine } = engineWith(client, { pageSize: 2, maxPages: 1 });
    const run = await engine.syncNow("manual");
    expect(run.moreToPull).toBe(false);
    expect(engine.getStatus().lastSyncedAt).not.toBeNull();
  });

  /* F-4b (open, low): moreToPull lives only in memory. After the app restarts with rows still
   * behind the saved cursor, the status forgets it and the UI can no longer say so. */
  it("F-4b (open, low): moreToPull survives an engine restart while the saved cursor shows rows still to pull", async () => {
    const store = createMemoryStore();
    const client = stubClient();
    client.pull.mockImplementation(pagedPull([1, 2, 3, 4, 5].map(remoteRow)));
    await engineWith(client, { store, pageSize: 2, maxPages: 2 }).engine.syncNow("manual");
    const restarted = engineWith(client, { store, pageSize: 2, maxPages: 2 }).engine;
    expect(restarted.getStatus().moreToPull).toBe(true);
  });
});

/* ================================================================== F-5: clock skew in backoff */

describe("S-01F-TEST · clock skew cannot freeze a retry", () => {
  /* F-5a (open, medium): nextAttemptAt is an absolute time written from the device clock.
   * If the clock was ahead when the op failed and is then corrected backwards, the op waits
   * out the whole skew (here two days) instead of the 5-minute backoff cap. */
  it("F-5a (open, medium): after the device clock is corrected backwards, a failed op is due again within the 5-minute cap", () => {
    const store = createMemoryStore();
    const clock = { t: T0 + 2 * 24 * 60 * MIN }; // device clock two days fast
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 });
    outbox.enqueue({ kind: "entry", payload: entry("e1") });
    const op = outbox.list()[0];
    outbox.recordFailure(op.key, op.rev, new SyncError("server", "boom", 500));
    clock.t = T0; // NTP corrects the clock back
    expect(outbox.due()).toHaveLength(0);
    clock.t = T0 + 5 * MIN + 1;
    expect(outbox.due().map((item) => item.key)).toContain("entry:e1");
  });
});
