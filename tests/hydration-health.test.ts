import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPLE_HEALTH_ENABLED_KEY } from "../src/lib/appleHealth";
import {
  APPLE_HEALTH_WATER_ASKED_KEY,
  APPLE_HEALTH_WATER_WRITE_KEY,
  APPLE_HEALTH_WATER_WRITTEN_KEY,
  canWriteAppleHealthWater,
  isAppleHealthWaterWriteEnabled,
  setAppleHealthWaterWriteEnabled,
  startAppleHealthWaterSync,
  waterSampleTimestampIso,
} from "../src/lib/appleHealthWater";
import { HYDRATION_LOG_EVENT, type HydrationLogDetail, type WaterEntry } from "../src/lib/hydration";

/* The water mirror must never make logging wait for or fail because of
 * Health: every assertion here runs the sync against a mocked bridge and
 * checks what reached (or did not reach) it. */

interface WaterPluginMock {
  saveWater: ReturnType<typeof vi.fn>;
  deleteWater: ReturnType<typeof vi.fn>;
  requestWaterAccess: ReturnType<typeof vi.fn>;
}

function installPlugin(overrides: Partial<WaterPluginMock> = {}): WaterPluginMock {
  const mock: WaterPluginMock = {
    saveWater: vi.fn(async () => ({ saved: true, status: "ok" })),
    deleteWater: vi.fn(async () => ({ deleted: true })),
    requestWaterAccess: vi.fn(async () => undefined),
    ...overrides,
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    Plugins: { MikeHealth: mock },
  };
  return mock;
}

