import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "mike.v7.buddy";

beforeEach(() => {
  window.localStorage.clear();
  vi.resetModules();
});
afterEach(() => window.localStorage.clear());

async function load() {
  return import("../src/state/buddyStore");
}

describe("buddyStore", () => {
  it("starts empty", async () => {
    const { getBuddyPrefs } = await load();
    expect(getBuddyPrefs()).toEqual({ buddy: null, glp1: null, glp1Schedule: null, introDone: false, agentRowDismissed: false });
  });

  it("sets, gets and merges patches", async () => {
    const { getBuddyPrefs, setBuddyPrefs } = await load();
    setBuddyPrefs({ buddy: "sprig" });
    setBuddyPrefs({ glp1: "yes", glp1Schedule: "weekly" });
    expect(getBuddyPrefs()).toEqual({ buddy: "sprig", glp1: "yes", glp1Schedule: "weekly", introDone: false, agentRowDismissed: false });
  });

  it("persists to localStorage under mike.v7.buddy and restores on load", async () => {
    const first = await load();
    first.setBuddyPrefs({ buddy: "ringo", introDone: true });
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toMatchObject({ buddy: "ringo", introDone: true });
    vi.resetModules();
    const second = await load();
    expect(second.getBuddyPrefs()).toMatchObject({ buddy: "ringo", introDone: true });
  });

  it("rejects invalid stored values", async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ buddy: "dragon", glp1: "maybe", glp1Schedule: "hourly", introDone: "yes" }));
    const { getBuddyPrefs } = await load();
    expect(getBuddyPrefs()).toEqual({ buddy: null, glp1: null, glp1Schedule: null, introDone: false, agentRowDismissed: false });
  });

  it("remembers that the Log with your agent row was dismissed, and only a real true counts", async () => {
    const first = await load();
    first.setBuddyPrefs({ agentRowDismissed: true });
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toMatchObject({ agentRowDismissed: true });
    vi.resetModules();
    const second = await load();
    expect(second.getBuddyPrefs().agentRowDismissed).toBe(true);
    window.localStorage.setItem(KEY, JSON.stringify({ agentRowDismissed: "true" }));
    vi.resetModules();
    const third = await load();
    expect(third.getBuddyPrefs().agentRowDismissed).toBe(false);
  });

  it("falls back to empty on corrupt JSON", async () => {
    window.localStorage.setItem(KEY, "{not json");
    const { getBuddyPrefs } = await load();
    expect(getBuddyPrefs().buddy).toBeNull();
  });
});
