import { describe, expect, it, vi } from "vitest";
import {
  GUEST_MARKER_KEY,
  MIRROR_MAX_CHARS,
  PARKED_BASE_MS,
  SyncError,
  backoffDelay,
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncEngine,
  createSyncStateStore,
  createWebLock,
  editEntry,
  ensureGuestMarker,
  outboxStorageKey,
  readGuestMarker,
  writeGuestMarker,
  type KeyValueStore,
  type RemoteBatch,
  type SyncClient,
  type SyncEntry,
} from "../src/lib/sync";

/* S-01 outbox, retry/backoff, lock and storage-failure behaviour. No network:
 * the engine tests use a stub SyncClient. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");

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

/** A store whose writes can be made to fail, like a full or blocked localStorage. */
function flakyStore(inner = createMemoryStore()) {
  const control = { failWrites: false, failKeys: null as RegExp | null };
  const store: KeyValueStore & { inner: ReturnType<typeof createMemoryStore>; control: typeof control } = {
    inner,
    control,
    getItem: (key) => inner.getItem(key),
    setItem: (key, value) => {
      if (control.failWrites && (!control.failKeys || control.failKeys.test(key))) {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      }
      inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
  };
  return store;
}

/** Every quarantined copy in a store (their keys are content-addressed). */
function corruptCopies(store: { dump(): Record<string, string> }): string[] {
  return Object.entries(store.dump())
    .filter(([key]) => key.includes(":corrupt:"))
    .map(([, value]) => value);
}

/* ================================================================== outbox */

describe("outbox: owner scoped and durable", () => {
  it("is scoped per owner: one account never sees, pushes or clears another's queue", () => {
    const store = createMemoryStore();
    const a = createOutbox({ ownerId: OWNER, store });
    const b = createOutbox({ ownerId: OTHER, store });
    a.enqueue({ kind: "entry", payload: entry("a1") });
    expect(b.list()).toHaveLength(0);
    b.enqueue({ kind: "entry", payload: entry("b1") });
    expect(a.list().map((op) => op.key)).toEqual(["entry:a1"]);
    expect(outboxStorageKey(OWNER)).toContain(OWNER);
    expect(outboxStorageKey(OWNER)).not.toBe(outboxStorageKey(OTHER));

    // even if a payload for another owner is copied under this owner's key, it is ignored
    store.setItem(outboxStorageKey(OWNER), store.getItem(outboxStorageKey(OTHER))!);
    expect(createOutbox({ ownerId: OWNER, store }).list()).toHaveLength(0);
  });

  it("survives a reload and keeps FIFO order", () => {
    const store = createMemoryStore();
    const first = createOutbox({ ownerId: OWNER, store });
    first.enqueue({ kind: "entry", payload: entry("e1") });
    first.enqueue({ kind: "custom_food", payload: { clientId: "cf", name: "x", servingGrams: 1, servingLabel: "1", perServing: {}, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", editVersion: 1, deletedAt: null } });
    first.enqueue({ kind: "entry", payload: entry("e2") });
    const reloaded = createOutbox({ ownerId: OWNER, store });
    expect(reloaded.list().map((op) => op.key)).toEqual(["entry:e1", "custom_food:cf", "entry:e2"]);
  });

  it("coalesces a key to its newest state, bumps rev, and never lets an older edit replace a newer one", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const v1 = entry("e1");
    const v2 = editEntry(v1, { grams: 200 }, T0);
    const v3 = editEntry(v2, { grams: 300 }, T0 + 1);
    outbox.enqueue({ kind: "entry", payload: v1 });
    outbox.enqueue({ kind: "entry", payload: v3 });
    const stale = outbox.enqueue({ kind: "entry", payload: v2 }); // out-of-order caller
    expect(outbox.list()).toHaveLength(1);
    const op = outbox.list()[0];
    expect(op.kind === "entry" && op.payload.editVersion).toBe(3);
    expect(stale.op.rev).toBe(3);
  });

  it("an in-flight push cannot delete a newer op that replaced it meanwhile (rev guard)", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const v1 = entry("e1");
    const inflight = outbox.enqueue({ kind: "entry", payload: v1 }).op;
    outbox.enqueue({ kind: "entry", payload: editEntry(v1, { grams: 999 }, T0) }); // user edits while push is in flight
    expect(outbox.complete(inflight.key, inflight.rev)).toBe(false);
    expect(outbox.list()).toHaveLength(1);
    expect(outbox.list()[0].payload).toMatchObject({ grams: 999 });
  });

  it("two tabs doing read-modify-write do not clobber each other", () => {
    const store = createMemoryStore();
    const tabA = createOutbox({ ownerId: OWNER, store });
    const tabB = createOutbox({ ownerId: OWNER, store });
    tabA.enqueue({ kind: "entry", payload: entry("a") });
    tabB.enqueue({ kind: "entry", payload: entry("b") });
    const a = tabA.list().find((op) => op.key === "entry:a")!;
    tabA.complete(a.key, a.rev);
    expect(tabB.list().map((op) => op.key)).toEqual(["entry:b"]);
    tabA.enqueue({ kind: "entry", payload: entry("c") });
    expect(tabB.list().map((op) => op.key).sort()).toEqual(["entry:b", "entry:c"]);
  });

  it("quarantines a corrupt payload instead of crashing or deleting it", () => {
    const store = createMemoryStore();
    store.setItem(outboxStorageKey(OWNER), "{not json");
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => 42 });
    expect(outbox.list()).toEqual([]);
    expect(corruptCopies(store)).toEqual(["{not json"]);
    outbox.enqueue({ kind: "entry", payload: entry("e1") }); // and the queue works again
    expect(outbox.list()).toHaveLength(1);
  });

  /** A persisted queue where one record is damaged and one is fine. */
  function mixedQueue() {
    const seed = createMemoryStore();
    const writer = createOutbox({ ownerId: OWNER, store: seed, now: () => T0 });
    writer.enqueue({ kind: "entry", payload: entry("good") });
    const parsed = JSON.parse(seed.getItem(outboxStorageKey(OWNER))!);
    parsed.ops.push({ key: "entry:bad", ownerId: OWNER, kind: "entry" }); // no payload
    parsed.ops.push("garbage", null);
    return { raw: JSON.stringify(parsed) };
  }

  it("quarantines the raw payload before a later write replaces a mixed valid/malformed queue", () => {
    const { raw } = mixedQueue();
    const store = createMemoryStore();
    store.setItem(outboxStorageKey(OWNER), raw);
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => 77 });
    expect(outbox.list().map((op) => op.key)).toEqual(["entry:good"]); // valid op preserved
    outbox.enqueue({ kind: "entry", payload: entry("new") }); // persist rewrites the key
    const rewritten = JSON.parse(store.getItem(outboxStorageKey(OWNER))!);
    expect(rewritten.ops.map((op: { key: string }) => op.key)).toEqual(["entry:good", "entry:new"]);
    expect(corruptCopies(store)).toEqual([raw]); // the malformed record survives verbatim, exactly once
  });

  it("when quarantine storage fails, the damaged payload is never overwritten and valid ops stay queued", () => {
    const { raw } = mixedQueue();
    const inner = createMemoryStore();
    inner.setItem(outboxStorageKey(OWNER), raw);
    const store = flakyStore(inner);
    store.control.failWrites = true;
    store.control.failKeys = /:corrupt:/;
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => 5 });
    const result = outbox.enqueue({ kind: "entry", payload: entry("new") });
    expect(outbox.list().map((op) => op.key).sort()).toEqual(["entry:good", "entry:new"]);
    expect(result.durable).toBe(false); // truthfully reported: only the memory shadow holds the new op
    expect(inner.getItem(outboxStorageKey(OWNER))).toBe(raw); // damaged raw untouched on disk
    // Once quarantine storage works, the copy is made and the queue persists normally.
    store.control.failWrites = false;
    outbox.enqueue({ kind: "entry", payload: entry("later") });
    expect(corruptCopies(inner)).toEqual([raw]);
    const stored = JSON.parse(inner.getItem(outboxStorageKey(OWNER))!);
    expect(stored.ops.map((op: { key: string }) => op.key).sort()).toEqual(["entry:good", "entry:later", "entry:new"]);
    expect(outbox.status().durable).toBe(true);
  });

  it("a corrupt payload that cannot be quarantined is not overwritten either", () => {
    const inner = createMemoryStore();
    inner.setItem(outboxStorageKey(OWNER), "{not json");
    const store = flakyStore(inner);
    store.control.failWrites = true;
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => 9 });
    const result = outbox.enqueue({ kind: "entry", payload: entry("e1") });
    expect(result.durable).toBe(false);
    expect(outbox.list()).toHaveLength(1);
    expect(inner.getItem(outboxStorageKey(OWNER))).toBe("{not json");
  });
});

