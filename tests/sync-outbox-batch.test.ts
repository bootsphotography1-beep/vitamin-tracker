import { describe, expect, it, vi } from "vitest";
import {
  SyncError,
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncController,
  createSyncEngine,
  createSyncStateStore,
  outboxStorageKey,
  type KeyValueStore,
  type LocalSnapshot,
  type LocalStore,
  type Outbox,
  type OutboxInput,
  type OutboxOp,
  type SyncClient,
  type SyncCustomFood,
  type SyncDay,
  type SyncEntry,
  type SyncStatus,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { DiaryEntry } from "../src/lib/storage";

/* Outbox batching: `enqueueMany`, `completeMany`, the engine/controller batch paths, and the
 * durability properties of a batch (all-or-nothing, crash-safe, no resurrection).
 * No network, no real storage: in-memory stores and a stub SyncClient. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const MAIN = outboxStorageKey(OWNER);

/* ------------------------------------------------------------------ helpers */

/** Seeded PRNG (mulberry32): every random test prints its seed through the test title, so a failure replays. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

function food(id: string, over: Partial<SyncCustomFood> = {}): SyncCustomFood {
  return {
    clientId: id,
    name: "Soup",
    servingGrams: 200,
    servingLabel: "1 cup",
    perServing: { energy: 100 },
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    editVersion: 1,
    deletedAt: null,
    ...over,
  };
}

function day(date: string, over: Partial<SyncDay> = {}): SyncDay {
  return { date, timezone: "UTC", completedAt: null, updatedAt: "2026-12-01T20:00:00.000Z", ...over };
}

/** A random input drawn from a SMALL key pool, so repeated keys (coalescing, out-of-order versions) are common. */
function randomInput(rand: () => number, migration: string | null = null): OutboxInput {
  const pick = Math.floor(rand() * 3);
  const slot = Math.floor(rand() * 10);
  const version = 1 + Math.floor(rand() * 5);
  const stamp = new Date(T0 + Math.floor(rand() * 1_000_000)).toISOString();
  const tag = migration && rand() < 0.5 ? { migration } : {};
  if (pick === 0) return { kind: "entry", payload: entry(`e${slot}`, { editVersion: version, updatedAt: stamp, grams: 50 + Math.floor(rand() * 400) }), ...tag };
  if (pick === 1) return { kind: "custom_food", payload: food(`c${slot}`, { editVersion: version, updatedAt: stamp }), ...tag };
  return { kind: "day", payload: day(`2026-12-0${1 + (slot % 9)}`, { updatedAt: stamp, completedAt: rand() < 0.5 ? stamp : null }), ...tag };
}

/** An op without the one field that is random by design (`uid`), plus whether it has one. */
const shape = (op: OutboxOp) => {
  const { uid, ...rest } = op;
  return { ...rest, hasUid: typeof uid === "string" && uid.length > 0 };
};

/** Store that counts every call, per key. */
function countingStore(inner = createMemoryStore()) {
  const calls = { get: new Map<string, number>(), set: new Map<string, number>(), remove: new Map<string, number>() };
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  const store: KeyValueStore & { inner: typeof inner; calls: typeof calls } = {
    inner,
    calls,
    getItem: (key) => (bump(calls.get, key), inner.getItem(key)),
    setItem: (key, value) => (bump(calls.set, key), inner.setItem(key, value)),
    removeItem: (key) => (bump(calls.remove, key), inner.removeItem(key)),
  };
  const total = (map: Map<string, number>) => [...map.values()].reduce((a, b) => a + b, 0);
  return Object.assign(store, { total });
}

/** A store with a size budget in UTF-16 units (like the localStorage quota); removals always succeed. */
function budgetStore(limit: number) {
  const map = new Map<string, string>();
  const control = { limit };
  const used = () => [...map.values()].reduce((sum, value) => sum + value.length, 0);
  const store: KeyValueStore & { dump(): Record<string, string> } = {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem(key, value) {
      const before = map.get(key)?.length ?? 0;
      if (used() - before + value.length > control.limit) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key) => void map.delete(key),
    dump: () => Object.fromEntries(map),
  };
  return { store, control };
}

/** The Nth `setItem` call (1-based, over every key) throws: once (`mode: "once"`) or from then on (`"from"`, a crash or a full disk). */
function crashingStore(inner: ReturnType<typeof createMemoryStore>, failAt: number, mode: "once" | "from") {
  let writes = 0;
  const store: KeyValueStore & { writes(): number } = {
    getItem: (key) => inner.getItem(key),
    setItem(key, value) {
      writes += 1;
      if (mode === "once" ? writes === failAt : writes >= failAt) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
    writes: () => writes,
  };
  return store;
}

const makeBox = (store: KeyValueStore, options: { fallback?: KeyValueStore; seed?: number; clock?: { t: number } } = {}) => {
  const clock = options.clock ?? { t: T0 };
  return createOutbox({ ownerId: OWNER, store, fallback: options.fallback, now: () => (clock.t += 1), random: prng(options.seed ?? 1) });
};

/* ================================================================== enqueueMany == a sequence of enqueue() */

describe("enqueueMany: same result as calling enqueue() for each input in order", () => {
  for (const seed of [1, 2, 3, 7, 42, 1234, 99991, 2026]) {
    it(`random batches over a small key pool (seed ${seed}): same ops, seq, rev, migration; repeated keys coalesce in order`, () => {
      const rand = prng(seed);
      const loopStore = createMemoryStore();
      const batchStore = createMemoryStore();
      const loop = makeBox(loopStore);
      const batch = makeBox(batchStore);
      for (let round = 0; round < 12; round += 1) {
        const inputs = Array.from({ length: Math.floor(rand() * 14) }, () => randomInput(rand, `mig-${round}`));
        const one = inputs.map((input) => loop.enqueue(input));
        const many = batch.enqueueMany(inputs);
        expect(many.ops.map(shape).map(({ enqueuedAt: _a, ...rest }) => rest)).toEqual(one.map((r) => shape(r.op)).map(({ enqueuedAt: _a, ...rest }) => rest));
        expect(many.durable).toBe(inputs.length ? one.every((r) => r.durable) : true);
        // an occasional ack in between, so seq numbering continues from a queue with holes
        if (round % 3 === 2) {
          const head = loop.list()[0];
          if (head) {
            expect(loop.complete(head.key, head.rev)).toBe(true);
            expect(batch.completeMany([{ key: head.key, rev: head.rev }])).toEqual([true]);
          }
        }
        const strip = (ops: OutboxOp[]) => ops.map(shape).map(({ enqueuedAt: _a, ...rest }) => rest);
        expect(strip(batch.list())).toEqual(strip(loop.list()));
      }
      // seq is consecutive for new ops within one batch
      const fresh = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
      const result = fresh.enqueueMany([{ kind: "entry", payload: entry("a") }, { kind: "entry", payload: entry("b") }, { kind: "day", payload: day("2026-12-02") }, { kind: "entry", payload: entry("a", { editVersion: 2 }) }]);
      expect(result.ops.map((op) => [op.key, op.seq, op.rev])).toEqual([["entry:a", 1, 1], ["entry:b", 2, 1], ["day:2026-12-02", 3, 1], ["entry:a", 1, 2]]);
      expect(fresh.list().map((op) => [op.key, op.seq, op.rev])).toEqual([["entry:a", 1, 2], ["entry:b", 2, 1], ["day:2026-12-02", 3, 1]]);
    });
  }

  it("keeps the uid of a coalesced op and gives every new op its own", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const first = outbox.enqueueMany([{ kind: "entry", payload: entry("a") }, { kind: "entry", payload: entry("b") }]);
    const second = outbox.enqueueMany([{ kind: "entry", payload: entry("a", { editVersion: 2 }) }, { kind: "entry", payload: entry("a", { editVersion: 3 }) }]);
    expect(first.ops[0].uid).toBeTruthy();
    expect(first.ops[0].uid).not.toBe(first.ops[1].uid);
    expect(second.ops[0].uid).toBe(first.ops[0].uid);
    expect(second.ops[1].uid).toBe(first.ops[0].uid);
    expect(second.ops.map((op) => op.rev)).toEqual([2, 3]);
  });

  it("an older edit in the same batch never replaces a newer one (out-of-order callers), like enqueue", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const result = outbox.enqueueMany([{ kind: "entry", payload: entry("a", { editVersion: 3, grams: 300 }) }, { kind: "entry", payload: entry("a", { editVersion: 2, grams: 200 }) }]);
    expect(result.ops.map((op) => op.rev)).toEqual([1, 2]);
    const stored = outbox.list()[0];
    expect(stored.kind === "entry" && stored.payload.grams).toBe(300);
    expect(stored.rev).toBe(2);
  });

  it("an empty batch does no load and no persist: the store is not touched at all", () => {
    const store = countingStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    expect(outbox.enqueueMany([])).toEqual({ ops: [], durable: true });
    expect(outbox.completeMany([])).toEqual([]);
    expect(store.total(store.calls.get) + store.total(store.calls.set) + store.total(store.calls.remove)).toBe(0);
  });

  it("a batch of N costs ONE read and ONE write of the queue (a loop costs N of each)", () => {
    const inputs = Array.from({ length: 200 }, (_, i) => ({ kind: "entry" as const, payload: entry(`e${i}`) }));
    const batchStore = countingStore();
    createOutbox({ ownerId: OWNER, store: batchStore }).enqueueMany(inputs);
    expect(batchStore.calls.get.get(MAIN)).toBe(1);
    expect(batchStore.calls.set.get(MAIN)).toBe(1);

    const loopStore = countingStore();
    const loop = createOutbox({ ownerId: OWNER, store: loopStore });
    for (const input of inputs) loop.enqueue(input);
    expect(loopStore.calls.get.get(MAIN)).toBe(200);
    expect(loopStore.calls.set.get(MAIN)).toBe(200);
  });

  it("a fresh edit of a row whose change was set aside clears the record, also inside a batch", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    const { ops } = outbox.enqueueMany([{ kind: "entry", payload: entry("a") }, { kind: "entry", payload: entry("b") }]);
    outbox.block(ops[0].key, ops[0].rev, new SyncError("client", "refused", 400));
    expect(outbox.setAsideRefused()).toBe(1);
    expect(outbox.status().setAside).toBe(1);
    outbox.enqueueMany([{ kind: "entry", payload: entry("c") }]);
    expect(outbox.status().setAside).toBe(1);
    outbox.enqueueMany([{ kind: "entry", payload: entry("a", { editVersion: 2 }) }, { kind: "entry", payload: entry("c") }]);
    expect(outbox.status().setAside).toBe(0);
  });
});

