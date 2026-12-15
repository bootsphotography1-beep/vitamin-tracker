/* Build 153 round 2 · quiet sync (owner, 2026-12-14: "Remove the always-on 'syncing' indicator. Show only a small
 * error state when a sync fails"). Routine states show nothing; a failed sync shows one small warning line. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moreAccountDetail } from "../src/components/more/accountModel";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SyncStatusLine, accountDetail, describeSync, syncProblem } from "../src/components/SyncStatus";
import type { SyncViewState } from "../src/lib/sync";

const fake = vi.hoisted(() => ({ view: {} as Record<string, unknown> }));
vi.mock("../src/state/SyncContext", () => ({
  useSyncStatus: () => ({ ...fake.view }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE: SyncViewState = {
  phase: "idle",
  lastSyncedAt: null,
  moreToPull: false,
  pendingCount: 0,
  blockedCount: 0,
  error: null,
  roundTripConfirmed: true,
  migration: "none",
};
const view = (patch: Partial<SyncViewState>): SyncViewState => ({ ...BASE, ...patch });
const NOW = new Date(2026, 11, 14, 14, 41).getTime();

let host: HTMLDivElement;
let root: Root;
async function render(ui: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(ui));
}

beforeEach(() => {
  fake.view = { ...BASE };
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("syncProblem: a phrase only when a sync actually failed", () => {
  it("is null for every routine state", () => {
    const routine: Partial<SyncViewState>[] = [
      { phase: "idle", lastSyncedAt: NOW },
      { phase: "syncing" },
      { phase: "idle", moreToPull: true },
      { phase: "idle", roundTripConfirmed: false },
      { phase: "offline", pendingCount: 3 },
      { phase: "disabled" },
    ];
    for (const patch of routine) expect(syncProblem(view(patch), NOW), JSON.stringify(patch)).toBeNull();
  });

  it("names the failure in a few words", () => {
    expect(syncProblem(view({ phase: "error" }), NOW)).toBe("Couldn't sync");
    expect(syncProblem(view({ blockedCount: 2 }), NOW)).toBe("Couldn't sync");
    expect(syncProblem(view({ phase: "error", retrying: { attempt: 2, of: 5 } } as Partial<SyncViewState>), NOW)).toBe("Couldn't sync");
    expect(syncProblem(view({ stalled: true } as Partial<SyncViewState>), NOW)).toBe("Sync stopped");
    expect(syncProblem(view({ phase: "error", error: { kind: "signed-out" } } as Partial<SyncViewState>), NOW)).toBe("Sign in again to sync");
  });

  it("agrees with the full description: a problem exactly when the panel says error", () => {
    const states: Partial<SyncViewState>[] = [
      { phase: "idle", lastSyncedAt: NOW }, { phase: "syncing" }, { phase: "offline" }, { phase: "error" }, { blockedCount: 1 },
    ];
    for (const patch of states) {
      const v = view(patch);
      expect(syncProblem(v, NOW) !== null).toBe(describeSync(v, NOW).key === "error");
    }
  });
});

describe("the rail line is quiet while sync works", () => {
  const visibleLine = () => host.querySelector(".sync-status-rail-line");
  const rail = () => host.querySelector<HTMLElement>(".sync-status-rail")!;

  it.each([
    ["synced", { phase: "idle", lastSyncedAt: NOW }],
    ["syncing", { phase: "syncing" }],
    ["first sync pending", { phase: "idle", roundTripConfirmed: false }],
    ["offline", { phase: "offline", pendingCount: 2 }],
  ])("%s: no visible line, no glyph, and the live region stays", async (_name, patch) => {
    fake.view = { ...BASE, ...patch };
    await render(<SyncStatusLine />);
    expect(visibleLine()).toBeNull();
    expect(host.querySelector(".sync-status-glyph")).toBeNull();
    expect(host.querySelector(".sync-status-glyph--spin")).toBeNull();
    expect(rail().dataset.syncQuiet).toBe("true");
    expect(host.querySelector("[aria-live='polite']")).not.toBeNull();
    expect(host.textContent).not.toMatch(/Syncing|Synced|pending|Offline/);
  });

  it("a failed sync shows one small warning line", async () => {
    fake.view = { ...BASE, phase: "error" };
    await render(<SyncStatusLine />);
    expect(rail().dataset.syncQuiet).toBeUndefined();
    expect(rail().dataset.syncState).toBe("error");
    expect(visibleLine()?.textContent).toBe("Couldn't sync");
    expect(host.querySelector(".sync-status-glyph--error")).not.toBeNull();
  });

  it("a retry or a stopped sync keeps its count or its instruction", async () => {
    fake.view = { ...BASE, phase: "error", retrying: { attempt: 2, of: 5 } };
    await render(<SyncStatusLine />);
    expect(visibleLine()?.textContent).toBe("Couldn't sync · trying again (2 of 5)");
  });

  it("an expired sign-in says what to do, not just 'Error'", async () => {
    fake.view = { ...BASE, phase: "error", error: { kind: "signed-out" } };
    await render(<SyncStatusLine />);
    expect(visibleLine()?.textContent).toBe("Sign in again to sync");
  });

  it("a guest keeps the storage note (it is not a sync indicator)", async () => {
    fake.view = { ...BASE, phase: "disabled" };
    await render(<SyncStatusLine />);
    expect(visibleLine()?.textContent).toContain("Stored in this browser only");
  });
});

describe("the phone's Account row", () => {
  it("shows who is signed in, no sync status, and a warning notice only on failure", () => {
    expect(accountDetail("fin@example.com", view({ phase: "syncing" }))).toBe("fin@example.com");
    expect(accountDetail("fin@example.com", view({ phase: "idle", lastSyncedAt: NOW }))).toBe("fin@example.com");
    expect(accountDetail(null, view({ phase: "offline" }))).toBe("Signed in on this device");
    // Not backed up at all is about where the diary lives, so it stays.
    expect(accountDetail("fin@example.com", view({ phase: "disabled" }))).toBe("fin@example.com · Not backed up");

    // More's Account row (More/You pass): how you signed in, quiet about routine sync, a notice only on failure.
    expect(moreAccountDetail(true, true, view({ phase: "syncing" }))).toBe("Signed in with Apple");
    expect(moreAccountDetail(false, true, view({ phase: "idle", lastSyncedAt: NOW }))).toBe("Signed in with email");
    expect(moreAccountDetail(false, false, view({ phase: "disabled" }))).toBe("Signed in on this device · Not backed up");
    const src = readFileSync(resolve(__dirname, "../src/components/PreferencesScreen.tsx"), "utf8");
    expect(src).toContain("notice={signedIn ? syncProblem(sync) : null}");
    const ui = readFileSync(resolve(__dirname, "../src/components/more/MoreUi.tsx"), "utf8");
    expect(ui).toContain('className="mo-row-notice"');
  });
});