describe("outbox: stale fallback and quarantine copies (round-3 review)", () => {
  /** A store that can be told to refuse both writes and removals, like a locked-up sessionStorage. */
  function stubbornStore() {
    const inner = createMemoryStore();
    const control = { stuck: false };
    const store: KeyValueStore & { inner: typeof inner; control: typeof control } = {
      inner,
      control,
      getItem: (key) => inner.getItem(key),
      setItem: (key, value) => {
        if (control.stuck) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        inner.setItem(key, value);
      },
      removeItem: (key) => {
        if (control.stuck) throw new DOMException("denied", "SecurityError");
        inner.removeItem(key);
      },
    };
    return store;
  }

  it("a stale fallback copy that cannot be cleared never resurrects confirmed ops after a reload", () => {
    const primary = flakyStore();
    const fallback = stubbornStore();
    const outbox = createOutbox({ ownerId: OWNER, store: primary, fallback });
    primary.control.failWrites = true;
    outbox.enqueue({ kind: "entry", payload: entry("e1") }); // only the fallback has it
    expect(JSON.parse(fallback.getItem(outboxStorageKey(OWNER))!).ops).toHaveLength(1);

    primary.control.failWrites = false;
    fallback.control.stuck = true; // from now on the fallback can neither be rewritten nor cleared
    outbox.enqueue({ kind: "entry", payload: entry("e2") }); // primary recovers
    const e1 = outbox.list().find((op) => op.key === "entry:e1")!;
    expect(outbox.complete(e1.key, e1.rev)).toBe(true); // e1 was confirmed by the server

    expect(JSON.parse(fallback.getItem(outboxStorageKey(OWNER))!).ops.map((op: { key: string }) => op.key)).toEqual(["entry:e1"]); // still stale on disk
    const reloaded = createOutbox({ ownerId: OWNER, store: primary, fallback });
    expect(reloaded.list().map((op) => op.key)).toEqual(["entry:e2"]); // confirmed e1 stays gone
    expect(reloaded.status()).toMatchObject({ pending: 1, durable: true });
  });

  it("when the fallback can be written it is mirrored or cleared once the primary works again", () => {
    const primary = flakyStore();
    const fallback = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store: primary, fallback });
    primary.control.failWrites = true;
    outbox.enqueue({ kind: "entry", payload: entry("e1") });
    primary.control.failWrites = false;
    const e1 = outbox.list()[0];
    outbox.complete(e1.key, e1.rev);
    expect(JSON.parse(fallback.getItem(outboxStorageKey(OWNER))!).ops).toEqual([]); // mirrored: no stale op left
    expect(createOutbox({ ownerId: OWNER, store: primary, fallback }).list()).toEqual([]);
  });

  it("a stale PRIMARY (unwritable, still readable) does not resurrect ops that moved on in the fallback", () => {
    const primary = flakyStore();
    const fallback = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store: primary, fallback });
    outbox.enqueue({ kind: "entry", payload: entry("e1") }); // primary holds e1
    primary.control.failWrites = true;
    const e1 = outbox.list()[0];
    outbox.complete(e1.key, e1.rev); // primary rejects: fallback now holds the empty queue
    const reloaded = createOutbox({ ownerId: OWNER, store: primary, fallback });
    expect(reloaded.list()).toEqual([]);
  });

  it("the same damaged payload is quarantined once across restarts, never once per load", () => {
    const store = createMemoryStore();
    store.setItem(outboxStorageKey(OWNER), "{not json");
    for (let boot = 0; boot < 4; boot += 1) {
      const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0 + boot * 1000 });
      outbox.list();
      outbox.status();
    }
    expect(corruptCopies(store)).toEqual(["{not json"]);
  });

  it("two different damaged payloads under a frozen clock keep BOTH copies (no overwrite)", () => {
    const store = createMemoryStore();
    const frozen = () => 100;
    store.setItem(outboxStorageKey(OWNER), "{first damage");
    createOutbox({ ownerId: OWNER, store, now: frozen }).list();
    store.setItem(outboxStorageKey(OWNER), "{second damage");
    createOutbox({ ownerId: OWNER, store, now: frozen }).list();
    expect(corruptCopies(store).sort()).toEqual(["{first damage", "{second damage"]);
  });

  it("a failed quarantine does not leave an earlier copy overwritten, and succeeds later without duplicating", () => {
    const inner = createMemoryStore();
    const store = flakyStore(inner);
    inner.setItem(outboxStorageKey(OWNER), "{broken-a");
    createOutbox({ ownerId: OWNER, store, now: () => 7 }).list(); // copy A made
    inner.setItem(outboxStorageKey(OWNER), "{broken-b");
    store.control.failWrites = true;
    store.control.failKeys = /:corrupt:/;
    const blocked = createOutbox({ ownerId: OWNER, store, now: () => 7 });
    expect(blocked.enqueue({ kind: "entry", payload: entry("x") }).durable).toBe(false);
    expect(inner.getItem(outboxStorageKey(OWNER))).toBe("{broken-b"); // protected
    expect(corruptCopies(inner)).toEqual(["{broken-a"]); // copy A intact
    store.control.failWrites = false;
    blocked.enqueue({ kind: "entry", payload: entry("y") });
    expect(corruptCopies(inner).sort()).toEqual(["{broken-a", "{broken-b"]);
  });
});