/* ================================================================== durability of a batch */

describe("enqueueMany: a batch is all-or-nothing", () => {
  it("quota overflow sends the WHOLE batch to the memory shadow (durable:false), and nothing half-written reaches storage", () => {
    const { store, control } = budgetStore(1_000_000);
    const outbox = createOutbox({ ownerId: OWNER, store });
    outbox.enqueueMany([{ kind: "entry", payload: entry("seed") }]);
    const before = store.getItem(MAIN);
    control.limit = 5_000; // room for the seed, not for 40 more ops
    const inputs = Array.from({ length: 40 }, (_, i) => ({ kind: "entry" as const, payload: entry(`b${i}`) }));
    const result = outbox.enqueueMany(inputs);
    expect(result.durable).toBe(false);
    expect(result.ops).toHaveLength(40);
    expect(outbox.status().durable).toBe(false);
    // the queue the app sees has everything (seed + the batch)...
    expect(outbox.list().map((op) => op.key)).toEqual(["entry:seed", ...inputs.map((i) => `entry:${i.payload.clientEntryId}`)]);
    // ...and storage holds NONE of the batch: the previous generation is intact, not a prefix of the batch
    expect(store.getItem(MAIN)).toBe(before);
    // the next mutation after room appears persists the whole shadow (nothing dropped)
    control.limit = 1_000_000;
    const next = outbox.enqueueMany([{ kind: "entry", payload: entry("after") }]);
    expect(next.durable).toBe(true);
    expect(createOutbox({ ownerId: OWNER, store }).list()).toHaveLength(42);
  });

  it("when the primary refuses, the whole batch lands in the fallback store (durable:true)", () => {
    const { store } = budgetStore(10); // nothing fits
    const fallback = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store, fallback });
    const result = outbox.enqueueMany(Array.from({ length: 25 }, (_, i) => ({ kind: "entry" as const, payload: entry(`f${i}`) })));
    expect(result.durable).toBe(true);
    expect(createOutbox({ ownerId: OWNER, store, fallback }).list()).toHaveLength(25);
  });

  it("completeMany: with a full store the queue shrinks (a smaller body always fits) and the ledger still records the acks", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    const { ops } = outbox.enqueueMany(Array.from({ length: 30 }, (_, i) => ({ kind: "entry" as const, payload: entry(`e${i}`) })));
    const removed = outbox.completeMany(ops.slice(0, 20).map((op) => ({ key: op.key, rev: op.rev })));
    expect(removed.every(Boolean)).toBe(true);
    expect(outbox.list()).toHaveLength(10);
    expect(createOutbox({ ownerId: OWNER, store }).list().map((op) => op.key)).toEqual(ops.slice(20).map((op) => op.key));
  });
});

