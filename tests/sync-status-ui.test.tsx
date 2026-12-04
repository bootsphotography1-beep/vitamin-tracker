import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  describeSync,
  describeSyncData,
  formatSyncTime,
  SyncStatusLine,
  SyncStatusPanel,
} from "../src/components/SyncStatus";
import type { SyncViewState } from "../src/lib/sync";

// The hook is replaced with a fake whose value each test sets. The components only read the hook.
const fake = vi.hoisted(() => ({
  view: {} as Record<string, unknown>,
  syncNow: vi.fn(async () => undefined),
}));

vi.mock("../src/state/SyncContext", () => ({
  useSyncStatus: () => ({ ...fake.view, syncNow: fake.syncNow }),
}));

const BASE: SyncViewState = {
  phase: "idle",
  lastSyncedAt: null,
  moreToPull: false,
  pendingCount: 0,
  blockedCount: 0,
  error: null,
  roundTripConfirmed: false,
  migration: "none",
};

function view(patch: Partial<SyncViewState>): SyncViewState {
  return { ...BASE, ...patch };
}

/** A local-time instant on the same day as `now`, so the time shows as "2:41 PM" style. */
function todayAt(hour: number, minute: number): { ms: number; now: number } {
  const now = new Date();
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
  return { ms: at.getTime(), now: now.getTime() };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

async function render(ui: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(ui));
}

async function rerender(ui: React.ReactElement) {
  await act(async () => root.render(ui));
}

function buttons(): HTMLButtonElement[] {
  return [...host.querySelectorAll("button")];
}

function button(label: string): HTMLButtonElement | undefined {
  return buttons().find((el) => el.textContent?.trim() === label);
}

function liveText(): string {
  return host.querySelector("[aria-live='polite']")?.textContent ?? "";
}

