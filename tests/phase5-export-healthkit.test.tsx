import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { DataExportPanel } from "../src/components/DataExportPanel";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import {
  APPLE_HEALTH_ENABLED_KEY,
  readAppleHealthSleep,
  readAppleHealthWeightHistory,
} from "../src/lib/appleHealth";
import {
  computeWeightTrend,
  formatSleepDuration,
  getDayContextTags,
  mergeSleepIntervals,
  mergeWeightSeries,
  toggleDayContextTag,
} from "../src/lib/bodyMetrics";
import { buildBackupJson, buildDiaryCsv, parseBackupJson } from "../src/lib/dataExport";
import {
  addDays,
  DAY_CUTOFF_HOUR_KEY,
  getDayCutoffHour,
  localDateKey,
  setDayCutoffHour,
  todayKey,
} from "../src/lib/dates";
import { customToFood } from "../src/lib/foods";
import { DEFAULT_NUTRITION_PROFILE } from "../src/lib/nutrientReference";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";
import { nextStreakBoundary } from "../src/lib/trackingStreaks";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  if (mounted) {
    act(() => {
      mounted!.root.unmount();
    });
  }
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function Providers({ children }: { children: ReactNode }) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, children));
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 5 WS 10: Data Export (CSV RFC-4180 + JSON backup/restore)", () => {
  it("escapes CSV commas, quotes, newlines and preserves null nutrients as empty cells (never 0)", () => {
    const custom = {
      id: "custom-csv-1",
      name: 'Honey, "Wild"\nOats',
      brand: "Valley, Inc",
      servingGrams: 100,
      servingLabel: "100 g",
      perServing: {
        energy: 350,
        protein: 10,
        carbohydrates: 60,
        totalFat: 0,
        fiber: 8,
        // iron omitted -> null
      },
      createdAt: 1,
    };
    const diary = [
      {
        id: "e-old",
        date: "2026-10-01",
        foodId: custom.id,
        grams: 50,
        name: custom.name,
        meal: "breakfast" as const,
        addedAt: new Date("2026-10-01T08:15:00").getTime(),
      },
      {
        id: "e-recent",
        date: "2026-12-01",
        foodId: custom.id,
        grams: 100,
        name: custom.name,
        meal: "lunch" as const,
        addedAt: new Date("2026-12-01T12:30:00").getTime(),
      },
    ];
    const foodObj = customToFood(custom);
    const getFood = (id: string) => (id === custom.id ? foodObj : undefined);

    const csvAll = buildDiaryCsv(diary, getFood, { range: "all", today: "2026-12-02" });
    const lines = csvAll.trim().split("\r\n");
    const headers = lines[0].split(",");
    expect(lines).toHaveLength(3);
    // Notice multiline quoted field inside CSV line breaks simple split("\r\n"); join back for cell check
    expect(csvAll).toContain('"Honey, ""Wild""\nOats"');
    expect(csvAll).toContain('"Valley, Inc"');

    // Explicit 0 stays "0", missing iron stays ""
    const energyIdx = headers.indexOf("energy_kcal");
    const fatIdx = headers.indexOf("total_fat_g");
    const ironIdx = headers.indexOf("iron_mg");
    expect(energyIdx).toBeGreaterThan(-1);
    expect(fatIdx).toBeGreaterThan(-1);
    expect(ironIdx).toBeGreaterThan(-1);

    const lastLineCols = csvAll.split("2026-12-01")[1];
    expect(lastLineCols).toContain(",350,10,60,0,8,");

    const csv30d = buildDiaryCsv(diary, getFood, { range: "30d", today: "2026-12-02" });
    expect(csv30d).not.toContain("2026-10-01");
    expect(csv30d).toContain("2026-12-01");
  });

  it("round-trips JSON backups cleanly and rejects corrupt or foreign JSON files", () => {
    const baseState = {
      ...defaultState(),
      diary: [{ id: "d1", date: "2026-12-02", foodId: "usda-173904", grams: 80, name: "Oats", meal: "breakfast" as const }],
      customFoods: [{ id: "c1", name: "Homemade Soup", servingGrams: 250, servingLabel: "1 bowl", perServing: { energy: 180 }, createdAt: 10 }],
      customRecipes: [{ id: "r1", name: "Smoothie", servings: 1, ingredients: [{ foodId: "usda-173904", name: "Oats", grams: 40 }], createdAt: 10 }],
    };
    const json = buildBackupJson(baseState, DEFAULT_NUTRITION_PROFILE, {
      weightLog: [{ id: "w1", date: "2026-12-02", kg: 75.5, recordedAt: "2026-12-02T07:00:00Z" }],
      dayContext: { "2026-12-02": ["travel"] },
      dayCutoffHour: 2,
    });
    const parsed = parseBackupJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.counts).toEqual({
        diaryEntries: 1,
        customFoods: 1,
        customRecipes: 1,
        weightEntries: 1,
        dayContextDays: 1,
      });
      expect(parsed.backup.dayCutoffHour).toBe(2);
    }

    expect(parseBackupJson("not-json").ok).toBe(false);
    expect(parseBackupJson(JSON.stringify({ app: "other", schemaVersion: 1, state: baseState })).ok).toBe(false);
    expect(parseBackupJson(JSON.stringify({ app: "mike", schemaVersion: 99, state: baseState })).ok).toBe(false);
  });

  it("renders DataExportPanel, exports CSV via MikeShare, and confirms Merge / 2-step Replace restore", async () => {
    const shareFile = vi.fn(async () => ({ shared: true }));
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      Plugins: { MikeShare: { shareFile } },
    };

    const existing = {
      ...defaultState(),
      diary: [{ id: "existing-1", date: "2026-12-02", foodId: "usda-173904", grams: 100, name: "Oats", meal: "breakfast" as const }],
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(existing));

    const host = mount(
      createElement(
        Providers,
        null,
        createElement(DataExportPanel, {
          profile: DEFAULT_NUTRITION_PROFILE,
          onUpdateProfile: vi.fn(),
          onBack: vi.fn(),
        }),
      ),
    );

    click(host.querySelector('[data-testid="export-range-30d"]'));
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="export-csv-btn"]')!.click();
      await Promise.resolve();
    });
    expect(shareFile).toHaveBeenCalledTimes(1);
    expect(shareFile.mock.calls[0][0].filename).toMatch(/^mike-diary-last-30d-/);

    const backupJson = buildBackupJson(
      {
        ...defaultState(),
        diary: [{ id: "backup-1", date: "2026-12-01", foodId: "usda-173904", grams: 60, name: "Oats", meal: "lunch" }],
      },
      DEFAULT_NUTRITION_PROFILE,
      { weightLog: [], dayContext: {} },
    );
    const fileInput = host.querySelector<HTMLInputElement>('[data-testid="restore-file-input"]')!;
    const mockFile = { text: async () => backupJson } as unknown as File;
    Object.defineProperty(fileInput, "files", { configurable: true, value: [mockFile] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });

    const dialog = host.querySelector('[data-testid="restore-preview-dialog"]')!;
    expect(dialog.textContent).toContain("1 diary entries · 0 custom foods · 0 recipes");

    // Step 1 -> Replace requires second confirmation
    click(dialog.querySelector('[data-testid="restore-replace-btn"]'));
    expect(dialog.textContent).toContain("Replace everything on this device?");

    // Go back and test Merge (preserves existing-1 + adds backup-1)
    click(dialog.querySelector('[data-testid="restore-cancel-replace"]'));
    click(dialog.querySelector('[data-testid="restore-merge-btn"]'));
    const restoredIds = loadState().state.diary.map((e) => e.id).sort();
    expect(restoredIds).toEqual(["backup-1", "existing-1"]);
  });
});