describe("completeMany: same rules as complete()", () => {
  it("removes only ops whose rev still matches; a replaced op stays queued; unknown keys and repeats report false", () => {
    const outbox = createOutbox({ ownerId: OWNER, store: createMemoryStore() });
    const { ops } = outbox.enqueueMany([{ kind: "entry", payload: entry("a") }, { kind: "entry", payload: entry("b") }, { kind: "entry", payload: entry("c") }]);
    outbox.enqueue({ kind: "entry", payload: entry("b", { editVersion: 2 }) }); // b replaced while "in flight"
    const result = outbox.completeMany([
      { key: ops[0].key, rev: ops[0].rev },
      { key: ops[1].key, rev: ops[1].rev }, // stale rev
      { key: "entry:ghost", rev: 1 },
      { key: ops[2].key, rev: ops[2].rev },
      { key: ops[2].key, rev: ops[2].rev }, // second time: already gone
    ]);
    expect(result).toEqual([true, false, false, true, false]);
    expect(outbox.list().map((op) => [op.key, op.rev])).toEqual([["entry:b", 2]]);
  });

  it("writes the confirmed ledger once, before the queue, and a confirmed op can never come back from a stale copy", () => {
    const store = countingStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    const { ops } = outbox.enqueueMany(Array.from({ length: 60 }, (_, i) => ({ kind: "entry" as const, payload: entry(`e${i}`) })));
    const staleBody = store.inner.getItem(MAIN)!; // the queue as it was before the acks
    store.calls.set.clear();
    store.calls.get.clear();
    outbox.completeMany(ops.slice(0, 55).map((op) => ({ key: op.key, rev: op.rev })));
    expect(store.calls.set.get(`${MAIN}:done`)).toBe(1);
    expect(store.calls.set.get(MAIN)).toBe(1);
    expect(store.calls.get.get(MAIN)).toBe(1);
    // a stale copy of the pre-ack queue (an older tab, a restored backup) is filtered by the ledger
    store.inner.setItem(MAIN, staleBody);
    expect(createOutbox({ ownerId: OWNER, store }).list().map((op) => op.key)).toEqual(ops.slice(55).map((op) => op.key));
  });

  it("the ledger keeps its 500 limit across one big batch (oldest entries drop, newest stay)", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    const { ops } = outbox.enqueueMany(Array.from({ length: 700 }, (_, i) => ({ kind: "entry" as const, payload: entry(`e${i}`) })));
    outbox.completeMany(ops.map((op) => ({ key: op.key, rev: op.rev })));
    expect(outbox.list()).toHaveLength(0);
    const ledger = JSON.parse(store.getItem(`${MAIN}:done`)!) as [string, string, number][];
    expect(ledger).toHaveLength(500);
    expect(ledger[499][0]).toBe("entry:e699");
    expect(ledger[0][0]).toBe("entry:e200");
  });
});

