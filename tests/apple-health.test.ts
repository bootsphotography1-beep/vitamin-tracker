import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_PLUGIN_NAME,
  buildAppleHealthFoodPayload,
  clearAppleHealthWriteError,
  deleteAppleHealthMealEntry,
  deriveActivityFromWorkouts,
  getAppleHealthSyncVersion,
  getLastAppleHealthWriteError,
  isAppleHealthActivityOverrideEnabled,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  isAppleHealthMealWriteEnabled,
  mealSampleTimestampIso,
  readAppleHealthActiveEnergy,
  readAppleHealthDailyEnergy,
  readAppleHealthRestingEnergy,
  readAppleHealthSleep,
  readAppleHealthSleepStages,
  sanitizeAppleHealthSleepStages,
  readAppleHealthWorkoutSummary,
  readStoredAppleHealthWorkoutSummary,
  requestAppleHealthAccess,
  setAppleHealthActivityOverrideEnabled,
  setAppleHealthEnabled,
  setAppleHealthMealWriteEnabled,
  writeAppleHealthMealEntry,
  writeStoredAppleHealthWorkoutSummary,
  type AppleHealthWorkoutSummary,
} from "../src/lib/appleHealth";
import { diffDiaryForAppleHealth, syncDiaryDiffToAppleHealth } from "../src/lib/appleHealthSync";
import type { Food } from "../src/data/foodTypes";
import type { DiaryEntry } from "../src/lib/storage";

/* The Apple Health client is the web-side contract for the native plugin.
 * These assertions hold it to what it promises outside native iOS: no
 * invented data, no reads before the opt-in, no cached samples, and honest
 * permission errors. */

interface FakePlugin {
  availability: ReturnType<typeof vi.fn>;
  requestAccess: ReturnType<typeof vi.fn>;
  activeEnergy: ReturnType<typeof vi.fn>;
  restingEnergy?: ReturnType<typeof vi.fn>;
  workoutSummary?: ReturnType<typeof vi.fn>;
  saveFoodEntry?: ReturnType<typeof vi.fn>;
  deleteFoodEntry?: ReturnType<typeof vi.fn>;
  sleepDuration?: ReturnType<typeof vi.fn>;
  sleepStages?: ReturnType<typeof vi.fn>;
}