describe("outbox: backoff and failure handling", () => {
  it("backs off exponentially with jitter, capped", () => {
    const mid = () => 0.5;
    const delays = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20].map((n) => backoffDelay(n, mid));
    expect(delays[0]).toBe(1500); // 2000 * (0.5 + 0.5*0.5)
    for (let i = 1; i < 9; i += 1) expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1]);
    expect(delays.at(-1)).toBe(Math.round(5 * 60_000 * 0.75));
    expect(backoffDelay(3, () => 0)).toBe(4000); // floor of the jitter band
    expect(backoffDelay(3, () => 0.999)).toBeLessThanOrEqual(8000);
  });

  it("schedules the next attempt and honours it unless forced", () => {
    const clock = { t: T0 };
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore(), now: () => clock.t, random: () => 0.5 });
    const op = outbox.enqueue({ kind: "entry", payload: entry("e1") }).op;
    expect(outbox.due()).toHaveLength(1);
    outbox.recordFailure(op.key, op.rev, new SyncError("network", "offline"));
    expect(outbox.due()).toHaveLength(0);
    expect(outbox.due(true)).toHaveLength(1); // manual "Sync now" overrides the wait
    clock.t += 1500;
    expect(outbox.due()).toHaveLength(1);
    expect(outbox.list()[0]).toMatchObject({ attempts: 1, lastErrorKind: "network" });
  });

  it("connectivity failures never park an op; other retryable ones park only after maxAttempts; park keeps the food", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const op = outbox.enqueue({ kind: "entry", payload: entry("e1") }).op;
    for (let i = 0; i < 20; i += 1) expect(outbox.recordFailure(op.key, op.rev, new SyncError("server", "503"), 3)).toBe("retry");
    expect(outbox.status()).toMatchObject({ pending: 1, blocked: 0 });

    const fresh = outbox.enqueue({ kind: "entry", payload: entry("e2") }).op;
    const dep = new SyncError("dependency", "fk");
    expect(outbox.recordFailure(fresh.key, fresh.rev, dep, 3)).toBe("retry");
    expect(outbox.recordFailure(fresh.key, fresh.rev, dep, 3)).toBe("retry");
    expect(outbox.recordFailure(fresh.key, fresh.rev, dep, 3)).toBe("blocked");
    expect(outbox.status()).toMatchObject({ pending: 1, blocked: 1 });
    expect(outbox.list()).toHaveLength(2); // parked, never deleted
    expect(outbox.retryBlocked()).toBe(1);
    expect(outbox.list().find((o) => o.key === fresh.key)).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("a fresh edit un-parks and resets backoff for its key", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const v1 = entry("e1");
    const op = outbox.enqueue({ kind: "entry", payload: v1 }).op;
    outbox.block(op.key, op.rev, new SyncError("forbidden", "no"));
    expect(outbox.status().blocked).toBe(1);
    outbox.enqueue({ kind: "entry", payload: editEntry(v1, { grams: 5 }, T0) });
    expect(outbox.status()).toMatchObject({ pending: 1, blocked: 0 });
  });

  it("stamps the wire updated_at once so every retry is byte-identical", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const op = outbox.enqueue({ kind: "entry", payload: entry("e1") }).op;
    expect(outbox.stampWire(op.key, op.rev, "2026-12-03T10:00:00.000Z")).toBe("2026-12-03T10:00:00.000Z");
    expect(outbox.stampWire(op.key, op.rev, "2026-12-03T11:00:00.000Z")).toBe("2026-12-03T10:00:00.000Z");
  });
});

