import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  createLeaseLock,
  createMemoryStore,
  createSyncController,
  RESYNC_ATTEMPTS,
  RESYNC_DELAYS_MS,
  SyncError,
  type SyncController,
  type SyncReason,
  type SyncRunResult,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SyncProvider, useSyncStatus, type SyncStatusApi } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { SyncStatusPanel, SyncStatusLine, describeSync } from "../src/components/SyncStatus";
import { SyncStalledNotice } from "../src/components/SyncStalledNotice";

/* Automatic re-sync (owner, 2026-12-04): no Retry button. A failed run is tried again 5 times (5, 10, 20, 40, 80 s); the fifth
 * failure stops sync and says to reload. Offline is not a failure. Unit tests drive the controller with fake timers and a stubbed
 * engine run; the provider test drives the real engine against a server that always answers 503. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const BASE_URL = "https://resync-test.invalid";
const ANON = "anon-test-key";
const T0 = Date.parse("2026-12-04T10:00:00.000Z");

function result(over: Partial<SyncRunResult> = {}): SyncRunResult {
  return { skipped: null, pushed: 0, superseded: 0, conflicts: [], failed: 0, blocked: 0, pulled: { customFoods: 0, days: 0, entries: 0 }, moreToPull: false, collected: null, error: null, ...over };
}
const noAnswer = () => result({ failed: 1, error: new SyncError("network", "no answer") });
const serverDown = () => result({ failed: 1, error: new SyncError("server", "503", 503) });
const refused = () => result({ blocked: 1, error: new SyncError("client", "refused") });

function fakeWindow() {
  const listeners = new Map<string, Set<() => void>>();
  const timers = new Map<number, () => void>();
  let next = 0;
  return {
    timers,
    addEventListener: (type: string, fn: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
    emit: (type: string) => void [...(listeners.get(type) ?? [])].forEach((fn) => fn()),
    setIntervalFn: (fn: () => void) => {
      next += 1;
      timers.set(next, fn);
      return next;
    },
    clearIntervalFn: (handle: unknown) => void timers.delete(handle as number),
    tick: () => void [...timers.values()].forEach((fn) => fn()),
  };
}
function fakeDocument() {
  const listeners = new Set<() => void>();
  return {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_type: string, fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: string, fn: () => void) => void listeners.delete(fn),
    emit: () => void [...listeners].forEach((fn) => fn()),
  };
}

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
  window.dispatchEvent(new Event(value ? "online" : "offline")); // the browser says so too (the controller re-reads its view)
}

interface Rig {
  c: SyncController;
  win: ReturnType<typeof fakeWindow>;
  doc: ReturnType<typeof fakeDocument>;
  calls: SyncReason[];
  retryBlocked: ReturnType<typeof vi.fn>;
  /** The next answers the stubbed engine run gives; the last one repeats. */
  answers: Array<() => SyncRunResult>;
}

function rig(first: () => SyncRunResult = noAnswer): Rig {
  const store = createMemoryStore();
  const win = fakeWindow();
  const doc = fakeDocument();
  const now = () => T0;
  const c = createSyncController({
    userId: OWNER,
    baseUrl: BASE_URL,
    anonKey: ANON,
    getCredentials: async () => ({ userId: OWNER, accessToken: "token" }),
    local: { read: () => ({ diary: [], customFoods: [] }), write: () => undefined },
    store,
    lookupFor: (customFoods) => getFoodResolver(customFoods),
    fetchImpl: (async () => {
      throw new Error("the engine run is stubbed");
    }) as unknown as typeof fetch,
    lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => "holder" }),
    now,
    newId: () => "guest-marker-1",
    timezone: () => "UTC",
    autoSync: true,
    autoSyncOptions: { win, doc, setIntervalFn: win.setIntervalFn, clearIntervalFn: win.clearIntervalFn },
    enqueueDelayMs: 0,
    minIntervalMs: 0,
  });
  const calls: SyncReason[] = [];
  const answers: Array<() => SyncRunResult> = [first];
  c.engine.syncNow = (async (reason?: SyncReason) => {
    calls.push(reason ?? "manual");
    const answer = answers.length > 1 ? answers.shift()! : answers[0];
    return answer();
  }) as typeof c.engine.syncNow;
  const retryBlocked = vi.fn(() => 0);
  c.engine.retryBlocked = retryBlocked as unknown as typeof c.engine.retryBlocked;
  return { c, win, doc, calls, retryBlocked, answers };
}

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const retries = (r: Rig) => r.calls.filter((reason) => reason === "retry").length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  setOnline(true);
});
afterEach(() => {
  vi.useRealTimers();
  setOnline(true);
});