describe("Phase 5 WS 11: HealthKit sleep union, weight trend, day cutoff, BodyTiles & Preferences", () => {
  it("merges overlapping sleep intervals without double counting (Apple Watch + iPhone)", () => {
    const base = new Date("2026-12-01T23:00:00Z").getTime();
    const hour = 3600_000;
    // Interval A: 23:00 -> 04:00 (5h)
    // Interval B (overlapping): 01:00 -> 06:24 (5h 24m)
    // Union: 23:00 -> 06:24 = 7h 24m (444 min), NOT 10h 24m
    const mins = mergeSleepIntervals([
      { startMs: base, endMs: base + 5 * hour },
      { startMs: base + 2 * hour, endMs: base + 7 * hour + 24 * 60_000 },
    ]);
    expect(mins).toBe(444);
    expect(formatSleepDuration(mins)).toBe("7h 24m");
    expect(formatSleepDuration(null)).toBe("—");
  });

  it("merges HealthKit & manual weights and computes 7-day average only when >= 2 samples", () => {
    const series = mergeWeightSeries(
      [
        { date: "2026-11-28", kg: 76.0, recordedAtIso: "2026-11-28T07:00:00Z" },
        { date: "2026-12-01", kg: 75.0, recordedAtIso: "2026-12-01T07:00:00Z" },
      ],
      [
        { id: "m1", date: "2026-12-01", kg: 75.4, recordedAt: "2026-12-01T08:00:00Z" },
      ],
    );
    expect(series[0]).toMatchObject({ date: "2026-12-01", kg: 75.4, source: "manual" });
    const trend = computeWeightTrend(series, "2026-12-02");
    expect(trend?.latestKg).toBe(75.4);
    expect(trend?.avg7dKg).toBe(75.7);

    const single = computeWeightTrend([series[0]], "2026-12-02");
    expect(single?.avg7dKg).toBeNull();
  });

  it("maps late-night times before dayCutoffHour to yesterday without breaking addDays or nextStreakBoundary", () => {
    setDayCutoffHour(3);
    expect(getDayCutoffHour()).toBe(3);

    const at230am = new Date(2026, 11, 2, 2, 30, 0);
    expect(localDateKey(at230am)).toBe("2026-12-01");

    const at305am = new Date(2026, 11, 2, 3, 5, 0);
    expect(localDateKey(at305am)).toBe("2026-12-02");

    // addDays stays pure calendar arithmetic even when cutoffHour=3 is persisted!
    expect(addDays("2026-12-02", -1)).toBe("2026-12-01");

    // nextStreakBoundary at 02:30 when cutoff is 3 AM points to 03:00 same calendar morning
    const next = nextStreakBoundary(at230am, 3);
    expect(next.getHours()).toBe(3);
    expect(next.getDate()).toBe(2);

    window.localStorage.removeItem(DAY_CUTOFF_HOUR_KEY);
  });

  it("reads HealthKit sleep/weight into BodyTiles, saves WeightLogSheet, toggles Day Context, and configures Day resets at", async () => {
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: {
        MikeHealth: {
          availability: async () => ({ available: true }),
          bodyWeightHistory: async () => ({
            samples: [
              { date: addDays(todayKey(), -2), kg: 76.6, recordedAtIso: "2026-11-30T07:00:00Z" },
              { date: todayKey(), kg: 76.2, recordedAtIso: "2026-12-02T07:00:00Z" },
            ],
          }),
          sleepDuration: async () => ({ minutes: 444 }),
          sleepStages: async () => ({
            status: "ready",
            segments: [
              { stage: "core", startIso: "2026-12-04T06:00:00Z", endIso: "2026-12-04T09:00:00Z" },
              { stage: "deep", startIso: "2026-12-04T09:00:00Z", endIso: "2026-12-04T10:00:00Z" },
              { stage: "rem", startIso: "2026-12-04T10:00:00Z", endIso: "2026-12-04T11:00:00Z" },
              { stage: "awake", startIso: "2026-12-04T11:00:00Z", endIso: "2026-12-04T11:20:00Z" },
            ],
          }),
        },
      },
    };

    expect(await readAppleHealthSleep(todayKey())).toBe(444);
    expect(await readAppleHealthWeightHistory(30)).toHaveLength(2);

    const host = mount(createElement(Providers, null, createElement(DiaryScreen)));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(host.querySelector('[data-tile="sleep"] .mike-tile-value')?.textContent).toBe("7h 24m");
    expect(host.querySelector('[data-tile="sleep"] .mike-tile-caption')?.textContent).toBe("Apple Health");
    // The legacy total stays, and the stages from the same bridge draw as a graph beneath it.
    expect(host.querySelector('[data-tile="sleep"] [data-testid="sleep-stages-graph"]')).not.toBeNull();
    expect(host.querySelector('[data-tile="sleep"] .mike-sleep-legend-item[data-stage="deep"]')?.textContent).toContain("1h 0m");
    expect(host.querySelector('[data-tile="weight"] .mike-tile-value')?.textContent).toMatch(/168/);
    expect(host.querySelector('[data-tile="weight"] .mike-tile-caption')?.textContent).toContain("7-day avg");

    // Tap Weight tile -> open WeightLogSheet -> save new weigh-in
    click(host.querySelector('[data-testid="body-tile-weight"]'));
    const sheet = document.body.querySelector('[data-testid="weight-log-sheet"]')!;
    expect(sheet).not.toBeNull();
    changeInput(sheet.querySelector<HTMLInputElement>('[data-testid="weight-log-input"]')!, "170");
    click(sheet.querySelector('[data-testid="weight-log-save"]'));
    expect(host.querySelector('[data-tile="weight"] .mike-tile-value')?.textContent).toBe("170 lb");

    // "Today was…" is no longer on Today. The day context already stored for
    // the day is kept as it is: removing the chips never rewrites or clears it.
    toggleDayContextTag(todayKey(), "cycle");
    toggleDayContextTag(todayKey(), "sick");
    expect(host.querySelector('[data-testid="day-context-section"]')).toBeNull();
    expect(host.querySelector('[data-testid="day-context-cycle"]')).toBeNull();
    expect(host.textContent).not.toContain("Today was");
    expect(getDayContextTags(todayKey())).toEqual(["cycle", "sick"]);

    // Verify disconnected BodyTiles empty vs populated keeps legacy test compatibility
    const tilesOnly = mount(createElement(BodyTiles, { appleHealthConnected: true, onConnect: vi.fn() }));
    expect([...tilesOnly.querySelectorAll(".mike-tile-value")].map((n) => n.textContent)).toEqual(["—", "—"]);

    // Verify PreferencesScreen Day resets at + Export & backup data row
    const prefsHost = mount(createElement(Providers, null, createElement(PreferencesScreen)));
    expect(prefsHost.querySelector('[data-testid="open-data-export"]')).not.toBeNull();
    expect(prefsHost.querySelector('[data-testid="pref-day-cutoff-select"]')).not.toBeNull();
  });
});
