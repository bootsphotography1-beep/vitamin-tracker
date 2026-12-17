import { beforeEach, describe, expect, it } from "vitest";
import { addMeal, archiveMeal, defaultMealConfig, renameMeal, resetMealConfigForTests, saveMealConfig, type MealConfig } from "../src/lib/diaryMeals";
import { buildDiaryCsv } from "../src/lib/dataExport";
import { buildMealCheckInWidgetSnapshot, buildMissedMealScheduleItems, type MealCheckInInputs } from "../src/lib/mealCheckInNotifications";
import { defaultSchedule } from "../src/lib/reminderSchedule";
import { inferMealSlotFromText } from "../src/lib/voiceFoodLog";
import type { DiaryEntry } from "../src/lib/storage";
import { mealConfigFromDocument, resolveAccountMeal } from "../services/mike-mcp/src/meals";

const NOW = "2026-12-12T09:00:00.000Z";
const EXTRA = "5f2b6a3c-1d4e-4f60-8a9b-0c1d2e3f4a5b";
const at = (h: number, m = 0) => new Date(2026, 11, 12, h, m);

function hide(config: MealConfig, ...ids: string[]): MealConfig {
  return ids.reduce((c, id) => {
    const r = archiveMeal(c, id, NOW);
    if (!r.ok) throw new Error(`cannot hide ${id}: ${r.reason}`);
    return r.config;
  }, config);
}

beforeEach(() => {
  window.localStorage.clear();
  resetMealConfigForTests();
});

describe("voice and chat inference lands in a visible meal", () => {
  it("keeps the four defaults when nothing is hidden", () => {
    const cfg = defaultMealConfig();
    expect(inferMealSlotFromText("eggs for breakfast", at(20), cfg)).toBe("breakfast");
    expect(inferMealSlotFromText("rice", at(12), cfg)).toBe("lunch");
  });

  it("explicit words and the clock fall back to the first visible meal when the default is hidden", () => {
    const cfg = hide(defaultMealConfig(), "breakfast");
    expect(inferMealSlotFromText("two eggs for breakfast", at(20), cfg)).toBe("lunch");
    expect(inferMealSlotFromText("greek yogurt", at(8), cfg)).toBe("lunch");
    expect(inferMealSlotFromText("a salad for dinner", at(8), cfg)).toBe("dinner");
  });

  it("falls back to an added meal when it comes first", () => {
    const added = addMeal(defaultMealConfig(), NOW, EXTRA);
    if (!added.ok) throw new Error("add failed");
    // Move the added meal first by giving it order -1 through a rebuilt config.
    const cfg = hide({ v: 1, meals: added.config.meals.map((m) => (m.id === EXTRA ? { ...m, order: -1 } : m)) }, "snacks");
    expect(inferMealSlotFromText("some almonds as a snack", at(12), cfg)).toBe(EXTRA);
  });

  it("reads this device's config by default", () => {
    saveMealConfig(hide(defaultMealConfig(), "dinner"));
    expect(inferMealSlotFromText("pasta for dinner", at(19))).toBe("breakfast");
  });
});

describe("check-ins skip hidden meals and keep default names", () => {
  const input = (overrides: Partial<MealCheckInInputs> = {}): MealCheckInInputs => ({
    schedule: defaultSchedule("UTC"),
    diary: [],
    energyLogged: 100,
    energyTarget: 2000,
    streakDays: 1,
    privacyMode: "progress",
    now: new Date("2026-11-16T05:00:00Z"),
    ...overrides,
  });

  it("schedules no check-in for a hidden default", () => {
    const all = buildMissedMealScheduleItems(input({ meals: defaultMealConfig() }));
    expect(all.map((i) => i.mealSlot)).toContain("lunch");
    const items = buildMissedMealScheduleItems(input({ meals: hide(defaultMealConfig(), "lunch") }));
    expect(items.map((i) => i.mealSlot)).not.toContain("lunch");
    expect(items.map((i) => i.mealSlot)).toContain("dinner");
    // copy keeps the default names
    expect(items.find((i) => i.mealSlot === "dinner")?.subtitle).toBe("Dinner window is passing");
  });

  it("the widget never points at a hidden meal and counts only visible ones", () => {
    const meals = hide(defaultMealConfig(), "lunch");
    const entry = (meal: string): DiaryEntry => ({ id: meal, date: "2026-11-16", meal, foodId: "banana", name: "Banana", grams: 100, addedAt: 1 });
    const snap = buildMealCheckInWidgetSnapshot(input({ now: new Date("2026-11-16T13:20:00Z"), meals, diary: [entry("breakfast"), entry("lunch")] }));
    expect(snap.mealSlot).toBe("dinner");
    expect(snap.mealsLogged).toBe(1);
    expect(snap.footer).toContain("1 of 2 meals logged today");
  });
});

describe("export carries meal_name", () => {
  const entry = (id: string, meal: string): DiaryEntry => ({ id, date: "2026-12-10", meal, foodId: "x", name: `Food ${id}`, grams: 10, addedAt: 1 });
  const cell = (csv: string, row: number, col: string) => {
    const lines = csv.trim().split("\r\n");
    return lines[row].split(",")[lines[0].split(",").indexOf(col)];
  };

  it("puts meal_name right after meal; default, renamed, added, hidden and unknown meals", () => {
    let cfg = defaultMealConfig();
    const renamed = renameMeal(cfg, "lunch", "Midday", NOW);
    if (!renamed.ok) throw new Error("rename");
    cfg = renamed.config;
    const added = addMeal(cfg, NOW, EXTRA);
    if (!added.ok) throw new Error("add");
    cfg = hide(added.config, "snacks");
    const diary = [entry("1", "breakfast"), entry("2", "lunch"), entry("3", EXTRA), entry("4", "snacks"), entry("5", "11111111-2222-4333-8444-555555555555")];
    const csv = buildDiaryCsv(diary, () => undefined, { today: "2026-12-12", meals: cfg });
    const headers = csv.split("\r\n")[0].split(",");
    expect(headers.indexOf("meal_name")).toBe(headers.indexOf("meal") + 1);
    expect([1, 2, 3, 4, 5].map((r) => cell(csv, r, "meal_name"))).toEqual(["Breakfast", "Midday", "Meal 5", "Snacks", "Other meal"]);
    expect(cell(csv, 3, "meal")).toBe(EXTRA);
    expect(cell(csv, 5, "meal")).toBe("11111111-2222-4333-8444-555555555555");
  });
});

describe("MCP log_meal fallback (pure part)", () => {
  const rec = (id: string, order: number, archivedAt: string | null = null, name: string | null = null) => ({ id, name, order, archivedAt, updatedAt: NOW });
  it("hidden default goes to the first visible meal; no document keeps the request", () => {
    const body = { v: 1, value: [rec("breakfast", 0, NOW), rec("lunch", 1), rec("dinner", 2), rec("snacks", 3)] };
    expect(resolveAccountMeal("breakfast", body)).toBe("lunch");
    expect(resolveAccountMeal("dinner", body)).toBe("dinner");
    expect(resolveAccountMeal("breakfast", null)).toBe("breakfast");
    expect(mealConfigFromDocument({ v: 1, value: "bad" }).meals).toHaveLength(4);
  });
});