describe("automatic re-sync · the schedule", () => {
  it("is 5, 10, 20, 40 then 80 s, five attempts", () => {
    expect(RESYNC_DELAYS_MS).toEqual([5_000, 10_000, 20_000, 40_000, 80_000]);
    expect(RESYNC_ATTEMPTS).toBe(5);
  });

  it("a failed run is tried again after 5 s, then 10, 20, 40 and 80 s; the status counts n of 5", async () => {
    const r = rig();
    await r.c.start();
    expect(r.calls).toEqual(["signin"]);
    expect(r.c.getView().retrying).toEqual({ attempt: 1, of: 5 });

    const waits = [5_000, 10_000, 20_000, 40_000];
    for (const [index, wait] of waits.entries()) {
      await advance(wait - 1);
      expect(retries(r)).toBe(index); // not yet
      await advance(1);
      expect(retries(r)).toBe(index + 1);
      expect(r.c.getView().retrying).toEqual({ attempt: index + 2, of: 5 });
    }
    await advance(79_999);
    expect(retries(r)).toBe(4);
    await advance(1);
    expect(retries(r)).toBe(5);
    expect(r.calls).toEqual(["signin", "retry", "retry", "retry", "retry", "retry"]);
    r.c.stop();
  });

  it("each attempt reopens the changes the server refused, and the refusal itself counts as a failure", async () => {
    const r = rig(refused);
    await r.c.start();
    expect(r.c.getView().retrying).toEqual({ attempt: 1, of: 5 });
    await advance(5_000 + 10_000 + 20_000 + 40_000 + 80_000);
    expect(retries(r)).toBe(5);
    expect(r.retryBlocked).toHaveBeenCalledTimes(5);
    r.c.stop();
  });

  it("any success resets the count and returns to the normal poll; a later failure starts again at 5 s", async () => {
    const r = rig();
    await r.c.start();
    await advance(5_000); // attempt 1 fails
    await advance(10_000); // attempt 2 fails
    expect(r.c.getView().retrying).toEqual({ attempt: 3, of: 5 });
    r.answers.splice(0, r.answers.length, () => result()); // the server is back
    await advance(20_000); // attempt 3 succeeds
    expect(retries(r)).toBe(3);
    expect(r.c.getView().retrying).toBeUndefined();
    expect(r.c.getView().stalled).toBeUndefined();
    await advance(10 * 60_000); // nothing more is scheduled
    expect(retries(r)).toBe(3);

    // the poll is back: an interval tick runs again
    r.win.tick();
    await advance(0);
    expect(r.calls.at(-1)).toBe("interval");

    // the next failure starts a fresh sequence at 5 s
    r.answers.splice(0, r.answers.length, noAnswer);
    r.win.tick();
    await advance(0);
    expect(r.c.getView().retrying).toEqual({ attempt: 1, of: 5 });
    const before = retries(r);
    await advance(5_000);
    expect(retries(r)).toBe(before + 1);
    r.c.stop();
  });
});

describe("automatic re-sync · while the sequence runs", () => {
  it("the poll, focus, visibility and a local change start no extra runs", async () => {
    const r = rig(serverDown);
    await r.c.start();
    const count = r.calls.length;
    r.win.emit("focus");
    r.doc.emit();
    r.win.tick();
    r.c.documentsChanged();
    await advance(1_000);
    expect(r.calls).toHaveLength(count);
    r.c.stop();
  });

  it("an online event runs the next attempt at once, and that counts as the attempt", async () => {
    const r = rig();
    await r.c.start();
    await advance(1_000);
    r.win.emit("online");
    await advance(0);
    expect(r.calls).toEqual(["signin", "retry"]);
    expect(r.c.getView().retrying).toEqual({ attempt: 2, of: 5 });
    // the wait after attempt 1 is 10 s, counted from that attempt (not from the first failure)
    await advance(9_999);
    expect(retries(r)).toBe(1);
    await advance(1);
    expect(retries(r)).toBe(2);
    r.c.stop();
  });

  it("an expired sign-in is not a failure: no attempts", async () => {
    const r = rig(() => result({ error: new SyncError("signed-out", "expired") }));
    await r.c.start();
    expect(r.c.getView().retrying).toBeUndefined();
    await advance(10 * 60_000);
    expect(retries(r)).toBe(0);
    r.c.stop();
  });
});