describe("outbox: storage failure never drops food", () => {
  it("keeps the op in memory when localStorage is full, reports durable:false, and persists it once storage works again", () => {
    const store = flakyStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    store.control.failWrites = true;
    const result = outbox.enqueue({ kind: "entry", payload: entry("e1") });
    expect(result.durable).toBe(false);
    expect(outbox.list()).toHaveLength(1); // still queued and retryable
    expect(outbox.status()).toMatchObject({ pending: 1, durable: false });

    store.control.failWrites = false;
    outbox.enqueue({ kind: "entry", payload: entry("e2") });
    expect(outbox.status().durable).toBe(true);
    expect(createOutbox({ ownerId: OWNER, store }).list().map((op) => op.key)).toEqual(["entry:e1", "entry:e2"]);
  });

  it("falls back to a second store before resorting to memory, and reads both after a reload", () => {
    const primary = flakyStore();
    const fallback = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store: primary, fallback });
    primary.control.failWrites = true;
    expect(outbox.enqueue({ kind: "entry", payload: entry("e1") }).durable).toBe(true);
    const reloaded = createOutbox({ ownerId: OWNER, store: primary, fallback });
    expect(reloaded.list().map((op) => op.key)).toEqual(["entry:e1"]);
    // removing it also works against the fallback copy
    const op = reloaded.list()[0];
    expect(reloaded.complete(op.key, op.rev)).toBe(true);
    expect(createOutbox({ ownerId: OWNER, store: primary, fallback }).list()).toHaveLength(0);
  });

  it("a push still succeeds from the memory shadow when the outbox cannot be written, and nothing is lost on partial failure", async () => {
    const store = flakyStore();
    const client = stubClient();
    const engine = engineFor(client, { store });
    store.control.failWrites = true;
    expect(engine.enqueueEntry(entry("e1")).durable).toBe(false);
    expect(engine.enqueueEntry(entry("e2")).durable).toBe(false);
    expect(engine.getStatus()).toMatchObject({ pending: 2, durable: false });

    client.insertEntry.mockRejectedValueOnce(new SyncError("network", "offline"));
    const failed = await engine.syncNow("manual");
    expect(failed.error?.kind).toBe("network");
    expect(engine.getStatus().pending).toBe(2); // memory shadow still holds both

    const ok = await engine.syncNow("manual");
    expect(ok.error).toBeNull();
    expect(ok.pushed).toBe(2);
    expect(engine.getStatus().pending).toBe(0);
  });
});

/* ================================================================== engine retry (stub client) */

function stubClient() {
  const inserted: string[] = [];
  const client = {
    ensureDay: vi.fn(async (date: string) => ({ id: "day-1", owner_id: OWNER, local_date: date, timezone: "UTC", completed_at: null, updated_at: "1970-01-01T00:00:00.000Z" })),
    getDaysByIds: vi.fn(async () => []),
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

function engineFor(
  client: ReturnType<typeof stubClient>,
  options: { store?: KeyValueStore; clock?: { t: number }; owner?: string; applyRemote?: (batch: RemoteBatch) => void } = {},
) {
  const store = options.store ?? createMemoryStore();
  const clock = options.clock ?? { t: T0 };
  const owner = options.owner ?? OWNER;
  const now = () => clock.t;
  return createSyncEngine({
    ownerId: owner,
    client,
    outbox: createOutbox({ ownerId: owner, store, now, random: () => 0.5 }),
    state: createSyncStateStore(owner, store),
    lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => `h-${Math.random()}` }),
    getCredentials: async () => ({ userId: owner, accessToken: "token-x" }),
    applyRemote: options.applyRemote ?? (() => undefined),
    guestStore: createMemoryStore(),
    now,
    timezone: () => "UTC",
    newId: () => "marker",
  });
}

