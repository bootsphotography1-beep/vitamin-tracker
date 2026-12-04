import { describe, expect, it } from "vitest";
import {
  MIRROR_MAX_CHARS,
  PARKED_BASE_MS,
  PARKED_CAP_MS,
  SyncError,
  createMemoryStore,
  createOutbox,
  outboxStorageKey,
  type KeyValueStore,
  type SyncEntry,
} from "../src/lib/sync";

/* S-01F-FINALCHECK (independent verification of round 3, commit 1278699; no src/ edits).
 * Checks that the four round-3 fixes close the S-01F-RETEST findings (F-S2, F-S1, F-2d, F-1b-doc),
 * then attacks the new code with adversarial probes. No network, no e2e: in-memory and budget stores.
 *
 * Conventions (as in sync-s01f-retest): a plain `it` is a fix that holds. `it.fails` is an OPEN
 * defect: its assertion states the expected behaviour, and it flips to `it` once fixed. Each names its id. */

const OWNER = "22222222-2222-4222-8222-222222222222";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const key = outboxStorageKey(OWNER);
const prevKey = `${key}:prev`;
const doneKey = `${key}:done`;

type Inspectable = KeyValueStore & { dump(): Record<string, string> };

function entry(id: string, name = "Lentils"): SyncEntry {
  return {
    clientEntryId: id,
    date: "2026-12-01",
    refType: "catalogue",
    customFoodClientId: null,
    name,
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
  };
}

