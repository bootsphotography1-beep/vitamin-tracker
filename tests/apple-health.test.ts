import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_PLUGIN_NAME,
  deriveActivityFromWorkouts,
  isAppleHealthActivityOverrideEnabled,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  readAppleHealthActiveEnergy,
  readAppleHealthWorkoutSummary,
  readStoredAppleHealthWorkoutSummary,
  requestAppleHealthAccess,
  setAppleHealthEnabled,
  setAppleHealthActivityOverrideEnabled,
  writeStoredAppleHealthWorkoutSummary,
  type AppleHealthWorkoutSummary,
} from "../src/lib/appleHealth";

/* The Apple Health client is the web-side contract for the native plugin.
 * These assertions hold it to what it promises outside native iOS: no
 * invented data, no reads before the opt-in, no cached samples, and honest
 * permission errors. */

interface FakePlugin {
  availability: ReturnType<typeof vi.fn>;
  requestAccess: ReturnType<typeof vi.fn>;
  activeEnergy: ReturnType<typeof vi.fn>;
  workoutSummary?: ReturnType<typeof vi.fn>;
}

function fakePlugin(overrides: Partial<Record<keyof FakePlugin, unknown>> = {}): FakePlugin {
  return {
    availability: vi.fn(async () => ({ available: true })),
    requestAccess: vi.fn(async () => undefined),
    activeEnergy: vi.fn(async () => ({ kilocalories: 420 })),
    ...(overrides as FakePlugin),
  };
}

function installCapacitor(options: { platform?: string | null; plugin?: FakePlugin | null }): void {
  const w = window as unknown as { Capacitor?: unknown };
  const cap: Record<string, unknown> = {
    Plugins: options.plugin ? { [APPLE_HEALTH_PLUGIN_NAME]: options.plugin } : {},
  };
  if (options.platform !== undefined) cap.getPlatform = () => options.platform as string;
  w.Capacitor = cap;
}

function removeCapacitor(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

afterEach(() => {
  removeCapacitor();
  vi.restoreAllMocks();
});

const workoutSummary: AppleHealthWorkoutSummary = {
  status: "ready", days: 14, workoutCount: 8, totalMinutes: 320,
  workoutsPerWeek: 4, avgDailyActiveKcal: 400, lastWorkoutIso: "2026-11-25T14:00:00Z",
};

describe("Apple Health workout summaries", () => {
  it("reads the native workout payload with a 14-day default", async () => {
    const read = vi.fn(async () => workoutSummary);
    installCapacitor({ platform: "ios", plugin: fakePlugin({ workoutSummary: read }) });
    await expect(readAppleHealthWorkoutSummary()).resolves.toEqual(workoutSummary);
    expect(read).toHaveBeenCalledWith({ days: 14 });
  });

  it("uses frequency, weekly minutes and active energy to choose a level", () => {
    expect(deriveActivityFromWorkouts(workoutSummary)).toBe("moderate");
    expect(deriveActivityFromWorkouts({ ...workoutSummary, workoutCount: 1, workoutsPerWeek: 0.5, totalMinutes: 15, avgDailyActiveKcal: null })).toBe("sedentary");
    expect(deriveActivityFromWorkouts({ ...workoutSummary, workoutCount: 4, workoutsPerWeek: 2, totalMinutes: 80, avgDailyActiveKcal: null })).toBe("light");
    expect(deriveActivityFromWorkouts({ ...workoutSummary, workoutCount: 12, workoutsPerWeek: 6, totalMinutes: 600, avgDailyActiveKcal: 600 })).toBe("very-active");
  });

  it("keeps manual activity when the payload has energy but no recorded workouts", () => {
    expect(deriveActivityFromWorkouts({
      ...workoutSummary, workoutCount: 0, workoutsPerWeek: 0, totalMinutes: 0, avgDailyActiveKcal: 500,
    })).toBeNull();
  });

  it.each(["no_data", "unavailable", "denied"] as const)("has no activity inference for %s", (status) => {
    expect(deriveActivityFromWorkouts({ ...workoutSummary, status })).toBeNull();
  });

  it("keeps the workout preference and imported aggregate independently", () => {
    expect(isAppleHealthActivityOverrideEnabled()).toBe(false);
    expect(writeStoredAppleHealthWorkoutSummary(workoutSummary)).toBe(true);
    expect(setAppleHealthActivityOverrideEnabled(true)).toBe(true);
    expect(isAppleHealthActivityOverrideEnabled()).toBe(true);
    expect(readStoredAppleHealthWorkoutSummary()).toEqual(workoutSummary);
  });
});

describe("outside native iOS the client is unavailable, never broken", () => {
  it("reports the platform as unavailable in a plain browser", async () => {
    removeCapacitor();
    expect(await isAppleHealthAvailable()).toBe(false);
  });

  it("does nothing when access is requested in a plain browser", async () => {
    removeCapacitor();
    await expect(requestAppleHealthAccess()).resolves.toBeUndefined();
  });

  it("reads nothing in a plain browser", async () => {
    removeCapacitor();
    expect(await readAppleHealthActiveEnergy("2026-11-18")).toBeNull();
  });

  it("ignores a plugin registered on the web platform", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "web", plugin });

    expect(await isAppleHealthAvailable()).toBe(false);
    await requestAppleHealthAccess();
    expect(await readAppleHealthActiveEnergy("2026-11-18")).toBeNull();

    expect(plugin.availability).not.toHaveBeenCalled();
    expect(plugin.requestAccess).not.toHaveBeenCalled();
    expect(plugin.activeEnergy).not.toHaveBeenCalled();
  });

  it("ignores a plugin registered on android", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "android", plugin });
    expect(await isAppleHealthAvailable()).toBe(false);
    expect(plugin.availability).not.toHaveBeenCalled();
  });
});