describe("engine retry: partial push is resumable", () => {
  it("confirms ops one by one: a failure mid-batch leaves ONLY the unconfirmed ops queued, and nothing is pushed twice", async () => {
    const clock = { t: T0 };
    const client = stubClient();
    const engine = engineFor(client, { clock });
    engine.enqueueEntry(entry("e1"));
    engine.enqueueEntry(entry("e2"));
    engine.enqueueEntry(entry("e3"));
    client.insertEntry
      .mockImplementationOnce(async (row) => { client.inserted.push(row.client_entry_id); return row as never; })
      .mockRejectedValueOnce(new SyncError("network", "offline"));

    const first = await engine.syncNow("manual");
    expect(first.pushed).toBe(1);
    expect(first.error?.kind).toBe("network"); // no answer at all = the whole run stops
    expect(engine.getStatus()).toMatchObject({ pending: 2, phase: "offline" });
    expect(client.inserted).toEqual(["e1"]);

    // background retry respects backoff; a manual sync overrides it
    clock.t += 100;
    const background = await engine.syncNow("interval");
    expect(background.pushed).toBe(1); // e3 never failed, so it is due; e2 is still waiting out its backoff
    expect(engine.getStatus().pending).toBe(1);
    const manual = await engine.syncNow("manual");
    expect(manual.error).toBeNull();
    expect(manual.pushed).toBe(1);
    expect([...client.inserted].sort()).toEqual(["e1", "e2", "e3"]); // each exactly once: e1 was not re-sent
    expect(client.inserted).toHaveLength(3);
    expect(engine.getStatus()).toMatchObject({ pending: 0, phase: "idle" });
  });

  it("a backoff window passing lets the background trigger retry on its own", async () => {
    const clock = { t: T0 };
    const client = stubClient();
    const engine = engineFor(client, { clock });
    engine.enqueueEntry(entry("e1"));
    client.insertEntry.mockRejectedValueOnce(new SyncError("network", "offline"));
    await engine.syncNow("manual");
    clock.t += 10 * 60_000; // well past any capped backoff
    const result = await engine.syncNow("interval");
    expect(result.pushed).toBe(1);
  });

  it("a 4xx rejection parks that op but the rest of the batch still flows", async () => {
    const client = stubClient();
    const engine = engineFor(client);
    engine.enqueueEntry(entry("bad"));
    engine.enqueueEntry(entry("good"));
    client.insertEntry.mockRejectedValueOnce(new SyncError("client", "400", 400, "23514"));
    const result = await engine.syncNow("manual");
    expect(result.blocked).toBe(1);
    expect(result.pushed).toBe(1);
    expect(client.inserted).toEqual(["good"]);
    expect(engine.getStatus()).toMatchObject({ blocked: 1, pending: 0, phase: "error" });
    expect(engine.getStatus().lastSyncedAt).toBeNull();
  });

  it("state storage failing only costs a re-read of the overlap, never a lost op", async () => {
    const store = flakyStore();
    const client = stubClient();
    const engine = engineFor(client, { store });
    engine.enqueueEntry(entry("e1"));
    store.control.failKeys = /sync:state/;
    store.control.failWrites = true;
    const result = await engine.syncNow("manual");
    expect(result.error).toBeNull();
    expect(result.pushed).toBe(1);
  });
});

/* ================================================================== lock */