/* ================================================================== multi-instance stress */

interface Model {
  /** key → rev of the op that must be queued. */
  queued: Map<string, number>;
  /** `key|uid|rev` of every op the server confirmed (acked and removed). */
  completed: Set<string>;
}

describe("stress: 3 outbox instances on ONE shared store (each mutation is synchronous read-modify-write)", () => {
  for (const seed of [11, 2026, 424242]) {
    it(`1,000 randomized enqueue / enqueueMany / complete / completeMany / recordFailure steps keep every durable op and resurrect nothing (seed ${seed})`, () => {
      const rand = prng(seed);
      const store = createMemoryStore();
      const clock = { t: T0 };
      const boxes: Outbox[] = [0, 1, 2].map((i) => createOutbox({ ownerId: OWNER, store, now: () => (clock.t += 1), random: prng(seed + i) }));
      const model: Model = { queued: new Map(), completed: new Set() };
      const uids = new Map<string, string>();
      let durableAcks = 0;
      let completions = 0;

      const noteEnqueue = (op: OutboxOp, durable: boolean) => {
        expect(durable).toBe(true); // the store never refuses here
        durableAcks += 1;
        model.queued.set(op.key, op.rev);
        uids.set(op.key, op.uid ?? "");
      };
      const noteComplete = (key: string, rev: number) => {
        completions += 1;
        model.completed.add(`${key}|${uids.get(key)}|${rev}`);
        model.queued.delete(key);
      };

      for (let step = 0; step < 1000; step += 1) {
        const box = boxes[Math.floor(rand() * boxes.length)];
        const action = rand();
        if (action < 0.3) {
          const result = box.enqueue(randomInput(rand));
          noteEnqueue(result.op, result.durable);
        } else if (action < 0.5) {
          const inputs = Array.from({ length: 1 + Math.floor(rand() * 8) }, () => randomInput(rand));
          const result = box.enqueueMany(inputs);
          for (const op of result.ops) noteEnqueue(op, result.durable);
        } else if (action < 0.65) {
          const queue = box.list();
          if (queue.length) {
            const op = queue[Math.floor(rand() * queue.length)];
            const stale = rand() < 0.2;
            const done = box.complete(op.key, stale ? op.rev - 1 : op.rev);
            expect(done).toBe(!stale);
            if (done) noteComplete(op.key, op.rev);
          }
        } else if (action < 0.85) {
          const queue = box.list();
          const chosen = queue.filter(() => rand() < 0.3).slice(0, 12);
          if (chosen.length) {
            const items = chosen.map((op) => ({ key: op.key, rev: rand() < 0.15 ? op.rev - 1 : op.rev }));
            const result = box.completeMany(items);
            items.forEach((item, i) => {
              const live = chosen[i];
              expect(result[i]).toBe(item.rev === live.rev);
              if (result[i]) noteComplete(item.key, item.rev);
            });
          }
        } else {
          const queue = box.list();
          if (queue.length) {
            const op = queue[Math.floor(rand() * queue.length)];
            box.recordFailure(op.key, op.rev, new SyncError("network", "offline"));
          }
        }

        if (step % 20 === 0 || step === 999) {
          for (const reader of boxes) {
            const live = new Map(reader.list().map((op) => [op.key, op]));
            // 1. every durably acknowledged op is present (at its latest rev) unless it was completed
            for (const [key, rev] of model.queued) expect(live.get(key)?.rev, `step ${step}: ${key} lost`).toBe(rev);
            // 2. nothing else is queued, so nothing confirmed was resurrected
            expect([...live.keys()].sort()).toEqual([...model.queued.keys()].sort());
            for (const op of live.values()) expect(model.completed.has(`${op.key}|${op.uid}|${op.rev}`), `step ${step}: ${op.key} resurrected`).toBe(false);
          }
        }
      }
      expect(durableAcks).toBeGreaterThan(300);
      expect(completions).toBeGreaterThan(50);
      // a brand-new instance (a reload) agrees with the model too
      const reloaded = createOutbox({ ownerId: OWNER, store });
      expect(new Map(reloaded.list().map((op) => [op.key, op.rev]))).toEqual(model.queued);
    });
  }
});

