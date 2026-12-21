import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "mike.device-prefs.v1";
const RETIRED = "mike.v7.buddy";
const EMPTY = { glp1: null, glp1Schedule: null, agentRowDismissed: false };

beforeEach(() => {
  window.localStorage.clear();
  vi.resetModules();
});
afterEach(() => window.localStorage.clear());

const load = () => import("../src/state/devicePrefs");

describe("devicePrefs", () => {
  it("starts empty and writes nothing", async () => {
    expect((await load()).getDevicePrefs()).toEqual(EMPTY);
    expect(window.localStorage.length).toBe(0);
  });

  it("merges patches, persists them and restores them on load", async () => {
    const first = await load();
    first.setDevicePrefs({ agentRowDismissed: true });
    first.setDevicePrefs({ glp1: "yes", glp1Schedule: "weekly" });
    const saved = { glp1: "yes", glp1Schedule: "weekly", agentRowDismissed: true };
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual(saved);
    vi.resetModules();
    expect((await load()).getDevicePrefs()).toEqual(saved);
  });

  it("rejects invalid stored values and corrupt JSON", async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ glp1: "maybe", glp1Schedule: "hourly", agentRowDismissed: "true" }));
    expect((await load()).getDevicePrefs()).toEqual(EMPTY);
    window.localStorage.setItem(KEY, "{not json");
    vi.resetModules();
    expect((await load()).getDevicePrefs()).toEqual(EMPTY);
  });
});

describe("records from builds that had buddies", () => {
  it("carries the GLP-1 answers and the dismissed row over, and drops everything about the buddy", async () => {
    window.localStorage.setItem(RETIRED, JSON.stringify({ buddy: "ringo", glp1: "yes", glp1Schedule: "daily", introDone: true, agentRowDismissed: true }));
    window.localStorage.setItem("mike.v7.mascot", JSON.stringify({ settings: { show: true } }));
    const kept = { glp1: "yes", glp1Schedule: "daily", agentRowDismissed: true };
    expect((await load()).getDevicePrefs()).toEqual(kept);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual(kept);
    expect(window.localStorage.getItem(RETIRED)).toBeNull();
    expect(window.localStorage.getItem("mike.v7.mascot")).toBeNull();
  });

  it("never lets an old record replace newer answers", async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ glp1: "no", glp1Schedule: null, agentRowDismissed: false }));
    window.localStorage.setItem(RETIRED, JSON.stringify({ glp1: "yes", glp1Schedule: "daily" }));
    expect((await load()).getDevicePrefs().glp1).toBe("no");
  });

  it("keeps the old record, and still uses its answers, when the new one cannot be saved", async () => {
    window.localStorage.setItem(RETIRED, JSON.stringify({ glp1: "yes", glp1Schedule: "weekly" }));
    const real = window.localStorage;
    const full = {
      getItem: (key: string) => real.getItem(key),
      setItem: () => { throw new Error("full"); },
      removeItem: (key: string) => real.removeItem(key),
    };
    const own = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", { configurable: true, value: full });
    try {
      expect((await load()).getDevicePrefs()).toMatchObject({ glp1: "yes", glp1Schedule: "weekly" });
      expect(real.getItem(RETIRED)).not.toBeNull();
    } finally {
      if (own) Object.defineProperty(window, "localStorage", own);
      else delete (window as unknown as { localStorage?: Storage }).localStorage;
    }
  });
});