describe("on native iOS the client talks to the MikeHealth plugin", () => {
  it("uses the plugin identity and its three methods", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    expect(await isAppleHealthAvailable()).toBe(true);
    expect(plugin.availability).toHaveBeenCalledTimes(1);

    await requestAppleHealthAccess();
    expect(plugin.requestAccess).toHaveBeenCalledTimes(1);

    expect(await readAppleHealthActiveEnergy("2026-11-18")).toBe(420);
    expect(plugin.activeEnergy).toHaveBeenCalledWith({ date: "2026-11-18" });
  });

  it("reports the platform as unavailable when the plugin says so", async () => {
    installCapacitor({ platform: "ios", plugin: fakePlugin({ availability: vi.fn(async () => ({ available: false })) }) });
    expect(await isAppleHealthAvailable()).toBe(false);
  });

  it("reports the platform as unavailable when the plugin is not registered", async () => {
    installCapacitor({ platform: "ios", plugin: null });
    expect(await isAppleHealthAvailable()).toBe(false);
    expect(await readAppleHealthActiveEnergy("2026-11-18")).toBeNull();
  });
});

describe("health data is read only after the opt-in", () => {
  it("never asks the bridge before the person enabled the connection", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });

    expect(isAppleHealthEnabled()).toBe(false);
    expect(await readAppleHealthActiveEnergy("2026-11-18")).toBeNull();
    expect(plugin.activeEnergy).not.toHaveBeenCalled();
  });

  it("reads the selected local day once the connection is enabled", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    expect(await readAppleHealthActiveEnergy("2026-11-18")).toBe(420);
    expect(plugin.activeEnergy).toHaveBeenCalledTimes(1);
  });

  it("caches no sample: every read asks the bridge again", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    await readAppleHealthActiveEnergy("2026-11-18");
    await readAppleHealthActiveEnergy("2026-11-18");
    expect(plugin.activeEnergy).toHaveBeenCalledTimes(2);

    // Nothing but the enablement preference is stored.
    expect(window.localStorage.length).toBe(1);
    expect(window.localStorage.key(0)).toBe(APPLE_HEALTH_ENABLED_KEY);
  });

  it("never reads a date that is not a local day", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    expect(await readAppleHealthActiveEnergy("18/11/2026")).toBeNull();
    expect(await readAppleHealthActiveEnergy("")).toBeNull();
    expect(plugin.activeEnergy).not.toHaveBeenCalled();
  });
});

describe("an empty day is not an error", () => {
  it("returns null when the day has no samples", async () => {
    installCapacitor({
      platform: "ios",
      plugin: fakePlugin({ activeEnergy: vi.fn(async () => ({ kilocalories: null })) }),
    });
    setAppleHealthEnabled(true);
    expect(await readAppleHealthActiveEnergy("2026-11-18")).toBeNull();
  });
});

describe("permission errors reach the UI", () => {
  it("rejects when the native read is denied", async () => {
    installCapacitor({
      platform: "ios",
      plugin: fakePlugin({
        activeEnergy: vi.fn(async () => {
          throw new Error("health read denied");
        }),
      }),
    });
    setAppleHealthEnabled(true);
    await expect(readAppleHealthActiveEnergy("2026-11-18")).rejects.toThrow(/denied/i);
  });

  it("rejects when access cannot be requested", async () => {
    installCapacitor({
      platform: "ios",
      plugin: fakePlugin({
        requestAccess: vi.fn(async () => {
          throw new Error("authorization failed");
        }),
      }),
    });
    await expect(requestAppleHealthAccess()).rejects.toThrow(/authorization/i);
  });

  it("never turns an unsupported platform into a thrown error", async () => {
    removeCapacitor();
    await expect(isAppleHealthAvailable()).resolves.toBe(false);
    await expect(requestAppleHealthAccess()).resolves.toBeUndefined();
    await expect(readAppleHealthActiveEnergy("2026-11-18")).resolves.toBeNull();
  });
});

describe("the enablement preference is the only local state", () => {
  it("stores and clears the preference", () => {
    expect(isAppleHealthEnabled()).toBe(false);
    expect(setAppleHealthEnabled(true)).toBe(true);
    expect(isAppleHealthEnabled()).toBe(true);
    expect(window.localStorage.getItem(APPLE_HEALTH_ENABLED_KEY)).toBe("true");

    expect(setAppleHealthEnabled(false)).toBe(true);
    expect(isAppleHealthEnabled()).toBe(false);
    expect(window.localStorage.getItem(APPLE_HEALTH_ENABLED_KEY)).toBeNull();
  });

  it("reports a failed write instead of claiming it worked", () => {
    const w = window as unknown as { localStorage: Storage };
    const original = w.localStorage.setItem.bind(w.localStorage);
    w.localStorage.setItem = () => {
      throw new Error("quota exceeded");
    };
    expect(setAppleHealthEnabled(true)).toBe(false);
    w.localStorage.setItem = original;
    expect(isAppleHealthEnabled()).toBe(false);
  });
});