/** REGRESSION GUARD, not an implementation: the proposal rejects a per-instance in-memory cache that only refreshes when a
 *  (delayed) storage event arrives. This models such an outbox in ~20 lines and shows it LOSES an acknowledged op when two
 *  instances interleave. `createOutbox` reads storage on every mutation, so the same schedule loses nothing. */
describe("stress: a stale-cache outbox (documented, not implemented) would lose acknowledged ops", () => {
  function staleCacheOutbox(store: KeyValueStore) {
    let cache: Record<string, number> | null = null; // key → rev, refreshed only by `onStorageEvent`
    const read = () => (JSON.parse(store.getItem("naive") ?? "{}") as Record<string, number>);
    return {
      enqueue(key: string) {
        cache ??= read(); // first use loads; later writes trust the cache
        cache[key] = (cache[key] ?? 0) + 1;
        store.setItem("naive", JSON.stringify(cache)); // acknowledged: durable:true
      },
      onStorageEvent() {
        cache = read();
      },
      list: () => Object.keys(read()).sort(),
    };
  }

  it("two instances, events delayed: A's acknowledged op disappears under B's write", () => {
    const store = createMemoryStore();
    const a = staleCacheOutbox(store);
    const b = staleCacheOutbox(store);
    a.enqueue("entry:a1");
    b.enqueue("entry:b1"); // B's cache was loaded before A's write landed... (A's event is "still in flight")
    a.enqueue("entry:a2"); // ...and A never saw B's op
    // A acknowledged a1, a2 and B acknowledged b1, yet the store holds only what the last writer's cache knew.
    expect(a.list()).not.toEqual(["entry:a1", "entry:a2", "entry:b1"]);
    expect(a.list()).toContain("entry:a2");
  });

  it("the real outbox, same schedule, loses nothing", () => {
    const store = createMemoryStore();
    const a = createOutbox({ ownerId: OWNER, store });
    const b = createOutbox({ ownerId: OWNER, store });
    a.enqueue({ kind: "entry", payload: entry("a1") });
    b.enqueue({ kind: "entry", payload: entry("b1") });
    a.enqueue({ kind: "entry", payload: entry("a2") });
    expect(b.list().map((op) => op.key).sort()).toEqual(["entry:a1", "entry:a2", "entry:b1"]);
  });
});

/* ================================================================== crash injection */

describe("crash injection: the Nth setItem throws during batched writes", () => {
  /** 200 ops in 20 batches of 10, then the first 120 are acked in 6 batches of 20 (through completeMany). */
  function run(box: Outbox) {
    const acknowledged = new Set<string>(); // enqueue returned durable:true
    const acked = new Set<string>(); // completed AND the queue write that followed was durable
    const completedAny = new Set<string>();
    const all: OutboxOp[] = [];
    for (let b = 0; b < 20; b += 1) {
      const result = box.enqueueMany(Array.from({ length: 10 }, (_, i) => ({ kind: "entry" as const, payload: entry(`e${b * 10 + i}`) })));
      all.push(...result.ops);
      if (result.durable) for (const op of result.ops) acknowledged.add(op.key);
    }
    for (let b = 0; b < 6; b += 1) {
      const items = all.slice(b * 20, b * 20 + 20).map((op) => ({ key: op.key, rev: op.rev }));
      const removed = box.completeMany(items);
      expect(removed.every(Boolean)).toBe(true);
      for (const item of items) completedAny.add(item.key);
      if (box.status().durable) for (const item of items) acked.add(item.key);
    }
    return { acknowledged, acked, completedAny, all };
  }

  // setItem calls in an un-faulted run (measured below), so the loop covers every one of them and a few beyond
  const probe = crashingStore(createMemoryStore(), Number.MAX_SAFE_INTEGER, "once");
  run(makeBox(probe));
  const total = probe.writes();

  for (const mode of ["once", "from"] as const) {
    it(`every N in 1..${total + 2} (${mode === "once" ? "that one write throws" : "that write and all after throw: a crash / full disk"}): after a reload all durable ops survive and no durably-acked op comes back`, () => {
      expect(total).toBeGreaterThan(40);
      for (let n = 1; n <= total + 2; n += 1) {
        const inner = createMemoryStore();
        const { acknowledged, acked, completedAny } = run(makeBox(crashingStore(inner, n, mode)));
        const reloaded = createOutbox({ ownerId: OWNER, store: inner }); // new instance: the memory shadow is gone
        const present = new Set(reloaded.list().map((op) => op.key));
        for (const key of acknowledged) {
          if (completedAny.has(key)) continue; // allowed to be gone: it was confirmed
          expect(present.has(key), `N=${n} (${mode}): durable op ${key} was lost`).toBe(true);
        }
        for (const key of acked) expect(present.has(key), `N=${n} (${mode}): confirmed op ${key} came back`).toBe(false);
        // never anything the app did not enqueue
        for (const key of present) expect(key).toMatch(/^entry:e\d+$/);
      }
    });
  }

  it("a corrupt main key after a batched write still recovers from the mirror, and the damaged copy is quarantined", () => {
    const store = createMemoryStore();
    const outbox = createOutbox({ ownerId: OWNER, store });
    outbox.enqueueMany(Array.from({ length: 30 }, (_, i) => ({ kind: "entry" as const, payload: entry(`m${i}`) })));
    store.setItem(MAIN, "{ not json");
    const reloaded = createOutbox({ ownerId: OWNER, store });
    expect(reloaded.list()).toHaveLength(30);
    expect(Object.entries(store.dump()).some(([key, value]) => key.includes(":corrupt:") && value === "{ not json")).toBe(true);
    expect(reloaded.status().unreadable).toBe(0);
  });
});

