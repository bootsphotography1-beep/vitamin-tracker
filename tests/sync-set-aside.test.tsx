import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import {
  clearOwnerSyncState,
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncController,
  retireOwnerSyncState,
  setAsideStorageKey,
  outboxStorageKey,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";
import { describeSetAside, describeSync, describeSyncCompact } from "../src/components/SyncStatus";
import { createFakeSupabase, type Fake } from "./helpers/fakeSupabase";

/* Set aside (owner, 2026-12-04: "Set aside is best"). A change the server keeps refusing is tried 5 more times (5, 10, 20, 40, 80 s);
 * if the fifth attempt's only problem is still refused changes, they are set aside for good: out of the push queue (persisted),
 * their local entries untouched, sync healthy, the 8 s poll back, no stall and no notice. A network / timeout / server failure on
 * that fifth attempt still stalls. Real engine + outbox against an in-memory PostgREST double that answers 400 to chosen rows. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const BASE_URL = "https://set-aside.invalid";
const ANON = "anon-test-key";
const T0 = Date.parse("2026-12-04T10:00:00.000Z");
const DAY = "2026-12-04";
const CHICKEN = "usda-171477";
const ALL_ATTEMPTS_MS = 5_000 + 10_000 + 20_000 + 40_000 + 80_000;

class Disk implements LocalStore {
  diary: DiaryEntry[] = [];
  customFoods: CustomFood[] = [];
  read(): LocalSnapshot {
    return { diary: [...this.diary], customFoods: [...this.customFoods] };
  }
  write(next: LocalSnapshot): void {
    this.diary = [...next.diary];
    this.customFoods = [...next.customFoods];
  }
}

function fakeWindow() {
  const timers = new Map<number, () => void>();
  let next = 0;
  return {
    timers,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    setIntervalFn: (fn: () => void) => {
      next += 1;
      timers.set(next, fn);
      return next;
    },
    clearIntervalFn: (handle: unknown) => void timers.delete(handle as number),
    tick: () => void [...timers.values()].forEach((fn) => fn()),
  };
}
const fakeDoc = () => ({ visibilityState: "visible" as DocumentVisibilityState, addEventListener: () => undefined, removeEventListener: () => undefined });

interface World {
  server: Fake;
  store: ReturnType<typeof createMemoryStore>;
  disk: Disk;
  /** "down" = every GET throws (the service stops answering); "ok" = normal. */
  net: { mode: "ok" | "down"; fail503: Set<string> };
  fetchCount: () => number;
  /** A fresh controller on the same device (what a reload does). */
  boot: () => { c: SyncController; win: ReturnType<typeof fakeWindow> };
}

function world(): World {
  const server = createFakeSupabase();
  const store = createMemoryStore();
  const disk = new Disk();
  const net = { mode: "ok" as "ok" | "down", fail503: new Set<string>() };
  let fetches = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetches += 1;
    if (net.mode === "down" && String(init?.method ?? "GET") === "GET") throw new TypeError("network down");
    if (String(init?.method) === "POST" && [...net.fail503].some((id) => String(init?.body ?? "").includes(`"${id}"`))) {
      return new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
    }
    return server.fetch(input, init);
  }) as typeof fetch;
  const now = () => Date.now();
  let holder = 0;
  return {
    server,
    store,
    disk,
    net,
    fetchCount: () => fetches,
    boot() {
      const win = fakeWindow();
      const c = createSyncController({
        userId: OWNER,
        baseUrl: BASE_URL,
        anonKey: ANON,
        getCredentials: async () => ({ userId: OWNER, accessToken: `token-${OWNER}` }),
        local: disk,
        store,
        lookupFor: (customFoods) => getFoodResolver(customFoods),
        fetchImpl,
        lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => `holder-${(holder += 1)}` }),
        now,
        newId: () => "guest-marker-1",
        timezone: () => "UTC",
        autoSync: true,
        autoSyncOptions: { win, doc: fakeDoc(), setIntervalFn: win.setIntervalFn, clearIntervalFn: win.clearIntervalFn },
        enqueueDelayMs: 0,
        minIntervalMs: 0,
        documentsWatchMs: 0,
      });
      return { c, win };
    },
  };
}

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function entry(id: string, over: Partial<DiaryEntry> = {}): DiaryEntry {
  return { id, date: DAY, foodId: CHICKEN, grams: 100, name: "Chicken breast, roasted", meal: "lunch", addedAt: T0 - 5_000, ...over };
}

/** One local edit, the way the provider does it: previous state → next state, then the controller observes it. */
function edit(w: World, c: SyncController, change: (diary: DiaryEntry[]) => DiaryEntry[]): void {
  const prev = w.disk.read();
  const next = { ...prev, diary: change(prev.diary) };
  w.disk.write(next);
  c.observe(prev, next);
}