beforeEach(() => {
  fake.view = { ...BASE, phase: "disabled" };
  fake.syncNow.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("native app wording (iPhone/iPad shell says 'this device', web keeps 'this browser')", () => {
  afterEach(() => {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });
  function asNative() {
    (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" };
  }

  it("guest title and You-page sentence say 'this device' on native", () => {
    asNative();
    expect(describeSync(view({ phase: "disabled" })).title).toBe("Stored on this device only");
    expect(describeSyncData(view({ phase: "disabled" }))).toBe("Stored on this device only. Sign in to sync your diary to your account.");
  });

  it("pending and synced sentences never say 'browser' on native", () => {
    asNative();
    const pending = describeSync(view({ phase: "idle", roundTripConfirmed: false })).detail;
    expect(pending).toContain("stored in this device");
    expect(pending).not.toMatch(/browser/);
    const synced = describeSyncData(view({ phase: "idle", roundTripConfirmed: true, lastSyncedAt: 1 }));
    expect(synced).toContain("A copy also stays on this device.");
    expect(synced).not.toMatch(/browser/);
  });

  it("web keeps the browser wording", () => {
    expect(describeSync(view({ phase: "disabled" })).title).toBe("Stored in this browser only");
    expect(describeSyncData(view({ phase: "idle", roundTripConfirmed: true, lastSyncedAt: 1 }))).toContain("A copy also stays in this browser.");
  });
});

describe("describeSync (one entry per phase)", () => {
  it("guest (phase disabled): local-only copy, lock icon, no controls", () => {
    const d = describeSync(view({ phase: "disabled" }));
    expect(d.key).toBe("local");
    expect(d.title).toBe("Stored in this browser only");
  });

  it("signed in, first round trip not confirmed: honest interim, never 'Synced to your account'", () => {
    const d = describeSync(view({ phase: "idle", roundTripConfirmed: false }));
    expect(d.key).toBe("pending");
    expect(d.title).toBe("Signed in — first sync pending");
    expect(`${d.title} ${d.detail}`).not.toContain("Synced to your account");
  });

  it("signed in, confirmed and idle: 'Synced · <time>' with the account copy", () => {
    const { ms, now } = todayAt(14, 41);
    const d = describeSync(view({ phase: "idle", roundTripConfirmed: true, lastSyncedAt: ms }), now);
    expect(d.key).toBe("synced");
    expect(d.title).toBe(`Synced · ${formatSyncTime(ms, now)}`);
    expect(d.title).toMatch(/^Synced · \d{1,2}:41\s?[AP]M$/);
    expect(d.detail).toBe("Synced to your account");
  });

  it("syncing, and a pull that stopped at its page cap, both read 'Syncing…' with a spinning glyph", () => {
    const a = describeSync(view({ phase: "syncing", roundTripConfirmed: true }));
    expect(a.key).toBe("syncing");
    expect(a.title).toBe("Syncing…");
    expect(a.spin).toBe(true);
    const b = describeSync(view({ phase: "idle", roundTripConfirmed: true, moreToPull: true }));
    expect(b.key).toBe("syncing");
    expect(b.detail).toMatch(/more changes/);
  });

  it("offline: 'Offline · changes saved on this device' and says how many changes wait", () => {
    const d = describeSync(view({ phase: "offline", pendingCount: 3 }));
    expect(d.key).toBe("offline");
    expect(d.title).toBe("Offline · changes saved on this device");
    expect(d.detail).toBe("3 changes saved here. They sync as soon as you're back online.");
    expect(describeSync(view({ phase: "offline", pendingCount: 0 })).detail).toMatch(/back online/);
  });

  it("error: human message only, no raw error text, and no manual control (the backoff retries by itself)", () => {
    const d = describeSync(view({ phase: "error", error: { kind: "http-500", message: "ERR_42 token=abc123" } }));
    expect(d.key).toBe("error");
    expect(d.title).toBe("Error");
    expect(d.signInAgain).toBe(false);
    expect(d.detail).toMatch(/will try again/);
    expect(`${d.title} ${d.detail}`).not.toMatch(/ERR_42|token|abc123|http-500/);
  });

  it("refused changes (blockedCount > 0) count as an error that is tried again automatically, with no Retry", () => {
    const d = describeSync(view({ phase: "idle", blockedCount: 2, roundTripConfirmed: true }));
    expect(d.key).toBe("error");
    expect(d.detail).toMatch(/2 changes/);
    expect(d.detail).toMatch(/again automatically/);
    expect(d.detail).not.toMatch(/Retry/);
  });

  it("expired sign-in offers 'Sign in again'", () => {
    const d = describeSync(view({ phase: "error", error: { kind: "signed-out", message: "x" } }));
    expect(d.signInAgain).toBe(true);
    expect(d.detail).toBe("Your sign-in expired. Sign in again to sync.");
  });
});

describe("copy rule", () => {
  it("'Synced to your account' never appears before roundTripConfirmed, in any phase", () => {
    const phases: SyncViewState["phase"][] = ["idle", "syncing", "offline", "error"];
    for (const phase of phases) {
      const d = describeSync(view({ phase, lastSyncedAt: 1, roundTripConfirmed: false, pendingCount: 1 }));
      expect(`${d.title} ${d.detail}`).not.toContain("Synced to your account");
    }
    expect(describeSyncData(view({ phase: "idle", roundTripConfirmed: false }))).not.toContain("Synced to your account");
  });

  it("the You data sentence changes to the account copy only once confirmed", () => {
    expect(describeSyncData(view({ phase: "disabled" }))).toBe("Stored in this browser only. Sign in to sync your diary to your account.");
    expect(describeSyncData(view({ phase: "idle", roundTripConfirmed: true, lastSyncedAt: 1 }))).toMatch(/^Synced to your account/);
    expect(describeSyncData(view({ phase: "idle", roundTripConfirmed: false }))).toMatch(/^Signed in — first sync pending/);
  });
});

describe("SyncStatusPanel", () => {
  it("guest: local-only copy and NO sync controls", async () => {
    fake.view = { ...BASE, phase: "disabled" };
    await render(<SyncStatusPanel />);
    expect(host.textContent).toContain("Stored in this browser only");
    expect(buttons()).toHaveLength(0);
  });

  it("synced: shows the time and the account copy, and no buttons at all", async () => {
    const { ms } = todayAt(9, 5);
    fake.view = { ...BASE, phase: "idle", roundTripConfirmed: true, lastSyncedAt: ms };
    await render(<SyncStatusPanel />);
    expect(host.textContent).toContain("Synced to your account");
    expect(host.querySelector(".sync-status-title")?.textContent).toMatch(/Synced · \d{1,2}:05\s?[AP]M/);
    expect(button("Sync now")).toBeUndefined();
    expect(button("Retry")).toBeUndefined();
    expect(buttons()).toHaveLength(0);
  });

  it("syncing: no Sync now and no Retry", async () => {
    fake.view = { ...BASE, phase: "syncing", roundTripConfirmed: true };
    await render(<SyncStatusPanel />);
    expect(host.textContent).toContain("Syncing…");
    expect(button("Sync now")).toBeUndefined();
    expect(button("Retry")).toBeUndefined();
  });

  it("error with nothing refused: no button at all (the backoff retries by itself)", async () => {
    fake.view = { ...BASE, phase: "error", error: { kind: "http-500", message: "raw" }, roundTripConfirmed: true };
    await render(<SyncStatusPanel />);
    expect(host.textContent).toContain("Error");
    expect(host.textContent).not.toContain("raw");
    expect(buttons()).toHaveLength(0);
  });

  it("changes the account refused: no Retry and no Sync now (it tries again by itself)", async () => {
    fake.view = { ...BASE, phase: "idle", blockedCount: 1, roundTripConfirmed: true };
    await render(<SyncStatusPanel />);
    expect(button("Sync now")).toBeUndefined();
    expect(button("Retry")).toBeUndefined();
    expect(buttons()).toHaveLength(0);
    expect(host.textContent).not.toMatch(/retry to send|open You to retry/i);
  });

  it("expired sign-in: 'Sign in again' is offered and opens sign-in", async () => {
    const onSignIn = vi.fn();
    fake.view = { ...BASE, phase: "error", error: { kind: "signed-out", message: "x" } };
    await render(<SyncStatusPanel onSignIn={onSignIn} />);
    expect(button("Retry")).toBeUndefined();
    await act(async () => button("Sign in again")?.click());
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it("offline: says it will sync, with no button", async () => {
    fake.view = { ...BASE, phase: "offline", pendingCount: 2 };
    await render(<SyncStatusPanel />);
    expect(host.textContent).toContain("Offline · changes saved on this device");
    expect(host.textContent).toContain("2 changes saved here");
    expect(button("Sync now")).toBeUndefined();
    expect(buttons()).toHaveLength(0);
  });

  it("the spinning glyph carries a class; motion is removed by the stylesheet's reduced-motion rule", async () => {
    fake.view = { ...BASE, phase: "syncing", roundTripConfirmed: true };
    await render(<SyncStatusPanel />);
    expect(host.querySelector(".sync-status-glyph--spin")).not.toBeNull();
  });
});

describe("SyncStatusLine (rail)", () => {
  it("is a compact line with a polite live region, and announces a problem but not a routine sync", async () => {
    fake.view = { ...BASE, phase: "idle", roundTripConfirmed: true, lastSyncedAt: todayAt(8, 0).ms };
    await render(<SyncStatusLine />);
    const region = host.querySelector("[aria-live='polite']");
    expect(region?.getAttribute("role")).toBe("status");
    expect(liveText()).toBe("");

    fake.view = { ...BASE, phase: "syncing", roundTripConfirmed: true };
    await rerender(<SyncStatusLine />);
    expect(liveText()).toBe("");

    fake.view = { ...BASE, phase: "idle", roundTripConfirmed: true, lastSyncedAt: todayAt(8, 1).ms };
    await rerender(<SyncStatusLine />);
    expect(liveText()).toBe("");

    fake.view = { ...BASE, phase: "offline", pendingCount: 1 };
    await rerender(<SyncStatusLine />);
    expect(liveText()).toBe("Offline. Changes are saved on this device and sync when you're back online.");

    fake.view = { ...BASE, phase: "idle", roundTripConfirmed: true, lastSyncedAt: todayAt(8, 2).ms };
    await rerender(<SyncStatusLine />);
    expect(liveText()).toBe("Back in sync.");
  });

  it("guest line says it is stored in this browser only", async () => {
    fake.view = { ...BASE, phase: "disabled" };
    await render(<SyncStatusLine />);
    expect(host.textContent).toContain("Stored in this browser only");
    expect(buttons()).toHaveLength(0);
  });
});