describe("single-writer lock", () => {
  it("grants one holder at a time and releases after success AND after a throw", async () => {
    const store = createMemoryStore();
    let n = 0;
    const lock = createLeaseLock(store, { sleep: async () => undefined, token: () => `h-${(n += 1)}` });
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const first = lock.run("outbox", async () => { await hold; return "a"; });
    await vi.waitFor(() => expect(Object.keys(store.dump())).toHaveLength(1));
    expect(await lock.run("outbox", async () => "b")).toEqual({ acquired: false });
    release();
    expect(await first).toEqual({ acquired: true, value: "a" });
    expect(Object.keys(store.dump())).toHaveLength(0);

    await expect(lock.run("outbox", async () => { throw new Error("push blew up"); })).rejects.toThrow("push blew up");
    expect(Object.keys(store.dump())).toHaveLength(0); // released despite the throw
    expect(await lock.run("outbox", async () => "c")).toEqual({ acquired: true, value: "c" });
  });

  it("recovers from a crashed holder once its lease expires, and ignores a corrupt lease", async () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    let n = 0;
    const lock = () => createLeaseLock(store, { ttlMs: 30_000, now: () => clock.t, sleep: async () => undefined, token: () => `h-${(n += 1)}` });
    store.setItem("mike:sync:lease:v1:outbox", JSON.stringify({ holder: "dead-tab", expiresAt: T0 + 30_000 }));
    expect(await lock().run("outbox", async () => "x")).toEqual({ acquired: false });
    clock.t += 30_001;
    expect(await lock().run("outbox", async () => "x")).toEqual({ acquired: true, value: "x" });
    store.setItem("mike:sync:lease:v1:outbox", "garbage");
    expect(await lock().run("outbox", async () => "y")).toEqual({ acquired: true, value: "y" });
  });

  it("when storage is full it degrades to an in-process mutex instead of stalling sync", async () => {
    const store = flakyStore();
    store.control.failWrites = true;
    const lock = createLeaseLock(store, { sleep: async () => undefined });
    let release!: () => void;
    const first = lock.run("outbox", () => new Promise<string>((resolve) => (release = () => resolve("ran"))));
    expect(await lock.run("outbox", async () => "second")).toEqual({ acquired: false }); // still one writer per context
    release();
    expect(await first).toEqual({ acquired: true, value: "ran" });
    await expect(lock.run("outbox", async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await lock.run("outbox", async () => "again")).toEqual({ acquired: true, value: "again" });
  });

  it("two contenders racing in the same tick: exactly one wins the lease", async () => {
    const store = createMemoryStore();
    let n = 0;
    const make = () => createLeaseLock(store, { sleep: async () => undefined, token: () => `h-${(n += 1)}` });
    let ran = 0;
    const results = await Promise.all([make(), make(), make()].map((lock) => lock.run("outbox", async () => (ran += 1))));
    expect(results.filter((r) => r.acquired)).toHaveLength(1);
    expect(ran).toBe(1);
  });

  it("Web Locks adapter: non-blocking, exclusive, releases on throw", async () => {
    const held = new Set<string>();
    const manager = {
      request: vi.fn(async (name: string, _o: unknown, cb: (lock: unknown) => Promise<unknown>) => {
        if (held.has(name)) return cb(null);
        held.add(name);
        try {
          return await cb({});
        } finally {
          held.delete(name);
        }
      }),
    };
    const lock = createWebLock(manager as never);
    let release!: () => void;
    const first = lock.run("outbox:u", () => new Promise<string>((resolve) => (release = () => resolve("done"))));
    expect(await lock.run("outbox:u", async () => "second")).toEqual({ acquired: false });
    release();
    expect(await first).toEqual({ acquired: true, value: "done" });
    await expect(lock.run("outbox:u", async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(held.size).toBe(0);
    expect(manager.request.mock.calls[0][1]).toMatchObject({ ifAvailable: true, mode: "exclusive" });
  });
});

/* ================================================================== guest marker */

describe("guest marker (guest_migrations client id) schema", () => {
  it("is minted once per device diary and persists unchanged", () => {
    const store = createMemoryStore();
    const first = ensureGuestMarker(store, () => "migration-1", T0);
    expect(first).toMatchObject({ version: 1, clientMigrationId: "migration-1", claimedBy: null, status: "unclaimed", completedAt: null, importedCounts: null });
    expect(ensureGuestMarker(store, () => "migration-2", T0 + 1).clientMigrationId).toBe("migration-1");
    writeGuestMarker(store, { ...first, claimedBy: OWNER, status: "pending" });
    expect(readGuestMarker(store)).toMatchObject({ claimedBy: OWNER, status: "pending" });
    expect(Object.keys(store.dump())).toEqual([GUEST_MARKER_KEY]);
  });

  it("a corrupt marker is replaced instead of crashing sign-in", () => {
    const store = createMemoryStore();
    store.setItem(GUEST_MARKER_KEY, "{oops");
    expect(readGuestMarker(store)).toBeNull();
    expect(ensureGuestMarker(store, () => "fresh", T0).clientMigrationId).toBe("fresh");
  });
});


/* ================================================================== S-01F */

describe("S-01F · an unreadable newest outbox copy never resurrects a confirmed op", () => {
  it("single store: confirm e1 → damage the newest copy → reload falls back to the last readable generation and e1 stays confirmed", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    outbox.enqueue({ kind: "entry", payload: entry("e1") });
    outbox.enqueue({ kind: "entry", payload: entry("e2") });
    const e1 = outbox.list().find((op) => op.key === "entry:e1")!;
    expect(outbox.complete(e1.key, e1.rev)).toBe(true); // the server confirmed e1

    store.setItem(outboxStorageKey(OWNER), "{newest copy is damaged"); // newest generation unreadable
    const reloaded = createOutbox({ ownerId: OWNER, store });
    expect(reloaded.list().map((op) => op.key)).toEqual(["entry:e2"]); // e2 recovered from the last readable generation, e1 NOT back
    expect(reloaded.due().map((op) => op.key)).toEqual(["entry:e2"]);
    expect(corruptCopies(store)).toEqual(["{newest copy is damaged"]); // the damaged copy is kept for recovery by hand
  });

  it("primary damaged + stale fallback that could not be cleared: the confirmed op is not re-sent", () => {
    const primary = createMemoryStore();
    const inner = createMemoryStore();
    let stuck = false;
    const fallback: KeyValueStore = {
      getItem: (key) => inner.getItem(key),
      setItem: (key, value) => {
        if (stuck) throw new DOMException("quota", "QuotaExceededError");
        inner.setItem(key, value);
      },
      removeItem: () => {
        if (stuck) throw new DOMException("denied", "SecurityError");
      },
    };
    const failing = flakyStore(primary);
    const outbox = createOutbox({ ownerId: OWNER, store: failing, fallback });
    failing.control.failWrites = true;
    outbox.enqueue({ kind: "entry", payload: entry("e1") }); // only the fallback has it
    failing.control.failWrites = false;
    stuck = true; // the fallback can no longer be rewritten or cleared
    const e1 = outbox.list().find((op) => op.key === "entry:e1")!;
    expect(outbox.complete(e1.key, e1.rev)).toBe(true);

    primary.setItem(outboxStorageKey(OWNER), "garbage"); // newest generation unreadable
    const reloaded = createOutbox({ ownerId: OWNER, store: failing, fallback });
    expect(reloaded.list()).toEqual([]); // the stale fallback still lists e1: it must not come back
    expect(reloaded.due()).toEqual([]);
  });

  it("a NEW op queued under the same key after a confirmation is not mistaken for the confirmed one", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0 }); // frozen clock: identical seq/enqueuedAt
    const first = outbox.enqueue({ kind: "entry", payload: entry("e1") }).op;
    outbox.complete(first.key, first.rev);
    outbox.enqueue({ kind: "entry", payload: entry("e1", { grams: 250, editVersion: 2 }) });
    const reloaded = createOutbox({ ownerId: OWNER, store, now: () => T0 });
    expect(reloaded.list()).toHaveLength(1);
    expect(reloaded.list()[0].payload).toMatchObject({ grams: 250 });
  });
});