function removeCapacitor(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function makeEntry(overrides: Partial<WaterEntry> = {}): WaterEntry {
  const at = overrides.at ?? Date.now();
  return { id: "w-1", date: localDayKey(new Date(at)), ml: 250, at, ...overrides };
}

function dispatchLog(detail: HydrationLogDetail): void {
  window.dispatchEvent(new CustomEvent<HydrationLogDetail>(HYDRATION_LOG_EVENT, { detail }));
}

/** Let the sync's promise queue drain (all mocks resolve immediately). */
async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

describe("Apple Health water write mirror", () => {
  let stops: Array<() => void> = [];

  const start = (): (() => void) => {
    const stop = startAppleHealthWaterSync();
    stops.push(stop);
    return stop;
  };

  beforeEach(() => {
    window.localStorage.clear();
    stops = [];
  });

  afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
    removeCapacitor();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("follows the connection until the person chooses explicitly", () => {
    expect(isAppleHealthWaterWriteEnabled()).toBe(false);
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    expect(isAppleHealthWaterWriteEnabled()).toBe(true);
    setAppleHealthWaterWriteEnabled(false);
    expect(isAppleHealthWaterWriteEnabled()).toBe(false);
    window.localStorage.removeItem(APPLE_HEALTH_ENABLED_KEY);
    expect(isAppleHealthWaterWriteEnabled()).toBe(false);
    setAppleHealthWaterWriteEnabled(true);
    expect(isAppleHealthWaterWriteEnabled()).toBe(true);
  });

  it("canWriteAppleHealthWater is true only on native iOS with saveWater", () => {
    expect(canWriteAppleHealthWater()).toBe(false);
    installPlugin();
    expect(canWriteAppleHealthWater()).toBe(true);
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "android",
      Plugins: { MikeHealth: { saveWater: async () => ({ saved: true }) } },
    };
    expect(canWriteAppleHealthWater()).toBe(false);
  });

  it("writes one saveWater with the right payload when connected and nothing stored", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin();
    start();
    const e = makeEntry({ id: "w-1", ml: 250 });
    dispatchLog({ type: "add", entry: e });
    await flush();
    expect(plugin.saveWater).toHaveBeenCalledTimes(1);
    expect(plugin.saveWater).toHaveBeenCalledWith({
      syncIdentifier: "mike-water-w-1",
      syncVersion: 1,
      milliliters: 250,
      timestampIso: new Date(e.at).toISOString(),
    });
    expect(plugin.deleteWater).not.toHaveBeenCalled();
  });

  it("add then immediate Undo ends with deleteWater after saveWater, in order", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const calls: string[] = [];
    const plugin = installPlugin({
      saveWater: vi.fn(async () => {
        calls.push("save");
        return { saved: true, status: "ok" };
      }),
      deleteWater: vi.fn(async () => {
        calls.push("delete");
        return { deleted: true };
      }),
    });
    start();
    const e = makeEntry({ id: "w-2" });
    dispatchLog({ type: "add", entry: e });
    dispatchLog({ type: "remove", entry: e });
    await flush();
    expect(calls).toEqual(["save", "delete"]);
    expect(plugin.deleteWater).toHaveBeenCalledWith({ syncIdentifier: "mike-water-w-2" });
  });

  it("does nothing in a browser and on a native build without the water methods", async () => {
    window.localStorage.setItem(APPLE_HEALTH_WATER_WRITE_KEY, "true");
    start();
    // Plain browser: no Capacitor global at all.
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-3" }) });
    await flush();
    expect(window.localStorage.getItem(APPLE_HEALTH_WATER_WRITTEN_KEY)).toBeNull();

    // Native bridge whose plugin predates the water methods.
    const requestWaterAccess = vi.fn(async () => undefined);
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: { MikeHealth: { requestWaterAccess } },
    };
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-4" }) });
    await flush();
    expect(requestWaterAccess).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(APPLE_HEALTH_WATER_WRITTEN_KEY)).toBeNull();
  });

  it("writes nothing when not connected and nothing is stored", async () => {
    const plugin = installPlugin();
    start();
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-5" }) });
    await flush();
    expect(plugin.saveWater).not.toHaveBeenCalled();
  });

  it("writes nothing when explicitly turned off, even while connected", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    setAppleHealthWaterWriteEnabled(false);
    const plugin = installPlugin();
    start();
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-6" }) });
    await flush();
    expect(plugin.saveWater).not.toHaveBeenCalled();
  });

  it("asks once per install on notDetermined, retries the save once, and never asks again", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin({
      saveWater: vi.fn(async () => ({ saved: false, status: "notDetermined" })),
    });
    start();
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-7" }) });
    await flush();
    expect(plugin.requestWaterAccess).toHaveBeenCalledTimes(1);
    expect(plugin.saveWater).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem(APPLE_HEALTH_WATER_ASKED_KEY)).toBe("true");

    dispatchLog({ type: "add", entry: makeEntry({ id: "w-8" }) });
    await flush();
    expect(plugin.requestWaterAccess).toHaveBeenCalledTimes(1);
    expect(plugin.saveWater).toHaveBeenCalledTimes(3);
  });

  it("stays quiet when access is denied", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin({
      saveWater: vi.fn(async () => ({ saved: false, status: "denied" })),
    });
    start();
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-9" }) });
    await flush();
    expect(plugin.saveWater).toHaveBeenCalledTimes(1);
    expect(plugin.requestWaterAccess).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(APPLE_HEALTH_WATER_WRITTEN_KEY)).toBeNull();
  });

  it("never surfaces a rejecting saveWater", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin({
      saveWater: vi.fn(async () => {
        throw new Error("bridge down");
      }),
    });
    start();
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-10" }) });
    await flush();
    expect(plugin.requestWaterAccess).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(APPLE_HEALTH_WATER_WRITTEN_KEY)).toBeNull();
  });

  it("uses noon local time for an entry whose log time falls on another day", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin();
    start();
    const past = new Date(Date.now() - 30 * 86_400_000);
    const e = makeEntry({ id: "w-11", date: localDayKey(past), at: Date.now() });
    dispatchLog({ type: "add", entry: e });
    await flush();
    expect(plugin.saveWater).toHaveBeenCalledTimes(1);
    const payload = plugin.saveWater.mock.calls[0][0] as { timestampIso: string };
    expect(payload.timestampIso).toBe(
      new Date(past.getFullYear(), past.getMonth(), past.getDate(), 12, 0, 0, 0).toISOString(),
    );
  });

  it("never writes a timestamp in the future", () => {
    const now = Date.now();
    const iso = waterSampleTimestampIso({ date: localDayKey(new Date(now)), at: now + 60_000 }, now);
    expect(Date.parse(iso)).toBeLessThanOrEqual(now);
  });

  it("uses a strictly higher sync version when an entry is re-added after Undo", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin();
    start();
    const e = makeEntry({ id: "w-12" });
    dispatchLog({ type: "add", entry: e });
    await flush();
    dispatchLog({ type: "remove", entry: e });
    await flush();
    dispatchLog({ type: "add", entry: e });
    await flush();
    expect(plugin.saveWater).toHaveBeenCalledTimes(2);
    const first = plugin.saveWater.mock.calls[0][0] as { syncVersion: number };
    const second = plugin.saveWater.mock.calls[1][0] as { syncVersion: number };
    expect(first.syncVersion).toBe(1);
    expect(second.syncVersion).toBeGreaterThan(first.syncVersion);
  });

  it("does not double-write when start is called twice", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin();
    start();
    start();
    dispatchLog({ type: "add", entry: makeEntry({ id: "w-13" }) });
    await flush();
    expect(plugin.saveWater).toHaveBeenCalledTimes(1);
  });

  it("still deletes a written sample after the setting is turned off, and skips entries never written", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const plugin = installPlugin();
    start();
    const written = makeEntry({ id: "w-14" });
    dispatchLog({ type: "add", entry: written });
    await flush();
    setAppleHealthWaterWriteEnabled(false);
    dispatchLog({ type: "remove", entry: written });
    dispatchLog({ type: "remove", entry: makeEntry({ id: "w-15" }) });
    await flush();
    expect(plugin.deleteWater).toHaveBeenCalledTimes(1);
    expect(plugin.deleteWater).toHaveBeenCalledWith({ syncIdentifier: "mike-water-w-14" });
  });

  it("registers the three water methods in the Swift plugin", () => {
    const swift = readFileSync(join(process.cwd(), "native/ios/App/App/MikeHealthPlugin.swift"), "utf8");
    for (const name of ["requestWaterAccess", "saveWater", "deleteWater"]) {
      expect(swift).toContain(`CAPPluginMethod(name: "${name}"`);
    }
  });
});