describe("automatic re-sync · offline is not a failure", () => {
  it("while offline there are no attempts and no poll runs; the first online event syncs", async () => {
    setOnline(false);
    const r = rig();
    await r.c.start(); // the sign-in run itself
    expect(r.c.getView()).toMatchObject({ phase: "offline" });
    expect(r.c.getView().retrying).toBeUndefined();
    r.answers.splice(0, r.answers.length, () => result());
    await advance(10 * 60_000);
    r.win.tick();
    r.win.emit("focus");
    await advance(1_000);
    expect(r.calls).toEqual(["signin"]);

    setOnline(true);
    r.win.emit("online");
    await advance(0);
    expect(r.calls).toEqual(["signin", "online"]);
    expect(r.c.getView()).toMatchObject({ phase: "idle" });
    r.c.stop();
  });

  it("going offline in the middle of a sequence pauses it without using an attempt; online then runs the next one", async () => {
    const r = rig();
    await r.c.start();
    setOnline(false);
    await advance(5_000); // the wait ends while offline: nothing runs
    await advance(60_000);
    expect(retries(r)).toBe(0);
    expect(r.c.getView()).toMatchObject({ phase: "offline" });

    setOnline(true);
    r.win.emit("online");
    await advance(0);
    expect(retries(r)).toBe(1);
    expect(r.c.getView().retrying).toEqual({ attempt: 2, of: 5 });
    r.c.stop();
  });

  it("an attempt that fails because the device went offline does not count", async () => {
    const r = rig();
    await r.c.start();
    r.answers.splice(0, r.answers.length, () => {
      setOnline(false); // the connection drops while the attempt is in flight
      return noAnswer();
    });
    await advance(5_000);
    expect(retries(r)).toBe(1);
    expect(r.c.getView()).toMatchObject({ phase: "offline" });
    await advance(10 * 60_000);
    expect(retries(r)).toBe(1); // no timer, no attempts
    setOnline(true);
    r.answers.splice(0, r.answers.length, () => result());
    r.win.emit("online");
    await advance(0);
    expect(r.c.getView().retrying).toBeUndefined();
    r.c.stop();
  });
});

describe("automatic re-sync · the fifth failed attempt stops sync", () => {
  async function stalledRig(): Promise<Rig> {
    const r = rig(serverDown);
    await r.c.start();
    await advance(5_000 + 10_000 + 20_000 + 40_000 + 80_000);
    return r;
  }

  it("is stalled: no retrying count, every automatic attempt and the poll stopped", async () => {
    const r = await stalledRig();
    expect(r.c.getView()).toMatchObject({ phase: "error", stalled: true });
    expect(r.c.getView().retrying).toBeUndefined();
    expect(r.win.timers.size).toBe(0); // the 8 s poll is gone
    const count = r.calls.length;
    expect(retries(r)).toBe(5);

    r.win.tick();
    r.win.emit("focus");
    r.win.emit("online");
    r.doc.emit();
    r.c.documentsChanged();
    await advance(60 * 60_000);
    expect(r.calls).toHaveLength(count);
    r.c.stop();
  });

  it("local changes still save on the device while stalled (nothing throws and nothing is sent)", async () => {
    const r = await stalledRig();
    const count = r.calls.length;
    r.c.observe({ diary: [], customFoods: [] }, { diary: [], customFoods: [] });
    await advance(60_000);
    expect(r.calls).toHaveLength(count);
    expect(r.c.getView().stalled).toBe(true);
    r.c.stop();
  });

  it("a reload (a new controller) starts fresh", async () => {
    const r = await stalledRig();
    r.c.stop();
    const fresh = rig(() => result());
    await fresh.c.start();
    expect(fresh.c.getView().stalled).toBeUndefined();
    expect(fresh.c.getView().retrying).toBeUndefined();
    expect(fresh.calls).toEqual(["signin"]);
    fresh.c.stop();
  });
});

describe("the controller has no retry()", () => {
  it("exposes no retry entry point", async () => {
    const r = rig(() => result());
    expect((r.c as unknown as Record<string, unknown>).retry).toBeUndefined();
    r.c.stop();
  });
});

/* ------------------------------------------------------------------ UI */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = vi.hoisted(() => ({ view: {} as Record<string, unknown>, native: false }));
vi.mock("../src/lib/webRoutes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/webRoutes")>()),
  isNativeShell: () => fake.native,
}));

const BASE = {
  phase: "error" as const,
  lastSyncedAt: null,
  moreToPull: false,
  pendingCount: 1,
  blockedCount: 0,
  error: { kind: "server", message: "x" },
  roundTripConfirmed: true,
  migration: "none" as const,
};