function fakePlugin(overrides: Partial<Record<keyof FakePlugin, unknown>> = {}): FakePlugin {
  return {
    availability: vi.fn(async () => ({ available: true })),
    requestAccess: vi.fn(async () => undefined),
    activeEnergy: vi.fn(async () => ({ kilocalories: 420 })),
    restingEnergy: vi.fn(async () => ({ kilocalories: 1480 })),
    saveFoodEntry: vi.fn(async (opts: { syncIdentifier: string; syncVersion: number }) => ({
      saved: true,
      syncIdentifier: opts.syncIdentifier,
      syncVersion: opts.syncVersion,
    })),
    deleteFoodEntry: vi.fn(async () => ({ deleted: true })),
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
  window.localStorage.clear();
  clearAppleHealthWriteError();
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

  it("lets everyday movement set the level when there are no recorded workouts", () => {
    expect(deriveActivityFromWorkouts({
      ...workoutSummary, workoutCount: 0, workoutsPerWeek: 0, totalMinutes: 0, avgDailyActiveKcal: 500,
    })).toBe("moderate");
    expect(deriveActivityFromWorkouts({
      ...workoutSummary, workoutCount: 0, workoutsPerWeek: 0, totalMinutes: 0, avgDailyActiveKcal: null,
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

function makeFood(overrides: Partial<Food> = {}): Food {
  return {
    id: "food-oats",
    name: "Rolled Oats",
    category: "grains",
    per100g: {
      energy: 380,
      protein: 13.5,
      carbohydrates: 67,
      totalFat: 6.5,
    },
    ...overrides,
  } as Food;
}

function makeEntry(overrides: Partial<DiaryEntry> = {}): DiaryEntry {
  return {
    id: "entry-1",
    date: "2026-11-18",
    meal: "breakfast",
    foodId: "food-oats",
    name: "Rolled Oats",
    grams: 100,
    addedAt: new Date(2026, 10, 18, 8, 15, 0, 0).getTime(),
    ...overrides,
  };
}

describe("resting (basal) energy and combined daily energy", () => {
  it("respects opt-in for resting energy", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });

    expect(isAppleHealthEnabled()).toBe(false);
    expect(await readAppleHealthRestingEnergy("2026-11-18")).toBeNull();
    expect(plugin.restingEnergy).not.toHaveBeenCalled();
  });

  it("returns null outside native iOS for resting energy", async () => {
    removeCapacitor();
    setAppleHealthEnabled(true);
    expect(await readAppleHealthRestingEnergy("2026-11-18")).toBeNull();

    const webPlugin = fakePlugin();
    installCapacitor({ platform: "web", plugin: webPlugin });
    expect(await readAppleHealthRestingEnergy("2026-11-18")).toBeNull();
    expect(webPlugin.restingEnergy).not.toHaveBeenCalled();

    const androidPlugin = fakePlugin();
    installCapacitor({ platform: "android", plugin: androidPlugin });
    expect(await readAppleHealthRestingEnergy("2026-11-18")).toBeNull();
    expect(androidPlugin.restingEnergy).not.toHaveBeenCalled();
  });

  it("validates YYYY-MM-DD for resting energy without calling the plugin", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    expect(await readAppleHealthRestingEnergy("18/11/2026")).toBeNull();
    expect(await readAppleHealthRestingEnergy("")).toBeNull();
    expect(plugin.restingEnergy).not.toHaveBeenCalled();
  });

  it("returns null when restingEnergy method is absent on an older native build", async () => {
    const plugin = fakePlugin({ restingEnergy: undefined });
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    expect(await readAppleHealthRestingEnergy("2026-11-18")).toBeNull();
  });

  it("distinguishes null resting energy from a measured 0", async () => {
    const nullPlugin = fakePlugin({ restingEnergy: vi.fn(async () => ({ kilocalories: null })) });
    installCapacitor({ platform: "ios", plugin: nullPlugin });
    setAppleHealthEnabled(true);
    expect(await readAppleHealthRestingEnergy("2026-11-18")).toBeNull();

    const zeroPlugin = fakePlugin({ restingEnergy: vi.fn(async () => ({ kilocalories: 0 })) });
    installCapacitor({ platform: "ios", plugin: zeroPlugin });
    expect(await readAppleHealthRestingEnergy("2026-11-18")).toBe(0);
    expect(zeroPlugin.restingEnergy).toHaveBeenCalledWith({ date: "2026-11-18" });
  });

  it("combines active and resting energy when both exist", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: 420 })),
      restingEnergy: vi.fn(async () => ({ kilocalories: 1480 })),
    });
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    await expect(readAppleHealthDailyEnergy("2026-11-18")).resolves.toEqual({
      activeKcal: 420,
      restingKcal: 1480,
      totalKcal: 1900,
    });
  });

  it("returns active-only without inventing 0 when resting is null", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: 420 })),
      restingEnergy: vi.fn(async () => ({ kilocalories: null })),
    });
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    await expect(readAppleHealthDailyEnergy("2026-11-18")).resolves.toEqual({
      activeKcal: 420,
      restingKcal: null,
      totalKcal: 420,
    });
  });

  it("returns resting-only without inventing 0 when active is null", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: null })),
      restingEnergy: vi.fn(async () => ({ kilocalories: 1520 })),
    });
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    await expect(readAppleHealthDailyEnergy("2026-11-18")).resolves.toEqual({
      activeKcal: null,
      restingKcal: 1520,
      totalKcal: 1520,
    });
  });

  it("returns all null when neither active nor resting exists", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: null })),
      restingEnergy: vi.fn(async () => ({ kilocalories: null })),
    });
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    await expect(readAppleHealthDailyEnergy("2026-11-18")).resolves.toEqual({
      activeKcal: null,
      restingKcal: null,
      totalKcal: null,
    });
  });

  it("preserves measured 0 when combining daily energy", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: 0 })),
      restingEnergy: vi.fn(async () => ({ kilocalories: 1450 })),
    });
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthEnabled(true);

    await expect(readAppleHealthDailyEnergy("2026-11-18")).resolves.toEqual({
      activeKcal: 0,
      restingKcal: 1450,
      totalKcal: 1450,
    });
  });
});