/* ================================================================== engine + controller */

function stubClient() {
  const client = {
    ensureDay: vi.fn(async (date: string) => ({ id: "day-1", owner_id: OWNER, local_date: date, timezone: "UTC", completed_at: null, updated_at: "1970-01-01T00:00:00.000Z" })),
    getDaysByIds: vi.fn(async () => []),
    getDay: vi.fn(async () => null),
    patchDay: vi.fn(async () => null),
    insertCustomFood: vi.fn(async (row: { client_entry_id: string }) => ({ ...row, id: `cf-${row.client_entry_id}` }) as never),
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

function engineOn(store: KeyValueStore, client: ReturnType<typeof stubClient>, over: { getCredentials?: () => Promise<unknown>; canPush?: (kind: "entry" | "custom_food", id: string) => boolean } = {}) {
  const clock = { t: T0 };
  const now = () => clock.t;
  const real = createOutbox({ ownerId: OWNER, store, now, random: () => 0.5 });
  const outbox: Outbox = { ...real, complete: vi.fn(real.complete), completeMany: vi.fn(real.completeMany), enqueue: vi.fn(real.enqueue), enqueueMany: vi.fn(real.enqueueMany) };
  const engine = createSyncEngine({
    ownerId: OWNER,
    client,
    outbox,
    state: createSyncStateStore(OWNER, store),
    lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => `h-${Math.random()}` }),
    getCredentials: (over.getCredentials ?? (async () => ({ userId: OWNER, accessToken: "token-x" }))) as never,
    applyRemote: () => undefined,
    guestStore: createMemoryStore(),
    now,
    timezone: () => "UTC",
    newId: () => "marker",
    overlapMs: 0,
    ...(over.canPush ? { canPush: over.canPush } : {}),
  });
  return { engine, outbox, real, clock };
}