describe("S-01F · a 5xx backs off exponentially, bounded, jittered and persisted", () => {
  it("never blocks, grows per attempt, stays within [50 %, 100 %] of the step, is capped, and survives a reload", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    let r = 0;
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => r });
    const op = outbox.enqueue({ kind: "entry", payload: entry("e1") }).op;
    const delays: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      r = i % 2 === 0 ? 0 : 0.999; // jitter extremes
      expect(outbox.recordFailure(op.key, op.rev, new SyncError("server", "503"), 3)).toBe("retry");
      delays.push(outbox.list()[0].nextAttemptAt - clock.t);
    }
    expect(delays[0]).toBe(1_000); // 2 s × 50 %
    expect(delays[1]).toBeGreaterThanOrEqual(2_000);
    expect(delays[1]).toBeLessThanOrEqual(4_000);
    expect(Math.max(...delays)).toBeLessThanOrEqual(5 * 60_000); // bounded
    expect(delays.at(-1)).toBeGreaterThanOrEqual(150_000); // reached the cap range
    expect(outbox.status()).toMatchObject({ pending: 1, blocked: 0 });

    const reloaded = createOutbox({ ownerId: OWNER, store, now: () => clock.t });
    expect(reloaded.list()[0]).toMatchObject({ attempts: 12, lastErrorKind: "server", nextAttemptAt: outbox.list()[0].nextAttemptAt });
    expect(reloaded.due()).toHaveLength(0);
    clock.t += 5 * 60_000 + 1;
    expect(reloaded.due()).toHaveLength(1);
  });
});

describe("S-01F-R2 · parked 5xx ops, mirror recovery and unique uids", () => {
  const MIN = 60_000;
  const serverError = () => new SyncError("server", "boom", 500);

  it("a parked op stays visible as blocked, becomes due on a 10 min..1 h capped schedule, and a permanent block is never auto-retried", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 1 - Number.EPSILON });
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    outbox.enqueue({ kind: "entry", payload: entry("q") });
    const [p, q] = outbox.list();
    outbox.park(p.key, p.rev, serverError());
    outbox.block(q.key, q.rev, new SyncError("client", "bad", 400));
    expect(outbox.status()).toMatchObject({ pending: 0, blocked: 2 });
    expect(outbox.due(true)).toHaveLength(0);
    clock.t += 10 * MIN + 1;
    expect(outbox.due().map((op) => op.key)).toEqual(["entry:p"]); // q (permanent) never comes back by itself
    for (let n = 0; n < 12; n += 1) {
      const current = outbox.list().find((op) => op.key === "entry:p")!;
      outbox.recordFailure(current.key, current.rev, serverError());
      const after = outbox.list().find((op) => op.key === "entry:p")!;
      expect(after.status).toBe("blocked");
      expect(after.nextAttemptAt - clock.t).toBeLessThanOrEqual(60 * MIN);
    }
    expect(outbox.retryBlocked()).toBe(2);
    expect(outbox.due().map((op) => op.key)).toEqual(["entry:p", "entry:q"]);
  });

  it("a clock corrected backwards pulls a parked op's retry time in to the 1 h cap", () => {
    const store = createMemoryStore();
    const clock = { t: T0 + 3 * 24 * 60 * MIN };
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0.5 });
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    const op = outbox.list()[0];
    outbox.park(op.key, op.rev, serverError());
    clock.t = T0;
    expect(outbox.due()).toHaveLength(0);
    clock.t = T0 + 60 * MIN + 1;
    expect(outbox.due().map((item) => item.key)).toEqual(["entry:p"]);
  });

  it("uids never repeat across a full queue reset", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0, random: () => 0.5 });
    const first = outbox.enqueue({ kind: "entry", payload: entry("u") }).op.uid;
    store.removeItem(outboxStorageKey(OWNER));
    store.removeItem(`${outboxStorageKey(OWNER)}:prev`);
    const second = createOutbox({ ownerId: OWNER, store, now: () => T0, random: () => 0.5 }).enqueue({ kind: "entry", payload: entry("u") }).op.uid;
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it("a damaged newest copy is recovered from the mirror, and status.unreadable stays 0", () => {
    const store = createMemoryStore();
    const make = () => createOutbox({ ownerId: OWNER, store, now: () => T0, random: () => 0.5 });
    make().enqueue({ kind: "entry", payload: entry("m") });
    store.setItem(outboxStorageKey(OWNER), "{damaged");
    const reloaded = make();
    expect(reloaded.list().map((op) => op.key)).toEqual(["entry:m"]);
    expect(reloaded.status().unreadable).toBe(0);
  });

  it("a damaged copy nothing can replace stays quarantined and is counted in status.unreadable", () => {
    const store = createMemoryStore();
    const key = outboxStorageKey(OWNER);
    store.setItem(key, '{"version":1,"ownerId":"x","gen":7,"ops":[');
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0, random: () => 0.5 });
    expect(outbox.list()).toHaveLength(0);
    expect(outbox.status().unreadable).toBe(1);
    expect(Object.keys(store.dump()).some((k) => k.startsWith(`${key}:corrupt:`))).toBe(true);
  });
});

/* ================================================================== S-01F round 3 */