describe("meal nutrition write bridge and payload honesty", () => {
  it("defaults Save meals to Apple Health opt-in to false", () => {
    expect(isAppleHealthMealWriteEnabled()).toBe(false);
  });

  it("makes zero plugin calls when meal write setting is OFF", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    const entry = makeEntry();
    const food = makeFood();

    expect(isAppleHealthMealWriteEnabled()).toBe(false);
    await expect(writeAppleHealthMealEntry(entry, food)).resolves.toEqual({ saved: false, skipped: true });
    await expect(deleteAppleHealthMealEntry(entry.id)).resolves.toEqual({ deleted: false, skipped: true });
    await syncDiaryDiffToAppleHealth(
      { added: [entry], updated: [entry], removedIds: ["entry-2"] },
      () => food,
    );

    expect(plugin.saveFoodEntry).not.toHaveBeenCalled();
    expect(plugin.deleteFoodEntry).not.toHaveBeenCalled();
  });

  it("makes zero plugin calls in a plain browser, on web, or on android even when opt-in is ON", async () => {
    setAppleHealthMealWriteEnabled(true);
    const entry = makeEntry();
    const food = makeFood();

    removeCapacitor();
    await expect(writeAppleHealthMealEntry(entry, food)).resolves.toEqual({ saved: false, skipped: true });
    await expect(deleteAppleHealthMealEntry(entry.id)).resolves.toEqual({ deleted: false, skipped: true });

    const webPlugin = fakePlugin();
    installCapacitor({ platform: "web", plugin: webPlugin });
    await writeAppleHealthMealEntry(entry, food);
    await deleteAppleHealthMealEntry(entry.id);
    expect(webPlugin.saveFoodEntry).not.toHaveBeenCalled();
    expect(webPlugin.deleteFoodEntry).not.toHaveBeenCalled();

    const androidPlugin = fakePlugin();
    installCapacitor({ platform: "android", plugin: androidPlugin });
    await writeAppleHealthMealEntry(entry, food);
    await deleteAppleHealthMealEntry(entry.id);
    expect(androidPlugin.saveFoodEntry).not.toHaveBeenCalled();
    expect(androidPlugin.deleteFoodEntry).not.toHaveBeenCalled();
  });

  it("sends scaled macros, syncIdentifier, syncVersion 1, and same-day addedAt timestamp on add", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthMealWriteEnabled(true);

    const addedAt = new Date(2026, 10, 18, 9, 25, 0, 0).getTime();
    const entry = makeEntry({ id: "e-add-1", date: "2026-11-18", meal: "breakfast", grams: 150, addedAt });
    const food = makeFood({
      name: "Rolled Oats",
      per100g: { energy: 380, protein: 12, carbohydrates: 66, totalFat: 7 },
    });

    const res = await writeAppleHealthMealEntry(entry, food);
    expect(res).toEqual({ saved: true, syncIdentifier: "mike-diary-e-add-1", syncVersion: 1 });
    expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(1);
    expect(plugin.saveFoodEntry).toHaveBeenCalledWith({
      syncIdentifier: "mike-diary-e-add-1",
      syncVersion: 1,
      foodName: "Rolled Oats",
      timestampIso: new Date(addedAt).toISOString(),
      kilocalories: 570,
      proteinGrams: 18,
      carbsGrams: 99,
      fatGrams: 10.5,
    });
  });

  it("uses diary date plus meal default local time when addedAt is on a different day", () => {
    const addedAt = new Date(2026, 10, 20, 10, 0, 0, 0).getTime();
    const dinnerIso = mealSampleTimestampIso({ date: "2026-11-18", meal: "dinner", addedAt });
    expect(dinnerIso).toBe(new Date(2026, 10, 18, 19, 0, 0, 0).toISOString());

    const lunchIso = mealSampleTimestampIso({ date: "2026-11-18", meal: "lunch", addedAt });
    expect(lunchIso).toBe(new Date(2026, 10, 18, 12, 30, 0, 0).toISOString());
  });

  it("reuses the same syncIdentifier and strictly increases syncVersion on edits", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthMealWriteEnabled(true);

    const food = makeFood({ per100g: { energy: 200, protein: 10, carbohydrates: 20, totalFat: 5 } });
    const entry = makeEntry({ id: "e-edit-1", grams: 100 });

    await writeAppleHealthMealEntry(entry, food);
    await writeAppleHealthMealEntry({ ...entry, grams: 200 }, food);
    await writeAppleHealthMealEntry({ ...entry, grams: 50 }, food);

    expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(3);
    expect(plugin.saveFoodEntry?.mock.calls[0][0]).toMatchObject({
      syncIdentifier: "mike-diary-e-edit-1",
      syncVersion: 1,
      kilocalories: 200,
      proteinGrams: 10,
      carbsGrams: 20,
      fatGrams: 5,
    });
    expect(plugin.saveFoodEntry?.mock.calls[1][0]).toMatchObject({
      syncIdentifier: "mike-diary-e-edit-1",
      syncVersion: 2,
      kilocalories: 400,
      proteinGrams: 20,
      carbsGrams: 40,
      fatGrams: 10,
    });
    expect(plugin.saveFoodEntry?.mock.calls[2][0]).toMatchObject({
      syncIdentifier: "mike-diary-e-edit-1",
      syncVersion: 3,
      kilocalories: 100,
      proteinGrams: 5,
      carbsGrams: 10,
      fatGrams: 2.5,
    });
    expect(getAppleHealthSyncVersion("e-edit-1")).toBe(3);
  });

  it("deletes using the matching syncIdentifier", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthMealWriteEnabled(true);

    await expect(deleteAppleHealthMealEntry("e-del-9")).resolves.toEqual({ deleted: true });
    expect(plugin.deleteFoodEntry).toHaveBeenCalledWith({ syncIdentifier: "mike-diary-e-del-9" });
  });

  it("omits null/unknown nutrient keys completely instead of coercing to 0, while keeping known 0", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthMealWriteEnabled(true);

    const partialFood = makeFood({
      name: "Mystery Broth",
      per100g: {
        energy: 45,
        protein: null,
        carbohydrates: null,
        totalFat: null,
      },
    });
    const entry1 = makeEntry({ id: "e-partial", name: "Mystery Broth", grams: 100 });
    await writeAppleHealthMealEntry(entry1, partialFood);

    const payload1 = plugin.saveFoodEntry?.mock.calls[0][0] as Record<string, unknown>;
    expect(payload1.kilocalories).toBe(45);
    expect("proteinGrams" in payload1).toBe(false);
    expect("carbsGrams" in payload1).toBe(false);
    expect("fatGrams" in payload1).toBe(false);

    const zeroFood = makeFood({
      name: "Black Coffee",
      per100g: {
        energy: 0,
        protein: 0,
        carbohydrates: null,
        totalFat: null,
      },
    });
    const entry2 = makeEntry({ id: "e-zero", name: "Black Coffee", grams: 240 });
    await writeAppleHealthMealEntry(entry2, zeroFood);

    const payload2 = plugin.saveFoodEntry?.mock.calls[1][0] as Record<string, unknown>;
    expect(payload2.kilocalories).toBe(0);
    expect(payload2.proteinGrams).toBe(0);
    expect("carbsGrams" in payload2).toBe(false);
    expect("fatGrams" in payload2).toBe(false);
  });

  it("skips writing all-null nutrients and deletes if a previously synced entry becomes all-null", async () => {
    const plugin = fakePlugin();
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthMealWriteEnabled(true);

    const allNullFood = makeFood({
      name: "Unknown Item",
      per100g: {
        energy: null,
        protein: null,
        carbohydrates: null,
        totalFat: null,
      },
    });
    const neverSynced = makeEntry({ id: "e-null-1", name: "Unknown Item" });
    expect(buildAppleHealthFoodPayload(neverSynced, allNullFood, 1)).toBeNull();

    const skipResult = await writeAppleHealthMealEntry(neverSynced, allNullFood);
    expect(skipResult).toEqual({ saved: false, skipped: true });
    expect(plugin.saveFoodEntry).not.toHaveBeenCalled();
    expect(plugin.deleteFoodEntry).not.toHaveBeenCalled();

    // Sync a valid entry first, then edit it to an all-null food.
    const validFood = makeFood({ per100g: { energy: 100, protein: 5, carbohydrates: 10, totalFat: 2 } });
    const syncedEntry = makeEntry({ id: "e-null-2" });
    await writeAppleHealthMealEntry(syncedEntry, validFood);
    expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(1);

    const afterNullEdit = await writeAppleHealthMealEntry(syncedEntry, allNullFood);
    expect(afterNullEdit).toEqual({ saved: false, skipped: true });
    expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(1);
    expect(plugin.deleteFoodEntry).toHaveBeenCalledWith({ syncIdentifier: "mike-diary-e-null-2" });
  });

  it("never throws when native saveFoodEntry or deleteFoodEntry rejects and records quiet errors", async () => {
    const plugin = fakePlugin({
      saveFoodEntry: vi.fn(async () => {
        throw new Error("HealthKit write denied");
      }),
      deleteFoodEntry: vi.fn(async () => {
        throw new Error("HealthKit delete denied");
      }),
    });
    installCapacitor({ platform: "ios", plugin });
    setAppleHealthMealWriteEnabled(true);

    const writeRes = await writeAppleHealthMealEntry(makeEntry({ id: "e-err-1" }), makeFood());
    expect(writeRes.saved).toBe(false);
    expect(getLastAppleHealthWriteError()).toMatch(/Apple Health/i);

    clearAppleHealthWriteError();
    expect(getLastAppleHealthWriteError()).toBeNull();

    const delRes = await deleteAppleHealthMealEntry("e-err-1");
    expect(delRes.deleted).toBe(false);
    expect(getLastAppleHealthWriteError()).toMatch(/Apple Health/i);

    setAppleHealthMealWriteEnabled(false);
    expect(getLastAppleHealthWriteError()).toBeNull();
  });

  it("computes added, updated, and removed diary diffs accurately", () => {
    const a = makeEntry({ id: "a", grams: 100 });
    const b = makeEntry({ id: "b", grams: 100 });
    const bEdited = { ...b, grams: 150 };
    const c = makeEntry({ id: "c", grams: 80 });

    const diff = diffDiaryForAppleHealth([a, b], [bEdited, c]);
    expect(diff.added).toEqual([c]);
    expect(diff.updated).toEqual([bEdited]);
    expect(diff.removedIds).toEqual(["a"]);
  });
});