/** Byte-ish budget (UTF-16 units). A write that would push the total over `limit` throws; removals always work. */
function budgetStore(limit: number) {
  const map = new Map<string, string>();
  const control = { limit, refuse: null as RegExp | null };
  const used = () => [...map.values()].reduce((sum, value) => sum + value.length, 0);
  const store: Inspectable = {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem(k, value) {
      if (control.refuse?.test(k)) throw new DOMException("quota", "QuotaExceededError");
      const before = map.get(k)?.length ?? 0;
      if (used() - before + value.length > control.limit) throw new DOMException("quota", "QuotaExceededError");
      map.set(k, value);
    },
    removeItem: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
  return { store, control };
}

/** Memory store whose setItem throws on matching keys (a quota refusal). Removals always work. */
function refusingStore() {
  const inner = createMemoryStore();
  const control = { refuse: null as RegExp | null };
  const store: Inspectable & { inner: typeof inner } = {
    inner,
    getItem: (k) => inner.getItem(k),
    setItem(k, value) {
      if (control.refuse?.test(k)) throw new DOMException("quota", "QuotaExceededError");
      inner.setItem(k, value);
    },
    removeItem: (k) => inner.removeItem(k),
    dump: () => inner.dump(),
  };
  return { store, control };
}

const exact = (k: string) => new RegExp(`^${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
const outboxAt = (store: KeyValueStore, clock: { t: number }, fallback?: KeyValueStore | null, random = () => 0.5) =>
  createOutbox({ ownerId: OWNER, store, fallback: fallback ?? null, now: () => clock.t, random });
const err5xx = () => new SyncError("server", "The sync service failed on this change.", 500, "XX000");

/** Body length of `n` ops with a fixed name, measured on an unlimited store (the main copy only). */
function bodyLen(n: number, name = "Lentils"): number {
  const probe = createMemoryStore();
  const box = outboxAt(probe, { t: T0 });
  for (let i = 0; i < n; i += 1) box.enqueue({ kind: "entry", payload: entry(`p${i}`, name) });
  return probe.getItem(key)!.length;
}

describe("S-01F-FINALCHECK · A. F-S2 (quota refuses the main write)", () => {
  it("quota boundary: a budget exactly equal to the new body fits, the refused :prev is dropped, and all ops survive a reload", () => {
    const limit = bodyLen(5);
    const { store } = budgetStore(limit);
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    for (let i = 0; i < 5; i += 1) expect(outbox.enqueue({ kind: "entry", payload: entry(`e${i}`) }).durable).toBe(true);
    expect(store.getItem(key)!.length).toBe(limit);
    expect(store.getItem(prevKey)).toBeNull();
    expect(outboxAt(store, clock).list().map((op) => op.key)).toEqual(["entry:e0", "entry:e1", "entry:e2", "entry:e3", "entry:e4"]);
  });

  it("one character under the boundary: durable is false on the result and in status, the ops stay listed in memory, and once room exists the next write persists them all", () => {
    const { store, control } = budgetStore(bodyLen(5) - 1);
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    for (let i = 0; i < 4; i += 1) outbox.enqueue({ kind: "entry", payload: entry(`e${i}`) });
    expect(outbox.enqueue({ kind: "entry", payload: entry("e4") }).durable).toBe(false);
    expect(outbox.status().durable).toBe(false);
    expect(outbox.list()).toHaveLength(5); // in session: nothing silently dropped
    control.limit = Number.MAX_SAFE_INTEGER;
    expect(outbox.enqueue({ kind: "entry", payload: entry("e5") }).durable).toBe(true);
    expect(outbox.status().durable).toBe(true);
    expect(outboxAt(store, clock).list()).toHaveLength(6);
  });
});

describe("S-01F-FINALCHECK · B. F-S1 (MIRROR_MAX_CHARS and the large-queue trade-off)", () => {
  it("the mirror is kept when the body is exactly MIRROR_MAX_CHARS and dropped one character over", () => {
    // Same op id as the real probe below ("a"): the id is stored twice in the body, so the base must match it.
    const probe = createMemoryStore();
    outboxAt(probe, { t: T0 }).enqueue({ kind: "entry", payload: entry("a", "x") });
    const name = "x".repeat(MIRROR_MAX_CHARS - (probe.getItem(key)!.length - 1));
    const store = createMemoryStore();
    const outbox = outboxAt(store, { t: T0 });
    outbox.enqueue({ kind: "entry", payload: entry("a", name) });
    expect(store.getItem(key)!.length).toBe(MIRROR_MAX_CHARS);
    expect(store.getItem(prevKey)).toBe(store.getItem(key));
    outbox.enqueue({ kind: "entry", payload: entry("b", `${name}x`) });
    expect(store.getItem(key)!.length).toBeGreaterThan(MIRROR_MAX_CHARS);
    expect(store.getItem(prevKey)).toBeNull();
  });

  it("threshold crossing up then down: the mirror is removed going up, restored (equal to main) coming down; at every step it is absent or equal to main, never stale", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    const check = (label: string) => {
      const main = store.getItem(key);
      const prev = store.getItem(prevKey);
      if (!main) return;
      if (main.length > MIRROR_MAX_CHARS) expect(prev, `${label}: no mirror above the line`).toBeNull();
      else expect(prev, `${label}: mirror equals main below the line`).toBe(main);
    };
    let crossedUp = false;
    for (let i = 0; i < 90; i += 1) {
      outbox.enqueue({ kind: "entry", payload: entry(`u${i}`, "y".repeat(1500)) });
      check(`up ${i}`);
      if (store.getItem(key)!.length > MIRROR_MAX_CHARS) crossedUp = true;
    }
    expect(crossedUp).toBe(true);
    const ops = outbox.list();
    for (let i = 0; i < 80; i += 1) {
      outbox.complete(ops[i].key, ops[i].rev);
      check(`down ${i}`);
    }
    expect(store.getItem(key)!.length).toBeLessThanOrEqual(MIRROR_MAX_CHARS);
    expect(store.getItem(prevKey)).toBe(store.getItem(key));
    expect(outboxAt(store, clock).list()).toHaveLength(10);
  });

  it("the trade-off: a damaged main of a queue above the line is quarantined (raw text kept) and counted in status.unreadable, never silently empty", () => {
    const store: Inspectable = createMemoryStore() as Inspectable;
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    for (let i = 0; i < 120; i += 1) outbox.enqueue({ kind: "entry", payload: entry(`big${i}`, "z".repeat(900)) });
    expect(store.getItem(key)!.length).toBeGreaterThan(MIRROR_MAX_CHARS);
    expect(store.getItem(prevKey)).toBeNull();
    store.setItem(key, "garbled-without-header");
    const reloaded = outboxAt(store, clock);
    expect(reloaded.list()).toHaveLength(0);
    expect(reloaded.status().unreadable).toBe(1);
    expect(Object.keys(store.dump()).some((k) => k.startsWith(`${key}:corrupt:`) && store.dump()[k] === "garbled-without-header")).toBe(true);
  });

  it("a readable header with one malformed record in a queue above the line: that record is counted unreadable and the other 119 still load", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    for (let i = 0; i < 120; i += 1) outbox.enqueue({ kind: "entry", payload: entry(`m${i}`, "q".repeat(900)) });
    const parsed = JSON.parse(store.getItem(key)!) as { ops: unknown[] };
    parsed.ops[7] = "not-an-op";
    store.setItem(key, JSON.stringify(parsed));
    const reloaded = outboxAt(store, clock);
    expect(reloaded.list()).toHaveLength(119);
    expect(reloaded.status().unreadable).toBeGreaterThanOrEqual(1);
  });
});

describe("S-01F-FINALCHECK · C. F-2d (header-less damage, cross-store :prev)", () => {
  it("header-less damage with a readable CURRENT :prev on the other store recovers the newest ops (the R3 fallback path)", () => {
    const primary = refusingStore();
    const fallback = createMemoryStore();
    const clock = { t: T0 };
    const outbox = outboxAt(primary.store, clock, fallback);
    outbox.enqueue({ kind: "entry", payload: entry("a") });
    primary.control.refuse = exact(prevKey); // primary's mirror refused: the fallback mirror stands in
    outbox.enqueue({ kind: "entry", payload: entry("b") });
    primary.control.refuse = null;
    primary.store.inner.setItem(key, "garbled-without-header");
    const reloaded = outboxAt(primary.store, clock, fallback);
    expect(reloaded.list().map((op) => op.key)).toEqual(["entry:a", "entry:b"]);
    expect(reloaded.status().unreadable).toBe(0);
  });

  it.fails("F-FC-1 (new, low): header-less damage whose only readable :prev is one generation OLDER (its removal was refused) must not silently drop the newest op", () => {
    // A store that refuses writes AND removals on the :prev key (sandboxed or locked storage).
    const inner = createMemoryStore();
    let frozen = false;
    const store: KeyValueStore = {
      getItem: (k) => inner.getItem(k),
      setItem(k, v) {
        if (frozen && k === prevKey) throw new DOMException("quota", "QuotaExceededError");
        inner.setItem(k, v);
      },
      removeItem(k) {
        if (frozen && k === prevKey) throw new DOMException("denied", "SecurityError");
        inner.removeItem(k);
      },
    };
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("a") }); // gen 1: main + :prev [a]
    frozen = true;
    outbox.enqueue({ kind: "entry", payload: entry("b") }); // gen 2: main [a,b]; :prev stuck at gen 1
    frozen = false;
    inner.setItem(key, "garbled-without-header"); // the newest copy (holding b) is damaged
    const reloaded = outboxAt(store, clock);
    expect(reloaded.list().map((op) => op.key)).toContain("entry:b");
  });
});

describe("S-01F-FINALCHECK · D. :done dropped by a refused write, then a confirmed op + damaged main", () => {
  it("the confirmation's main write refused on every store: writeMain drops :done, and after reload the confirmed op is NOT re-listed when the damaged main has no readable mirror", () => {
    const { store, control } = refusingStore();
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("a") });
    outbox.enqueue({ kind: "entry", payload: entry("b") });
    const a = outbox.list().find((op) => op.key === "entry:a")!;
    control.refuse = exact(key);
    expect(outbox.complete(a.key, a.rev)).toBe(true);
    control.refuse = null;
    expect(store.inner.getItem(doneKey)).toBeNull(); // the ledger gave way to the refused main write
    store.inner.setItem(key, "garbled-without-header");
    const reloaded = outboxAt(store, clock);
    expect(reloaded.list().map((op) => op.key)).not.toContain("entry:a");
    expect(reloaded.status().unreadable).toBe(1); // b is counted, not silently gone
  });

  it.fails("F-FC-2 (new, low): after a double refusal dropped :done, a confirmed op must not come back on reload (the ledger is the only second line of defence)", () => {
    const { store, control } = refusingStore();
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock);
    outbox.enqueue({ kind: "entry", payload: entry("a") });
    outbox.enqueue({ kind: "entry", payload: entry("b") });
    const a = outbox.list().find((op) => op.key === "entry:a")!;
    control.refuse = exact(key);
    outbox.complete(a.key, a.rev);
    control.refuse = null;
    expect(outboxAt(store, clock).list().map((op) => op.key)).not.toContain("entry:a");
  });
});

describe("S-01F-FINALCHECK · E. F-1b-doc (parked 5xx floor and cap)", () => {
  it("every jitter extreme (0, 0.25, 0.5, 0.9999999) parks at ≥ 10 min and ≤ 1 h, and is due exactly at its own time", () => {
    for (const r of [0, 0.25, 0.5, 0.9999999]) {
      const store = createMemoryStore();
      const clock = { t: T0 };
      const outbox = outboxAt(store, clock, null, () => r);
      outbox.enqueue({ kind: "entry", payload: entry(`j${r}`) });
      const op = outbox.list()[0];
      outbox.park(op.key, op.rev, err5xx());
      const wait = outbox.list()[0].nextAttemptAt - clock.t;
      expect(wait).toBeGreaterThanOrEqual(PARKED_BASE_MS);
      expect(wait).toBeLessThanOrEqual(PARKED_CAP_MS);
      expect(outbox.due()).toHaveLength(0);
      clock.t += wait - 1;
      expect(outbox.due()).toHaveLength(0);
      clock.t += 1;
      expect(outbox.due()).toHaveLength(1);
    }
  });

  it("ten repeated 5xx rounds on a parked op: every wait stays within [10 min, 1 h] and the op is due only at its own time", () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    const outbox = outboxAt(store, clock, null, () => 0);
    outbox.enqueue({ kind: "entry", payload: entry("r") });
    const first = outbox.list()[0];
    outbox.park(first.key, first.rev, err5xx());
    for (let i = 0; i < 10; i += 1) {
      const op = outbox.list()[0];
      outbox.recordFailure(op.key, op.rev, err5xx());
      const wait = outbox.list()[0].nextAttemptAt - clock.t;
      expect(wait).toBeGreaterThanOrEqual(PARKED_BASE_MS);
      expect(wait).toBeLessThanOrEqual(PARKED_CAP_MS);
      clock.t += wait;
      expect(outbox.due()).toHaveLength(1);
    }
  });
});
