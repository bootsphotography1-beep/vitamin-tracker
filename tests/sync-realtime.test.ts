import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_POLL_INTERVAL_MS,
  REALTIME_TABLES,
  createLeaseLock,
  createMemoryStore,
  createRealtimeSync,
  createSyncController,
  realtimeUrl,
  startAutoSync,
  type LocalSnapshot,
  type LocalStore,
  type RealtimeSocket,
  type SyncReason,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { DiaryEntry } from "../src/lib/storage";

/* Auto-sync (2026-12-04): the Realtime client and the triggers around it. A mock WebSocket stands in for Supabase
 * Realtime, an in-memory fetch for PostgREST: no network, no project, no credentials. */

const UID = "11111111-1111-4111-8111-111111111111";
const BASE = "https://sync-test.invalid";
const ANON = "anon-test-key";
const TOPIC = `realtime:mike-sync:${UID}`;
const T0 = Date.parse("2026-12-04T10:00:00.000Z");

class MockSocket implements RealtimeSocket {
  static all: MockSocket[] = [];
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: Array<{ topic: string; event: string; payload: any; ref?: string; join_ref?: string }> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  closed = false;
  constructor(public url: string) {
    MockSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  /* ---- the server side ---- */
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  joinReply(status: "ok" | "error" = "ok") {
    const join = this.sent.find((m) => m.event === "phx_join");
    this.receive({ topic: TOPIC, event: "phx_reply", ref: join?.ref, payload: { status, response: {} } });
  }
  change(table = "diary_entries") {
    this.receive({ topic: TOPIC, event: "postgres_changes", payload: { ids: [1], data: { schema: "public", table, type: "INSERT", record: { secret: "never applied" } } } });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}
const lastSocket = () => MockSocket.all[MockSocket.all.length - 1]!;
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

/** A document double whose visibility the test flips. */
function fakeDoc() {
  const handlers = new Set<() => void>();
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_: string, h: () => void) => void handlers.add(h),
    removeEventListener: (_: string, h: () => void) => void handlers.delete(h),
  };
  return {
    doc,
    handlers,
    set(state: DocumentVisibilityState) {
      doc.visibilityState = state;
      for (const h of [...handlers]) h();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  MockSocket.all = [];
});
afterEach(() => {
  vi.useRealTimers();
});

function client(over: Partial<Parameters<typeof createRealtimeSync>[0]> = {}) {
  const changes: Array<"change" | "resync"> = [];
  const page = fakeDoc();
  const credentials = { userId: UID, accessToken: "token-1" };
  const getCredentials = vi.fn(async () => ({ ...credentials }));
  const rt = createRealtimeSync({
    baseUrl: BASE,
    anonKey: ANON,
    userId: UID,
    getCredentials,
    onChange: (cause) => changes.push(cause),
    WebSocketImpl: MockSocket,
    doc: page.doc,
    win: { addEventListener: () => undefined, removeEventListener: () => undefined },
    random: () => 0.5,
    ...over,
  });
  return { rt, changes, page, credentials, getCredentials };
}

async function join(c: ReturnType<typeof client>) {
  c.rt.start();
  await flush();
  const socket = lastSocket();
  socket.open();
  socket.joinReply();
  return socket;
}

describe("Realtime client · connecting and joining", () => {
  it("derives the socket URL from the project URL and keeps the token out of it", () => {
    expect(realtimeUrl("https://abc.supabase.co/", "pk")).toBe("wss://abc.supabase.co/realtime/v1/websocket?apikey=pk&vsn=1.0.0");
    expect(realtimeUrl("http://127.0.0.1:54321", "pk")).toBe("ws://127.0.0.1:54321/realtime/v1/websocket?apikey=pk&vsn=1.0.0");
    expect(realtimeUrl("not a url", "pk")).toBeNull();
  });

  it("joins one channel per user with INSERT and UPDATE postgres_changes entries for each synced table (never DELETE or *), filtered to the owner and authorised by the access token", async () => {
    const c = client();
    const socket = await join(c);
    expect(socket.url).toBe(`wss://sync-test.invalid/realtime/v1/websocket?apikey=${ANON}&vsn=1.0.0`);
    expect(socket.url).not.toContain("token-1");
    const joinMessage = socket.sent.find((m) => m.event === "phx_join")!;
    expect(joinMessage.topic).toBe(TOPIC);
    expect(joinMessage.payload.access_token).toBe("token-1");
    expect(joinMessage.payload.config.postgres_changes).toEqual(
      ["diary_entries", "diary_days", "custom_foods", "account_documents"].flatMap((table) =>
        ["INSERT", "UPDATE"].map((event) => ({ event, schema: "public", table, filter: `owner_id=eq.${UID}` })),
      ),
    );
    expect([...REALTIME_TABLES]).toEqual(["diary_entries", "diary_days", "custom_foods", "account_documents"]);
    expect(c.rt.joined()).toBe(true);
    expect(c.changes).toEqual([]); // joining alone asks for no pull
    c.rt.stop();
  });

  it("a refused join (or a failed subscription) does not claim to be joined and retries slowly", async () => {
    const c = client();
    c.rt.start();
    await flush();
    const first = lastSocket();
    first.open();
    first.joinReply("error");
    expect(c.rt.joined()).toBe(false);
    expect(first.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(MockSocket.all).toHaveLength(1); // not before the 30 s floor
    await vi.advanceTimersByTimeAsync(2_000);
    expect(MockSocket.all).toHaveLength(2);
    const second = lastSocket();
    second.open();
    second.receive({ topic: TOPIC, event: "system", payload: { status: "error", message: "Unable to subscribe to changes" } });
    expect(c.rt.joined()).toBe(false);
    expect(second.closed).toBe(true);
    c.rt.stop();
  });

  it("does not open a socket without a remote session", async () => {
    const c = client({ getCredentials: vi.fn(async () => null) });
    c.rt.start();
    await flush();
    expect(MockSocket.all).toHaveLength(0);
    c.rt.stop();
  });
});

describe("Realtime client · events are nudges, bursts coalesce", () => {
  it("one callback per burst of events, never with row data; a later burst is a second callback", async () => {
    const c = client();
    const socket = await join(c);
    for (const table of ["diary_entries", "diary_entries", "diary_days", "custom_foods", "account_documents"]) {
      socket.change(table);
      await vi.advanceTimersByTimeAsync(40);
    }
    expect(c.changes).toEqual([]); // still inside the coalescing window
    await vi.advanceTimersByTimeAsync(300);
    expect(c.changes).toEqual(["change"]);
    socket.change();
    socket.change();
    await vi.advanceTimersByTimeAsync(400);
    expect(c.changes).toEqual(["change", "change"]);
    c.rt.stop();
  });

  it("ignores events for another topic, binary frames and garbage", async () => {
    const c = client();
    const socket = await join(c);
    socket.receive({ topic: "realtime:someone-else", event: "postgres_changes", payload: {} });
    socket.onmessage?.({ data: new ArrayBuffer(4) });
    socket.onmessage?.({ data: "{not json" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(c.changes).toEqual([]);
    c.rt.stop();
  });
});

describe("Realtime client · heartbeat and token refresh", () => {
  it("sends a heartbeat every 25 s and reconnects when one is never answered", async () => {
    const c = client();
    const socket = await join(c);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(socket.sent.filter((m) => m.event === "heartbeat")).toHaveLength(1);
    expect(socket.sent.find((m) => m.event === "heartbeat")).toMatchObject({ topic: "phoenix", payload: {} });
    socket.receive({ topic: "phoenix", event: "phx_reply", payload: { status: "ok" } });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(socket.sent.filter((m) => m.event === "heartbeat")).toHaveLength(2);
    expect(socket.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(25_000); // the second heartbeat got no reply
    expect(socket.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(MockSocket.all.length).toBeGreaterThan(1);
    c.rt.stop();
  });

  it("hands a refreshed access token to the joined channel, once", async () => {
    const c = client();
    const socket = await join(c);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(socket.sent.some((m) => m.event === "access_token")).toBe(false); // unchanged: nothing sent
    socket.receive({ topic: "phoenix", event: "phx_reply", payload: { status: "ok" } });
    c.credentials.accessToken = "token-2";
    await vi.advanceTimersByTimeAsync(25_000);
    const updates = socket.sent.filter((m) => m.event === "access_token");
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ topic: TOPIC, payload: { access_token: "token-2" } });
    socket.receive({ topic: "phoenix", event: "phx_reply", payload: { status: "ok" } });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(socket.sent.filter((m) => m.event === "access_token")).toHaveLength(1);
    c.rt.stop();
  });
});

describe("Realtime client · reconnect", () => {
  it("reconnects with a growing, capped backoff and asks for ONE catch-up pull once it has rejoined", async () => {
    const c = client();
    const first = await join(c);
    first.drop();
    expect(c.rt.joined()).toBe(false);
    await vi.advanceTimersByTimeAsync(700); // 1 s backoff, jittered to 0.75 s
    expect(MockSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(MockSocket.all).toHaveLength(2);
    const second = lastSocket();
    second.drop(); // fails before opening: the next delay doubles
    await vi.advanceTimersByTimeAsync(1_400);
    expect(MockSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(MockSocket.all).toHaveLength(3);
    const third = lastSocket();
    third.open();
    third.joinReply();
    expect(c.rt.joined()).toBe(true);
    await vi.advanceTimersByTimeAsync(400);
    expect(c.changes).toEqual(["resync"]); // what was missed while offline
    // The backoff starts over after a good join.
    third.drop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(MockSocket.all).toHaveLength(4);
    c.rt.stop();
  });

  it("closes the socket while the page is hidden, then reconnects and asks for a pull when it is visible again", async () => {
    const c = client();
    const first = await join(c);
    c.page.set("hidden");
    expect(first.closed).toBe(true);
    expect(first.sent.some((m) => m.event === "phx_leave")).toBe(true);
    expect(c.rt.joined()).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(MockSocket.all).toHaveLength(1); // nothing reconnects in the background
    c.page.set("visible");
    await flush();
    expect(MockSocket.all).toHaveLength(2);
    const second = lastSocket();
    second.open();
    second.joinReply();
    await vi.advanceTimersByTimeAsync(400);
    expect(c.changes).toEqual(["resync"]);
    c.rt.stop();
  });

  it("does not connect at all while the page starts hidden", async () => {
    const c = client();
    c.page.doc.visibilityState = "hidden";
    c.rt.start();
    await flush();
    expect(MockSocket.all).toHaveLength(0);
    c.page.set("visible");
    await flush();
    expect(MockSocket.all).toHaveLength(1);
    c.rt.stop();
  });
});

describe("Realtime client · sign-out", () => {
  it("stop() leaves the channel, closes the socket, and nothing reconnects or fires afterwards", async () => {
    const c = client();
    const socket = await join(c);
    socket.change();
    c.rt.stop();
    expect(socket.closed).toBe(true);
    expect(socket.sent.some((m) => m.event === "phx_leave" && m.topic === TOPIC)).toBe(true);
    expect(c.page.handlers.size).toBe(0);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(c.changes).toEqual([]); // the burst that was waiting died with the connection
    expect(MockSocket.all).toHaveLength(1);
  });

  it("a socket that finishes opening after stop() is never used", async () => {
    const c = client();
    c.rt.start();
    await flush();
    const socket = lastSocket();
    c.rt.stop();
    socket.open(); // late open: handlers were detached
    expect(socket.sent).toEqual([]);
  });
});

/* ================================================================== triggers + controller */

describe("poll interval and the focus window", () => {
  it("polls every 8 s by default and relaxes (skips) only when told the live connection is joined", () => {
    expect(DEFAULT_POLL_INTERVAL_MS).toBeLessThanOrEqual(10_000);
    let skip = false;
    let tick: () => void = () => undefined;
    let every = 0;
    const reasons: SyncReason[] = [];
    const stop = startAutoSync(
      { syncNow: vi.fn(async (reason?: SyncReason) => (reasons.push(reason!), {} as never)) },
      {
        win: { addEventListener: () => undefined, removeEventListener: () => undefined },
        doc: { visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined },
        skipTick: () => skip,
        setIntervalFn: (fn, ms) => ((tick = fn), (every = ms), 1),
        clearIntervalFn: () => undefined,
      },
    );
    expect(every).toBe(DEFAULT_POLL_INTERVAL_MS);
    tick();
    skip = true;
    tick();
    skip = false;
    tick();
    expect(reasons).toEqual(["interval", "interval"]);
    stop();
  });

  it("a focus / visibility pull right after a sync is allowed once the 2 s window has passed, and skipped inside it", async () => {
    expect(DEFAULT_MIN_INTERVAL_MS).toBe(2_000);
    const { controller, clock, gets } = await openController();
    const before = gets();
    clock.t += 1_000;
    expect((await controller.engine.syncNow("focus")).skipped).toBe("throttled");
    expect(gets()).toBe(before);
    clock.t += 1_500; // 2.5 s after the last finished run
    expect((await controller.engine.syncNow("visibility")).skipped).toBeNull();
    expect(gets()).toBeGreaterThan(before);
    controller.stop();
  });
});

const DAY = "2026-12-04";
function diaryEntry(id: string): DiaryEntry {
  return { id, date: DAY, foodId: "usda-171477", grams: 100, name: "Chicken breast, roasted", meal: "lunch", addedAt: T0 - 5_000 };
}

class Disk implements LocalStore {
  diary: DiaryEntry[] = [];
  read(): LocalSnapshot {
    return { diary: [...this.diary], customFoods: [] };
  }
  write(next: LocalSnapshot) {
    this.diary = [...next.diary];
  }
}

/** A controller over an empty account: every GET answers `[]`, every write answers an echo. Counts requests. */
async function openController(over: Partial<Parameters<typeof createSyncController>[0]> = {}) {
  const store = createMemoryStore();
  const disk = new Disk();
  const clock = { t: T0 };
  const requests: Array<{ method: string; table: string; at: number }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").pop() ?? "";
    const method = init?.method ?? "GET";
    requests.push({ method, table, at: Date.now() });
    const body = method === "GET" ? [] : init?.body ? [{ ...(JSON.parse(String(init.body)) as object | object[] as never) }] : [];
    return new Response(JSON.stringify(Array.isArray(body) ? body.flat() : body), { status: method === "POST" ? 201 : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const now = () => clock.t;
  let holder = 0;
  const controller = createSyncController({
    userId: UID,
    baseUrl: BASE,
    anonKey: ANON,
    getCredentials: async () => ({ userId: UID, accessToken: "token-1" }),
    local: disk,
    store,
    lookupFor: (customFoods) => getFoodResolver(customFoods),
    fetchImpl,
    lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => `holder-${(holder += 1)}` }),
    now,
    newId: () => "guest-marker-1",
    timezone: () => "UTC",
    autoSync: false,
    ...over,
  });
  await controller.start();
  await vi.advanceTimersByTimeAsync(10);
  return { controller, disk, clock, requests, gets: () => requests.filter((r) => r.method === "GET" && r.table === "diary_entries").length };
}

describe("controller · live trigger and push latency", () => {
  it("a Realtime event runs the existing pull (once per burst), applies no payload, and sign-out closes the socket", async () => {
    const { controller, clock, gets, disk } = await openController({
      autoSync: true,
      documentsWatchMs: 0,
      realtime: { WebSocketImpl: MockSocket, coalesceMs: 100, doc: fakeDoc().doc, win: { addEventListener: () => undefined, removeEventListener: () => undefined } },
    });
    await flush();
    const socket = lastSocket();
    socket.open();
    socket.joinReply();
    clock.t += 60_000;
    const before = gets();
    for (let i = 0; i < 4; i += 1) socket.change(i % 2 ? "diary_days" : "diary_entries");
    await vi.advanceTimersByTimeAsync(500);
    expect(gets() - before).toBe(1); // ONE pull for the whole burst
    expect(disk.diary).toEqual([]); // the event's record was not applied: only a pull brings data in
    controller.signOut();
    expect(socket.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(MockSocket.all).toHaveLength(1);
    expect(gets() - before).toBe(1);
  });

  it("while the live connection is joined the 8 s poll relaxes; with no connection it keeps polling", async () => {
    const withLive = await openController({
      autoSync: true,
      documentsWatchMs: 0,
      realtime: { WebSocketImpl: MockSocket, doc: fakeDoc().doc, win: { addEventListener: () => undefined, removeEventListener: () => undefined } },
    });
    await flush();
    const socket = lastSocket();
    socket.open();
    socket.joinReply();
    withLive.clock.t += 60_000;
    const mark = withLive.gets();
    for (let i = 0; i < 4; i += 1) {
      withLive.clock.t += 8_000;
      await vi.advanceTimersByTimeAsync(8_000);
    }
    expect(withLive.gets() - mark).toBeLessThanOrEqual(1); // 32 s: at most the one relaxed 30 s poll
    withLive.controller.stop();

    MockSocket.all = [];
    const noLive = await openController({ autoSync: true, documentsWatchMs: 0, realtime: false });
    noLive.clock.t += 60_000;
    const base = noLive.gets();
    for (let i = 0; i < 4; i += 1) {
      noLive.clock.t += 8_000;
      await vi.advanceTimersByTimeAsync(8_000);
    }
    expect(noLive.gets() - base).toBe(4); // every 8 s: well inside 15 s
    noLive.controller.stop();
  });

  it("a local change is pushed within 1 s, even while edits keep arriving", async () => {
    const { controller, disk, requests } = await openController();
    const t0 = Date.now();
    const edit = (grams: number) => {
      const prev = disk.read();
      const next = { ...prev, diary: [{ ...diaryEntry("e1"), grams }] };
      disk.diary = next.diary;
      controller.observe(prev, next);
    };
    edit(100);
    for (let i = 1; i <= 4; i += 1) {
      await vi.advanceTimersByTimeAsync(300); // an edit every 300 ms keeps resetting a plain debounce
      edit(100 + i);
    }
    await vi.advanceTimersByTimeAsync(600);
    const push = requests.find((r) => r.method !== "GET" && r.table === "diary_entries");
    expect(push).toBeDefined();
    expect(push!.at - t0).toBeLessThanOrEqual(1_000);
    controller.stop();
  });

  it("a single edit is pushed about half a second later", async () => {
    const { controller, disk, requests } = await openController();
    const t0 = Date.now();
    const prev = disk.read();
    const next = { ...prev, diary: [diaryEntry("e2")] };
    disk.diary = next.diary;
    controller.observe(prev, next);
    await vi.advanceTimersByTimeAsync(450);
    expect(requests.some((r) => r.method !== "GET" && r.table === "diary_entries")).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    const push = requests.find((r) => r.method !== "GET" && r.table === "diary_entries");
    expect(push).toBeDefined();
    expect(push!.at - t0).toBeLessThan(1_000);
    controller.stop();
  });
});