describe("status copy", () => {
  afterEach(() => {
    fake.native = false;
  });

  it("while retrying: \"Couldn't sync · trying again (n of 5)\"", () => {
    for (const n of [1, 2, 3, 4, 5]) {
      expect(describeSync({ ...BASE, retrying: { attempt: n, of: 5 } }).title).toBe(`Couldn't sync · trying again (${n} of 5)`);
    }
  });

  it("stalled: the web says reload, the native app says close and reopen", () => {
    expect(describeSync({ ...BASE, stalled: true }).title).toBe("Sync stopped. Reload the page to try again.");
    fake.native = true;
    expect(describeSync({ ...BASE, stalled: true }).title).toBe("Sync stopped. Close and reopen Mike to try again.");
  });

  it("offline reads \"Offline · changes saved on this device\", even when a sequence is paused", () => {
    expect(describeSync({ ...BASE, phase: "offline", retrying: { attempt: 2, of: 5 } }).title).toBe("Offline · changes saved on this device");
  });
});

describe("the stopped-sync notice", () => {
  it("is the same sentence, can be dismissed, and has no other button", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const dismiss = vi.fn();
    await act(async () => root.render(createElement(SyncStalledNotice, { onDismiss: dismiss })));
    expect(host.textContent).toContain("Sync stopped. Reload the page to try again.");
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute("aria-label")).toBe("Dismiss");
    await act(async () => buttons[0].click());
    expect(dismiss).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    host.remove();
  });

  it("Dismiss hands focus back to where it was, never to <body>", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const before = document.createElement("button");
    before.textContent = "Quick log";
    document.body.appendChild(before);
    const root = createRoot(host);
    await act(async () => root.render(createElement(SyncStalledNotice, { onDismiss: () => root.render(createElement("span")) })));
    before.focus();
    const close = host.querySelector("button")!;
    close.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: before }));
    close.focus();
    await act(async () => close.click());
    expect(document.activeElement).toBe(before);
    await act(async () => root.unmount());
    host.remove();
    before.remove();
  });

  it("native says close and reopen", async () => {
    fake.native = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(SyncStalledNotice, { onDismiss: () => undefined })));
    expect(host.textContent).toContain("Sync stopped. Close and reopen Mike to try again.");
    await act(async () => root.unmount());
    host.remove();
    fake.native = false;
  });
});

/* ------------------------------------------------------------------ the provider, end to end */

let latest: SyncStatusApi;
function Probe(): ReactNode {
  latest = useSyncStatus();
  return createElement("div", null, createElement(SyncStatusLine), createElement(SyncStatusPanel));
}

describe("provider: a server that never answers well", () => {
  it("retries 5 times, stops, shows the notice ONCE, and dismissing it does not restart sync", async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    window.localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({ accessToken: "token", refreshToken: "r", expiresAt: Date.now() + 3_600_000 * 24, user: { id: OWNER, email: "test@example.invalid" } }));
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } }));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SyncProvider, { config: { url: BASE_URL, anonKey: ANON }, fetchImpl: fetchSpy as unknown as typeof fetch, enqueueDelayMs: 0 }, createElement(Probe)))),
      );
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(latest.retrying).toEqual({ attempt: 1, of: 5 });
    expect(host.textContent).toContain("Couldn't sync · trying again (1 of 5)");
    expect(host.textContent).not.toContain("Retry");
    expect(host.querySelector('[data-testid="sync-stalled-notice"]')).toBeNull();

    await act(async () => void (await vi.advanceTimersByTimeAsync(155_000)));
    expect(latest.stalled).toBe(true);
    const notices = host.ownerDocument.querySelectorAll('[data-testid="sync-stalled-notice"]');
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toContain("Sync stopped. Reload the page to try again.");
    expect(host.textContent).toContain("Sync stopped. Reload the page to try again.");
    expect([...document.querySelectorAll("button")].some((b) => /retry/i.test(b.textContent ?? ""))).toBe(false);

    const requests = fetchSpy.mock.calls.length;
    await act(async () => (document.querySelector('[data-testid="sync-stalled-notice"] button') as HTMLButtonElement).click());
    expect(document.querySelector('[data-testid="sync-stalled-notice"]')).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(10 * 60_000)));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(fetchSpy.mock.calls.length).toBe(requests); // no restart
    expect(document.querySelector('[data-testid="sync-stalled-notice"]')).toBeNull(); // and it never comes back
    expect(latest.stalled).toBe(true);

    await act(async () => root.unmount());
    host.remove();
    window.localStorage.clear();
    vi.useRealTimers();
  });
});