describe("engine: batched enqueue and batched acks", () => {
  it("enqueueBatch: one outbox write, ONE status announcement, custom foods → days → entries in order, canPush filters apply", () => {
    const store = countingStore();
    const { engine, outbox } = engineOn(store, stubClient(), { canPush: (_kind, id) => id !== "blocked" });
    const seen: SyncStatus[] = [];
    engine.subscribe((status) => seen.push(status));
    const result = engine.enqueueBatch({
      customFoods: [food("c1"), food("blocked")],
      days: [day("2026-12-02")],
      entries: [entry("e1"), entry("blocked"), entry("e2")],
    });
    expect(result).toEqual({ durable: true, count: 4 });
    expect(seen).toHaveLength(1);
    expect(seen[0].pending).toBe(4);
    expect(outbox.enqueueMany).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).not.toHaveBeenCalled();
    expect(store.calls.set.get(MAIN)).toBe(1);
    expect(outbox.list().map((op) => op.key)).toEqual(["custom_food:c1", "day:2026-12-02", "entry:e1", "entry:e2"]);
    // nothing to enqueue: no write, no announcement
    expect(engine.enqueueBatch({ entries: [entry("blocked")] })).toEqual({ durable: true, count: 0 });
    expect(engine.enqueueBatch({})).toEqual({ durable: true, count: 0 });
    expect(seen).toHaveLength(1);
  });

  it("enqueueBatch keeps the base version of an already queued row, like enqueueEntry does", () => {
    const { engine, outbox } = engineOn(createMemoryStore(), stubClient());
    engine.enqueueEntry(entry("e1", { editVersion: 1 })); // queued at base 0
    engine.enqueueBatch({ entries: [entry("e1", { editVersion: 3, grams: 300 })] });
    const single = engineOn(createMemoryStore(), stubClient());
    single.engine.enqueueEntry(entry("e1", { editVersion: 1 }));
    single.engine.enqueueEntry(entry("e1", { editVersion: 3, grams: 300 }));
    const strip = (ops: OutboxOp[]) => ops.map(shape).map(({ enqueuedAt: _a, ...rest }) => rest);
    expect(strip(outbox.list())).toEqual(strip(single.outbox.list()));
    const stored = outbox.list()[0];
    expect(stored.kind === "entry" && stored.payload.baseVersion).toBe(0);
  });

  it("first sign-in adoption: the whole guest diary is ONE outbox write and ONE status announcement, then the push pass acks in chunks of 50", async () => {
    const store = countingStore();
    let release: (value: unknown) => void = () => undefined;
    const gate = new Promise((resolve) => (release = resolve));
    const client = stubClient();
    const { engine, outbox } = engineOn(store, client, { getCredentials: () => gate });
    const seen: SyncStatus[] = [];
    engine.subscribe((status) => seen.push(status));

    const entries = Array.from({ length: 120 }, (_, i) => entry(`g${i}`));
    const running = engine.firstSignIn({ localEntries: entries, localCustomFoods: [food("c1")], localDays: [day("2026-12-01"), day("2026-12-02")] });
    // The synchronous part of firstSignIn has run: enqueue + one emit; the engine is parked at the credentials gate.
    expect(seen).toHaveLength(1);
    expect(seen[0].pending).toBe(123);
    expect(store.calls.set.get(MAIN)).toBe(1);
    expect(outbox.enqueueMany).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).not.toHaveBeenCalled();
    expect(outbox.list().map((op) => op.migration)).toEqual(Array(123).fill("marker"));

    release({ userId: OWNER, accessToken: "token-x" });
    const result = await running;
    expect(result.run?.error).toBeNull();
    expect(result.run?.pushed).toBe(123);
    expect(outbox.list()).toHaveLength(0);
    // 123 confirmed ops → 3 acks writes (50 + 50 + 23), never one per op
    expect(outbox.completeMany).toHaveBeenCalledTimes(3);
    expect((outbox.completeMany as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0].length)).toEqual([50, 50, 23]);
    expect(outbox.complete).not.toHaveBeenCalled();
  });

  it("a failure mid-pass: the ops confirmed BEFORE it are acked (nothing re-sent), the failed op and the rest stay queued", async () => {
    const client = stubClient();
    const { engine, outbox } = engineOn(createMemoryStore(), client);
    for (let i = 0; i < 6; i += 1) engine.enqueueEntry(entry(`e${i}`));
    client.insertEntry
      .mockImplementationOnce(async (row) => row as never)
      .mockImplementationOnce(async (row) => row as never)
      .mockRejectedValueOnce(new SyncError("network", "offline"));
    const first = await engine.syncNow("manual");
    expect(first.pushed).toBe(2);
    expect(outbox.list().map((op) => op.key)).toEqual(["entry:e2", "entry:e3", "entry:e4", "entry:e5"]);
    expect(outbox.completeMany).toHaveBeenCalledTimes(1);
    expect((outbox.completeMany as ReturnType<typeof vi.fn>).mock.calls[0][0].map((item: { key: string }) => item.key)).toEqual(["entry:e0", "entry:e1"]);
  });

  it("an op is NOT removed before the server confirmed it: until the ack, a crash leaves it queued, and a re-push is idempotent", async () => {
    const store = createMemoryStore();
    const client = stubClient();
    const { engine, outbox } = engineOn(store, client);
    engine.enqueueEntry(entry("e1"));
    let queuedWhenServerAnswered = -1;
    client.insertEntry.mockImplementationOnce(async (row) => {
      queuedWhenServerAnswered = outbox.list().length;
      return row as never;
    });
    await engine.syncNow("manual");
    expect(queuedWhenServerAnswered).toBe(1); // still queued at the moment the server confirms
    expect(outbox.list()).toHaveLength(0);

    // Crash between "server confirmed" and "ack written": the op is still queued after a reload and goes out again.
    const crashStore = createMemoryStore();
    const crashClient = stubClient();
    const crash = engineOn(crashStore, crashClient);
    crash.engine.enqueueEntry(entry("e9"));
    const broken: Outbox = { ...crash.real, completeMany: () => { throw new Error("process killed before the ack"); } };
    const crashing = createSyncEngine({
      ownerId: OWNER, client: crashClient, outbox: broken, state: createSyncStateStore(OWNER, crashStore),
      lock: createLeaseLock(crashStore, { now: () => T0, sleep: async () => undefined, token: () => `x-${Math.random()}` }),
      getCredentials: async () => ({ userId: OWNER, accessToken: "t" }), applyRemote: () => undefined, guestStore: createMemoryStore(), now: () => T0, timezone: () => "UTC", newId: () => "m", overlapMs: 0,
    });
    await crashing.syncNow("manual").catch(() => undefined);
    expect(crashClient.insertEntry).toHaveBeenCalledTimes(1);
    expect(createOutbox({ ownerId: OWNER, store: crashStore }).list().map((op) => op.key)).toEqual(["entry:e9"]);
    // pushed again after the "restart": the server already holds the row → insert answers "exists", the version matches → done
    const again = stubClient();
    again.insertEntry.mockResolvedValue(null as never);
    again.getEntry.mockResolvedValue({ ...entryRowLike("e9"), edit_version: 1 } as never);
    const restarted = engineOn(crashStore, again);
    const result = await restarted.engine.syncNow("manual");
    expect(result.error).toBeNull();
    expect(result.pushed).toBe(1);
    expect(restarted.real.list()).toHaveLength(0);
  });
});