const outboxOf = (w: World) => createOutbox({ ownerId: OWNER, store: w.store });
const posts = (w: World, id: string) => w.server.log.filter((l) => l.method === "POST" && l.table === "diary_entries" && JSON.stringify(l.body).includes(`"${id}"`)).length;
const serverIds = (w: World) => w.server.db.diary_entries.map((row) => row.client_entry_id).sort();

/** Signed in, three entries typed, one of them (e1) refused by the server; the first run has failed (attempt 1 of 5 is waiting). */
async function refusedStart(w: World): Promise<{ c: SyncController; win: ReturnType<typeof fakeWindow> }> {
  w.server.control.refuse.add("e1");
  const { c, win } = w.boot();
  await c.start();
  edit(w, c, () => [entry("e1", { grams: 120 }), entry("e2", { meal: "dinner" }), entry("e3", { meal: "snacks" })]);
  await c.syncNow();
  await advance(0);
  return { c, win };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("set aside · the sequence", () => {
  it("a refused change gets all 5 attempts, then is set aside: no stall, the 8 s poll is back, the other changes are on the account", async () => {
    const w = world();
    const { c, win } = await refusedStart(w);
    expect(c.getView().retrying).toEqual({ attempt: 1, of: 5 });
    expect(c.getView().blockedCount).toBe(1);
    expect(serverIds(w)).toEqual(["e2", "e3"]); // the others were not held back by the refusal
    expect(posts(w, "e1")).toBe(1);

    for (const [index, wait] of [5_000, 10_000, 20_000, 40_000].entries()) {
      await advance(wait);
      expect(posts(w, "e1")).toBe(index + 2); // every attempt reopens it and really sends it again
      expect(c.getView().retrying).toEqual({ attempt: index + 2, of: 5 });
    }
    expect(c.getView().setAsideCount).toBeUndefined();
    await advance(80_000);
    expect(posts(w, "e1")).toBe(6); // the 5th attempt sent it a last time

    const view = c.getView();
    expect(view.stalled).toBeUndefined();
    expect(view.retrying).toBeUndefined();
    expect(view).toMatchObject({ phase: "idle", error: null, blockedCount: 0, pendingCount: 0, roundTripConfirmed: true, setAsideCount: 1 });
    expect(view.lastSyncedAt).toBe(Date.now());
    expect(describeSync(view).key).toBe("synced");
    expect(describeSync(view).title).toMatch(/^Synced · /);

    // The poll is back: a tick starts a run (a pull), and the set-aside change is not sent again.
    expect(win.timers.size).toBe(1);
    const before = w.fetchCount();
    win.tick();
    await advance(0);
    expect(w.fetchCount()).toBeGreaterThan(before);
    await advance(10 * 60_000);
    win.tick();
    await advance(0);
    expect(posts(w, "e1")).toBe(6);
    expect(c.getView().stalled).toBeUndefined();
    c.stop();
  });

  it("the queue forgets it for good, the local entry is untouched, and a later change is never held up by it", async () => {
    const w = world();
    const { c, win } = await refusedStart(w);
    const e1 = w.disk.diary.find((item) => item.id === "e1");
    const snapshot = JSON.stringify(w.disk.read());
    await advance(ALL_ATTEMPTS_MS);
    expect(c.getView().setAsideCount).toBe(1);

    expect(outboxOf(w).list()).toEqual([]);
    expect(outboxOf(w).status()).toMatchObject({ pending: 0, blocked: 0, setAside: 1 });
    expect(JSON.stringify(w.disk.read())).toBe(snapshot);
    expect(w.disk.diary.find((item) => item.id === "e1")).toEqual(e1);

    // a later, healthy change goes straight through
    edit(w, c, (diary) => [...diary, entry("e4", { meal: "breakfast" })]);
    win.tick();
    await c.syncNow();
    await advance(0);
    expect(serverIds(w)).toEqual(["e2", "e3", "e4"]);
    expect(c.getView()).toMatchObject({ phase: "idle", pendingCount: 0, setAsideCount: 1 });
    expect(JSON.stringify(w.disk.diary.find((item) => item.id === "e1"))).toBe(JSON.stringify(e1));
    c.stop();
  });

  it("survives a restart (a new controller on the same device) and is never sent again", async () => {
    const w = world();
    const first = await refusedStart(w);
    await advance(ALL_ATTEMPTS_MS);
    expect(first.c.getView().setAsideCount).toBe(1);
    first.c.stop();
    const sent = posts(w, "e1");

    const second = w.boot();
    await second.c.start();
    await advance(0);
    expect(second.c.getView()).toMatchObject({ phase: "idle", blockedCount: 0, pendingCount: 0, setAsideCount: 1 });
    expect(second.c.getView().retrying).toBeUndefined();
    second.win.tick();
    await advance(0);
    await second.c.syncNow();
    await advance(60_000);
    expect(posts(w, "e1")).toBe(sent);
    expect(second.c.getView().setAsideCount).toBe(1);
    expect(w.disk.diary.map((item) => item.id).sort()).toEqual(["e1", "e2", "e3"]);
    second.c.stop();
  });

  it("is never sent again even when an older copy of the queue that still lists it comes back", async () => {
    const w = world();
    const key = outboxStorageKey(OWNER);
    const { c } = await refusedStart(w);
    const stale = JSON.parse(w.store.getItem(key)!) as { gen: number; ops: unknown[] };
    expect(stale.ops).toHaveLength(1);
    await advance(ALL_ATTEMPTS_MS);
    expect(c.getView().setAsideCount).toBe(1);
    c.stop();
    // a damaged tab / a restored backup brings the old queue back as the NEWEST copy
    w.store.setItem(key, JSON.stringify({ ...stale, gen: stale.gen + 1000 }));
    const box = outboxOf(w);
    expect(box.list()).toEqual([]);
    expect(box.due(true)).toEqual([]);
    expect(box.status().setAside).toBe(1);
  });
});

describe("set aside · only when refused changes are the only problem", () => {
  it("a network failure on the 5th attempt stalls exactly as before: nothing is set aside, the change stays queued", async () => {
    const w = world();
    const { c } = await refusedStart(w);
    await advance(5_000 + 10_000 + 20_000 + 40_000);
    expect(c.getView().retrying).toEqual({ attempt: 5, of: 5 });
    w.net.mode = "down"; // the service stops answering during the 5th attempt
    await advance(80_000);
    expect(c.getView()).toMatchObject({ phase: "error", stalled: true });
    expect(c.getView().setAsideCount).toBeUndefined();
    expect(outboxOf(w).status()).toMatchObject({ blocked: 1, setAside: 0 });
    c.stop();
  });

  it("a server failure (503) on another change in the 5th attempt stalls too", async () => {
    const w = world();
    const { c } = await refusedStart(w);
    await advance(5_000 + 10_000 + 20_000 + 40_000);
    expect(c.getView().retrying).toEqual({ attempt: 5, of: 5 });
    // a healthy change made meanwhile hits a server error during the 5th attempt
    w.net.fail503.add("e9");
    edit(w, c, (diary) => [...diary, entry("e9", { meal: "snacks" })]);
    await advance(80_000);
    expect(c.getView()).toMatchObject({ phase: "error", stalled: true });
    expect(c.getView().setAsideCount).toBeUndefined();
    expect(outboxOf(w).status()).toMatchObject({ setAside: 0 });
    expect(outboxOf(w).list().map((op) => op.key).sort()).toEqual(["entry:e1", "entry:e9"]);
    c.stop();
  });

  it("a change refused LATER starts its own sequence with the same count and rule, and the earlier one stays set aside", async () => {
    const w = world();
    const { c, win } = await refusedStart(w);
    await advance(ALL_ATTEMPTS_MS);
    expect(c.getView().setAsideCount).toBe(1);

    w.server.control.refuse.add("e4");
    edit(w, c, (diary) => [...diary, entry("e4", { meal: "breakfast" })]);
    win.tick();
    await advance(0);
    expect(c.getView().retrying).toEqual({ attempt: 1, of: 5 });
    expect(c.getView().setAsideCount).toBe(1);
    const e1Posts = posts(w, "e1");
    await advance(5_000 + 10_000 + 20_000 + 40_000);
    expect(c.getView().retrying).toEqual({ attempt: 5, of: 5 });
    expect(c.getView().setAsideCount).toBe(1); // not yet: the 5th attempt has not finished
    await advance(80_000);
    expect(c.getView()).toMatchObject({ phase: "idle", setAsideCount: 2 });
    expect(c.getView().stalled).toBeUndefined();
    expect(c.getView().retrying).toBeUndefined();
    expect(posts(w, "e4")).toBe(6);
    expect(posts(w, "e1")).toBe(e1Posts); // the first one was never reopened by the second sequence
    expect(describeSetAside(c.getView())).toBe("2 changes couldn't be saved to your account. They're kept on this device.");
    c.stop();
  });

  it("a fresh edit of a set-aside row is a new change with its own sequence (it replaces the old record)", async () => {
    const w = world();
    const { c, win } = await refusedStart(w);
    await advance(ALL_ATTEMPTS_MS);
    expect(c.getView().setAsideCount).toBe(1);
    edit(w, c, (diary) => diary.map((item) => (item.id === "e1" ? { ...item, grams: 130 } : item)));
    win.tick();
    await advance(0);
    expect(c.getView().retrying).toEqual({ attempt: 1, of: 5 });
    expect(c.getView().setAsideCount).toBeUndefined();
    await advance(ALL_ATTEMPTS_MS);
    expect(c.getView()).toMatchObject({ phase: "idle", setAsideCount: 1 });
    expect(w.disk.diary.find((item) => item.id === "e1")?.grams).toBe(130);
    c.stop();
  });

  it("a fresh edit that the server accepts clears the record", async () => {
    const w = world();
    const { c, win } = await refusedStart(w);
    await advance(ALL_ATTEMPTS_MS);
    expect(c.getView().setAsideCount).toBe(1);
    w.server.control.refuse.delete("e1");
    edit(w, c, (diary) => diary.map((item) => (item.id === "e1" ? { ...item, grams: 140 } : item)));
    win.tick();
    await c.syncNow();
    await advance(0);
    expect(serverIds(w)).toContain("e1");
    expect(c.getView().setAsideCount).toBeUndefined();
    expect(c.getView()).toMatchObject({ phase: "idle", pendingCount: 0 });
    c.stop();
  });
});

describe("set aside · the quiet line", () => {
  const BASE = {
    phase: "idle" as const,
    lastSyncedAt: T0,
    moreToPull: false,
    pendingCount: 0,
    blockedCount: 0,
    error: null,
    roundTripConfirmed: true,
    migration: "none" as const,
  };

  it("singular and plural copy", () => {
    expect(describeSetAside({ ...BASE, setAsideCount: 1 })).toBe("1 change couldn't be saved to your account. It's kept on this device.");
    expect(describeSetAside({ ...BASE, setAsideCount: 2 })).toBe("2 changes couldn't be saved to your account. They're kept on this device.");
    expect(describeSetAside({ ...BASE, setAsideCount: 7 })).toBe("7 changes couldn't be saved to your account. They're kept on this device.");
  });

  it("there is nothing to say when nothing is set aside, and a guest never sees it", () => {
    expect(describeSetAside(BASE)).toBeNull();
    expect(describeSetAside({ ...BASE, setAsideCount: 0 })).toBeNull();
    expect(describeSetAside({ ...BASE, phase: "disabled", setAsideCount: 3 })).toBeNull();
  });

  it("the status itself stays the normal \"Synced · time\", and the rail's compact label carries nothing about it", () => {
    const withIt = { ...BASE, setAsideCount: 3 };
    expect(describeSync(withIt)).toEqual(describeSync(BASE));
    expect(describeSync(withIt).title).toMatch(/^Synced · /);
    expect(describeSyncCompact(withIt)).toBe(describeSyncCompact(BASE));
    expect(describeSyncCompact(withIt)).not.toMatch(/change|device|account/i);
  });
});

describe("set aside · sign-out and account deletion", () => {
  it("sign-out clears the list with the rest of the account's local sync state; the diary stays", async () => {
    const w = world();
    const { c } = await refusedStart(w);
    await advance(ALL_ATTEMPTS_MS);
    expect(c.getView().setAsideCount).toBe(1);
    expect(w.store.getItem(setAsideStorageKey(OWNER))).not.toBeNull();
    c.signOut();
    expect(w.store.getItem(setAsideStorageKey(OWNER))).toBeNull();
    expect(Object.keys(w.store.dump()).filter((key) => key.includes(":aside"))).toEqual([]);
    expect(outboxOf(w).status()).toMatchObject({ pending: 0, blocked: 0, setAside: 0 });
    expect(w.disk.diary.map((item) => item.id).sort()).toEqual(["e1", "e2", "e3"]);
  });

  it("deleting the account (retire, or erase this device) clears it too", async () => {
    for (const clear of [retireOwnerSyncState, clearOwnerSyncState]) {
      const w = world();
      const { c } = await refusedStart(w);
      await advance(ALL_ATTEMPTS_MS);
      expect(w.store.getItem(setAsideStorageKey(OWNER))).not.toBeNull();
      c.stop();
      clear(OWNER, [w.store]);
      expect(w.store.getItem(setAsideStorageKey(OWNER))).toBeNull();
      expect(outboxOf(w).status().setAside).toBe(0);
    }
  });

  it("a write that races a sign-out cannot bring the list back", async () => {
    const w = world();
    const { c } = await refusedStart(w);
    await advance(ALL_ATTEMPTS_MS);
    c.signOut();
    expect(w.store.getItem(setAsideStorageKey(OWNER))).toBeNull();
    c.engine.setAsideRefused(); // nothing to move, nothing to write
    expect(w.store.getItem(setAsideStorageKey(OWNER))).toBeNull();
  });
});