/** Store with a UTF-16 unit budget; a write that would exceed it throws QuotaExceededError. */
function quotaStore(limit: number) {
  const map = new Map<string, string>();
  const used = () => [...map.values()].reduce((sum, value) => sum + value.length, 0);
  const store: KeyValueStore & { map: Map<string, string>; limit: number } = {
    map,
    limit,
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem(key, value) {
      if (used() - (map.get(key)?.length ?? 0) + value.length > store.limit) throw new DOMException("quota", "QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key) => void map.delete(key),
  };
  return store;
}

describe("S-01F round 3 · the main queue wins over the mirror and the ledger", () => {
  const key = outboxStorageKey(OWNER);

  it("a small queue is mirrored byte-for-byte; a queue past MIRROR_MAX_CHARS is not, and its stale mirror is removed", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0 });
    outbox.enqueue({ kind: "entry", payload: entry("small") });
    expect(store.getItem(`${key}:prev`)).toBe(store.getItem(key));
    expect(store.getItem(key)!.length).toBeLessThan(MIRROR_MAX_CHARS);
    for (let i = 0; i < 400 && (store.getItem(key)?.length ?? 0) <= MIRROR_MAX_CHARS; i += 1) {
      outbox.enqueue({ kind: "entry", payload: entry(`bulk${i}`, { name: "x".repeat(300) }) });
    }
    expect(store.getItem(key)!.length).toBeGreaterThan(MIRROR_MAX_CHARS);
    expect(store.getItem(`${key}:prev`)).toBeNull();
  });

  it("quota refuses the main write because of a stale :prev: the mirror is dropped, the write lands, nothing is lost on reload", () => {
    const probe = createOutbox({ ownerId: OWNER, store: createMemoryStore(), now: () => T0 });
    for (let i = 0; i < 30; i += 1) probe.enqueue({ kind: "entry", payload: entry(`p${i}`) });
    const store = quotaStore(60_000);
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0 });
    let refused = 0;
    for (let i = 0; i < 60; i += 1) if (!outbox.enqueue({ kind: "entry", payload: entry(`q${i}`) }).durable) refused += 1;
    const oneCopy = store.getItem(key)!.length;
    expect(oneCopy).toBeGreaterThan(30_000); // the mirror would not have fitted beside it
    expect(refused).toBe(0);
    expect(createOutbox({ ownerId: OWNER, store, now: () => T0 }).list()).toHaveLength(60);
  });

  it("the :done ledger also gives way to the main write: it is dropped, the write lands, and it is rewritten once room allows", () => {
    const store = quotaStore(Number.MAX_SAFE_INTEGER);
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0 });
    outbox.enqueue({ kind: "entry", payload: entry("a") });
    outbox.enqueue({ kind: "entry", payload: entry("b") });
    const a = outbox.list().find((op) => op.key === "entry:a")!;
    outbox.complete(a.key, a.rev);
    const doneLen = store.getItem(`${key}:done`)!.length;
    expect(doneLen).toBeGreaterThan(0);
    // room for roughly one more op on top of the main copy: neither the mirror nor the ledger fits beside it
    store.limit = store.getItem(key)!.length + 900;
    const result = outbox.enqueue({ kind: "entry", payload: entry("c") });
    expect(result.durable).toBe(true);
    expect(store.getItem(`${key}:prev`)).toBeNull();
    expect(createOutbox({ ownerId: OWNER, store, now: () => T0 }).list().map((op) => op.key).sort()).toEqual(["entry:b", "entry:c"]);
  });

  it("when even the main copy cannot be stored: durable is false on the result and in status, and the ops stay queued in memory", () => {
    const store = quotaStore(10);
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => T0 });
    const result = outbox.enqueue({ kind: "entry", payload: entry("keep") });
    expect(result.durable).toBe(false);
    expect(outbox.status().durable).toBe(false);
    expect(outbox.list().map((op) => op.key)).toEqual(["entry:keep"]);
  });

  it("the other store's mirror stands in when this store's own mirror is refused, so a damaged main copy still recovers", () => {
    const primary = createMemoryStore();
    const fallback = createMemoryStore();
    const refusing: KeyValueStore = {
      getItem: (k) => primary.getItem(k),
      setItem(k, v) {
        if (k.endsWith(":prev")) throw new DOMException("quota", "QuotaExceededError");
        primary.setItem(k, v);
      },
      removeItem: (k) => primary.removeItem(k),
    };
    createOutbox({ ownerId: OWNER, store: refusing, fallback, now: () => T0 }).enqueue({ kind: "entry", payload: entry("m") });
    primary.setItem(key, "garbled-without-header");
    const reloaded = createOutbox({ ownerId: OWNER, store: refusing, fallback, now: () => T0 });
    expect(reloaded.list().map((op) => op.key)).toEqual(["entry:m"]);
    expect(reloaded.status().unreadable).toBe(0);
  });

  it("header-less damage with only an OLDER main copy readable and no mirror: counted unreadable and quarantined", () => {
    const primary = createMemoryStore();
    const fallback = createMemoryStore();
    const old = { version: 1, ownerId: OWNER, gen: 1, ops: [] };
    fallback.setItem(key, JSON.stringify(old));
    primary.setItem(key, "garbled-without-header");
    const outbox = createOutbox({ ownerId: OWNER, store: primary, fallback, now: () => T0 });
    outbox.list();
    expect(outbox.status().unreadable).toBe(1);
    expect(Object.keys((primary as ReturnType<typeof createMemoryStore>).dump()).some((k) => k.startsWith(`${key}:corrupt:`))).toBe(true);
  });
});

describe("S-01F round 3 · a parked op honours the documented 10 min floor", () => {
  it("at the minimum jitter a parked op is not due before 10 min, and is due at 10 min", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0 });
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    const op = outbox.list()[0];
    outbox.park(op.key, op.rev, new SyncError("server", "boom", 500));
    clock.t = T0 + PARKED_BASE_MS - 1;
    expect(outbox.due()).toHaveLength(0);
    clock.t = T0 + PARKED_BASE_MS;
    expect(outbox.due()).toHaveLength(1);
  });

  it("a repeated 5xx on a parked op also never waits under 10 min", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = createOutbox({ ownerId: OWNER, store, now: () => clock.t, random: () => 0 });
    outbox.enqueue({ kind: "entry", payload: entry("p") });
    const op = outbox.list()[0];
    outbox.park(op.key, op.rev, new SyncError("server", "boom", 500));
    outbox.recordFailure(op.key, op.rev, new SyncError("server", "boom", 500));
    expect(outbox.list()[0].nextAttemptAt - clock.t).toBeGreaterThanOrEqual(PARKED_BASE_MS);
  });
});