describe("sleep stages over the native bridge", () => {
  const night = {
    status: "ready",
    windowStartIso: "2026-12-03T18:00:00.000Z",
    windowEndIso: "2026-12-04T14:00:00.000Z",
    segments: [
      { stage: "core", startIso: "2026-12-04T06:00:00.000Z", endIso: "2026-12-04T07:30:00.000Z" },
      { stage: "deep", startIso: "2026-12-04T07:30:00.000Z", endIso: "2026-12-04T08:30:00.000Z" },
      { stage: "rem", startIso: "2026-12-04T08:30:00.000Z", endIso: "2026-12-04T09:00:00.000Z" },
      { stage: "awake", startIso: "2026-12-04T09:00:00.000Z", endIso: "2026-12-04T09:10:00.000Z" },
    ],
  };

  it("passes the selected local day and returns the stage segments as instants", async () => {
    setAppleHealthEnabled(true);
    const read = vi.fn(async () => night);
    installCapacitor({ platform: "ios", plugin: fakePlugin({ sleepStages: read }) });
    const result = await readAppleHealthSleepStages("2026-12-04");
    expect(read).toHaveBeenCalledWith({ date: "2026-12-04" });
    expect(result.status).toBe("ready");
    expect(result.segments.map((s) => s.stage)).toEqual(["core", "deep", "rem", "awake"]);
    expect(result.segments[0]).toEqual({
      stage: "core",
      startMs: Date.parse("2026-12-04T06:00:00.000Z"),
      endMs: Date.parse("2026-12-04T07:30:00.000Z"),
    });
  });

  it("is unavailable, never invented, outside native iOS, before opt-in and on bad dates", async () => {
    const read = vi.fn(async () => night);
    installCapacitor({ platform: "ios", plugin: fakePlugin({ sleepStages: read }) });
    // Not opted in.
    await expect(readAppleHealthSleepStages("2026-12-04")).resolves.toEqual({ status: "unavailable", segments: [] });
    setAppleHealthEnabled(true);
    await expect(readAppleHealthSleepStages("12/04/2026")).resolves.toEqual({ status: "unavailable", segments: [] });
    expect(read).not.toHaveBeenCalled();
    installCapacitor({ platform: "web", plugin: fakePlugin({ sleepStages: read }) });
    await expect(readAppleHealthSleepStages("2026-12-04")).resolves.toEqual({ status: "unavailable", segments: [] });
    removeCapacitor();
    await expect(readAppleHealthSleepStages("2026-12-04")).resolves.toEqual({ status: "unavailable", segments: [] });
    expect(read).not.toHaveBeenCalled();
  });

  it("reads as unavailable on an older native build without sleepStages, and when the bridge fails", async () => {
    setAppleHealthEnabled(true);
    installCapacitor({ platform: "ios", plugin: fakePlugin() });
    await expect(readAppleHealthSleepStages("2026-12-04")).resolves.toEqual({ status: "unavailable", segments: [] });
    installCapacitor({ platform: "ios", plugin: fakePlugin({ sleepStages: vi.fn(async () => { throw new Error("denied"); }) }) });
    await expect(readAppleHealthSleepStages("2026-12-04")).resolves.toEqual({ status: "unavailable", segments: [] });
  });

  it("says no_data for an empty night and drops unreadable segments", () => {
    expect(sanitizeAppleHealthSleepStages({ status: "no_data", segments: [] })).toEqual({ status: "no_data", segments: [] });
    const dirty = sanitizeAppleHealthSleepStages({
      status: "ready",
      segments: [
        { stage: "inBed", startIso: "2026-12-04T01:00:00Z", endIso: "2026-12-04T02:00:00Z" },
        { stage: "deep", startIso: "nope", endIso: "2026-12-04T02:00:00Z" },
        { stage: "deep", startIso: "2026-12-04T03:00:00Z", endIso: "2026-12-04T02:00:00Z" },
        { stage: "rem", startIso: "2026-12-04T04:00:00Z", endIso: "2026-12-04T05:00:00Z" },
      ],
    });
    expect(dirty.segments.map((s) => s.stage)).toEqual(["rem"]);
    expect(sanitizeAppleHealthSleepStages(null)).toEqual({ status: "unavailable", segments: [] });
  });

  it("leaves the legacy asleep total untouched", async () => {
    setAppleHealthEnabled(true);
    const duration = vi.fn(async () => ({ minutes: 444.4 }));
    installCapacitor({ platform: "ios", plugin: fakePlugin({ sleepDuration: duration, sleepStages: vi.fn(async () => night) }) });
    await expect(readAppleHealthSleep("2026-12-04")).resolves.toBe(444);
    expect(duration).toHaveBeenCalledWith({ date: "2026-12-04" });
    installCapacitor({ platform: "ios", plugin: fakePlugin({ sleepDuration: vi.fn(async () => ({ minutes: null })) }) });
    await expect(readAppleHealthSleep("2026-12-04")).resolves.toBeNull();
  });
});