/** The row the stub server "already holds" for a re-pushed entry (same version and content as `entry(id)`). */
function entryRowLike(id: string) {
  return {
    id: `row-${id}`, owner_id: OWNER, diary_day_id: "day-1", client_entry_id: id, food_ref_type: "catalogue", food_ref_id: null, food_name: "Lentils", food_qualifier: null,
    food_source: "usda", fdc_id: null, catalogue_version: null, per_100g_snapshot: { energy: 116, iron: null }, servings_snapshot: null, grams: 100, meal: "dinner",
    added_at: "2026-12-01T18:00:00.000Z", updated_at: "2026-12-01T18:00:00.000Z", created_at: "2026-12-01T18:00:00.000Z", edit_version: 1, deleted_at: null,
  };
}

describe("engine: duplicate status reads are gone", () => {
  it("one enqueue = 3 reads of the queue (base version, the write, the announcement); the controller no longer adds a 4th", () => {
    const store = countingStore();
    const { engine } = engineOn(store, stubClient());
    let calls = 0;
    engine.subscribe(() => (calls += 1));
    store.calls.get.clear();
    engine.enqueueEntry(entry("e1"));
    expect(calls).toBe(1);
    // base version (list) + enqueue (load) + emit (status). The listener is handed that snapshot; the controller used to read again.
    expect(store.calls.get.get(MAIN)).toBe(3);
  });
});

/* ------------------------------------------------------------------ controller */

class MemoryDisk implements LocalStore {
  diary: DiaryEntry[] = [];
  customFoods: LocalSnapshot["customFoods"] = [];
  read(): LocalSnapshot {
    return { diary: [...this.diary], customFoods: [...this.customFoods] };
  }
  write(next: LocalSnapshot): void {
    this.diary = [...next.diary];
    this.customFoods = [...next.customFoods];
  }
}

describe("controller: a batch of local changes is one outbox write and one view update", () => {
  it("flushing 40 changed rows (observe) writes the queue once, announces once, and reads the queue a handful of times, not 4× per row", async () => {
    const store = countingStore();
    const disk = new MemoryDisk();
    const controller = createSyncController({
      userId: OWNER,
      baseUrl: "https://sync-test.invalid",
      anonKey: "anon",
      getCredentials: async () => ({ userId: OWNER, accessToken: "token" }),
      local: disk,
      store,
      lookupFor: (customFoods) => getFoodResolver(customFoods),
      fetchImpl: async () => {
        throw new TypeError("offline");
      },
      lock: createLeaseLock(store, { now: () => T0, sleep: async () => undefined, token: () => `h-${Math.random()}` }),
      now: () => T0,
      newId: () => "guest-marker",
      timezone: () => "UTC",
      autoSync: false,
      enqueueDelayMs: 0,
      minIntervalMs: 0,
    });
    await controller.start();
    const views: number[] = [];
    controller.subscribe((view) => views.push(view.pendingCount));
    const prev = disk.read();
    const next: LocalSnapshot = {
      ...prev,
      diary: Array.from({ length: 40 }, (_, i) => ({ id: `d${i}`, date: "2026-12-01", foodId: "usda-171477", grams: 100, name: "Chicken breast, roasted", meal: "lunch" as const, addedAt: T0 - 5_000 - i })),
    };
    disk.diary = next.diary;
    store.calls.get.clear();
    store.calls.set.clear();
    controller.observe(prev, next);
    expect(store.calls.set.get(MAIN)).toBe(1);
    expect(views).toEqual([40]); // ONE update for the 40 rows (it was 40 updates, 1, 2, 3 … 40)
    expect(store.calls.get.get(MAIN) ?? 0).toBeLessThanOrEqual(4); // list for base versions, load for the write, one status read
    expect(createOutbox({ ownerId: OWNER, store }).list()).toHaveLength(40);
    controller.stop();
  });
});
