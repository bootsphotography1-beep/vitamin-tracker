import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_VISIBLE_MEALS,
  MEAL_CONFIG_KEY,
  addMeal,
  allMeals,
  archiveMeal,
  defaultMealConfig,
  firstVisibleMealId,
  getMealConfig,
  loadMealConfig,
  mealGroupsForDay,
  mealName,
  mealStatus,
  mergeMealConfigs,
  moveMeal,
  moveMealBy,
  nextMealName,
  normalizeMealConfig,
  renameMeal,
  resetMealConfigForTests,
  resolveLogMeal,
  restoreMeal,
  saveMealConfig,
  validateMealName,
  visibleMeals,
  type MealConfig,
} from "../src/lib/diaryMeals";

const T = (n: number) => new Date(Date.UTC(2026, 11, 12, 12, 0, n)).toISOString();
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  expect(r.ok).toBe(true);
  return r as Extract<T, { ok: true }>;
}

function withExtras(count: number): MealConfig {
  let config = defaultMealConfig();
  for (let i = 0; i < count; i += 1) {
    config = ok(addMeal(config, T(i + 1), `${i.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`)).config;
  }
  return config;
}

beforeEach(() => {
  window.localStorage.clear();
  resetMealConfigForTests();
});

describe("defaults", () => {
  it("missing config is the four defaults, in order, with their fixed ids and names", () => {
    const config = loadMealConfig();
    expect(visibleMeals(config).map((m) => [m.id, mealName(config, m.id)])).toEqual([
      ["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"], ["snacks", "Snacks"],
    ]);
  });

  it("normalising garbage gives the defaults and never throws", () => {
    for (const raw of [null, undefined, 5, "x", [], {}, { meals: "no" }, { meals: [null, 3, { id: "nope" }] }]) {
      expect(visibleMeals(normalizeMealConfig(raw)).map((m) => m.id)).toEqual(["breakfast", "lunch", "dinner", "snacks"]);
    }
  });

  it("a config missing a default gets it back (defaults are forever)", () => {
    const config = normalizeMealConfig({ v: 1, meals: [{ id: "lunch", name: "Midday", order: 0, archivedAt: null, updatedAt: T(1) }] });
    expect(allMeals(config).map((m) => m.id).sort()).toEqual(["breakfast", "dinner", "lunch", "snacks"]);
    expect(mealName(config, "lunch")).toBe("Midday");
  });

  it("can never end with every meal archived", () => {
    const hidden = defaultMealConfig().meals.map((m) => ({ ...m, archivedAt: T(1) }));
    expect(visibleMeals(normalizeMealConfig({ v: 1, meals: hidden })).length).toBe(1);
  });
});

describe("add", () => {
  it("names a new meal Meal 5, then the lowest unused N", () => {
    let config = defaultMealConfig();
    const a = ok(addMeal(config, T(1), U1));
    expect(mealName(a.config, U1)).toBe("Meal 5");
    const b = ok(addMeal(a.config, T(2), U2));
    expect(mealName(b.config, U2)).toBe("Meal 6");
    // Meal 5 is renamed: the next new meal takes 5 again.
    config = ok(renameMeal(b.config, U1, "Pre-workout", T(3))).config;
    expect(nextMealName(config)).toBe("Meal 5");
  });

  it("only visible meals count toward the name check and the limit", () => {
    let config = ok(addMeal(defaultMealConfig(), T(1), U1)).config;
    config = ok(archiveMeal(config, U1, T(2))).config;
    expect(nextMealName(config)).toBe("Meal 5");
  });

  it("stops at 10 visible meals and does not count archived ones", () => {
    const full = withExtras(MAX_VISIBLE_MEALS - 4);
    expect(visibleMeals(full)).toHaveLength(10);
    const blocked = addMeal(full, T(50));
    expect(blocked).toEqual({ ok: false, reason: "limit" });
    const archived = ok(archiveMeal(full, "snacks", T(51))).config;
    expect(ok(addMeal(archived, T(52))).config.meals.length).toBe(11);
  });

  it("extra meals get lowercase uuid ids", () => {
    const added = ok(addMeal(defaultMealConfig(), T(1)));
    expect(added.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

describe("rename", () => {
  const base = ok(addMeal(defaultMealConfig(), T(1), U1)).config;

  it("trims, accepts 1 to 24 characters, and keeps default ids when a default is renamed", () => {
    const r = ok(renameMeal(base, "snacks", "  Treats  ", T(2)));
    expect(mealName(r.config, "snacks")).toBe("Treats");
    expect(r.config.meals.find((m) => m.id === "snacks")?.id).toBe("snacks");
    expect(validateMealName(base, null, "x".repeat(24)).ok).toBe(true);
  });

  it("shows the three errors with the exact copy keys", () => {
    expect(renameMeal(base, U1, "   ", T(2))).toEqual({ ok: false, reason: "empty" });
    expect(renameMeal(base, U1, "x".repeat(25), T(2))).toEqual({ ok: false, reason: "tooLong" });
    expect(renameMeal(base, U1, "lunch", T(2))).toEqual({ ok: false, reason: "duplicate" });
    expect(renameMeal(base, U1, "  DINNER ", T(2))).toEqual({ ok: false, reason: "duplicate" });
  });

  it("a meal may keep its own name; a name used only by an archived meal is free", () => {
    expect(ok(renameMeal(base, U1, "Meal 5", T(2))).config).toBeTruthy();
    const hidden = ok(archiveMeal(base, "snacks", T(2))).config;
    expect(ok(renameMeal(hidden, U1, "Snacks", T(3))).config).toBeTruthy();
  });

  it("renaming a default back to its own name stores null again", () => {
    const renamed = ok(renameMeal(defaultMealConfig(), "lunch", "Midday", T(1))).config;
    const back = ok(renameMeal(renamed, "lunch", "Lunch", T(2))).config;
    expect(back.meals.find((m) => m.id === "lunch")?.name).toBeNull();
  });
});

describe("reorder", () => {
  it("moves up and down by one and by index, restamping only the meals that moved", () => {
    const config = defaultMealConfig();
    const down = ok(moveMealBy(config, "breakfast", 1, T(1))).config;
    expect(visibleMeals(down).map((m) => m.id)).toEqual(["lunch", "breakfast", "dinner", "snacks"]);
    expect(down.meals.find((m) => m.id === "dinner")?.updatedAt).toBe(config.meals.find((m) => m.id === "dinner")?.updatedAt);
    const up = ok(moveMealBy(down, "snacks", -1, T(2))).config;
    expect(visibleMeals(up).map((m) => m.id)).toEqual(["lunch", "breakfast", "snacks", "dinner"]);
    expect(visibleMeals(ok(moveMeal(up, "dinner", 0, T(3))).config)[0].id).toBe("dinner");
  });

  it("the first cannot move up and the last cannot move down", () => {
    expect(moveMealBy(defaultMealConfig(), "breakfast", -1, T(1))).toEqual({ ok: false, reason: "same" });
    expect(moveMealBy(defaultMealConfig(), "snacks", 1, T(1))).toEqual({ ok: false, reason: "same" });
  });

  it("an archived meal keeps its old spot while the visible ones are reordered", () => {
    let config = ok(archiveMeal(defaultMealConfig(), "lunch", T(1))).config;
    config = ok(moveMealBy(config, "breakfast", 1, T(2))).config;
    expect(visibleMeals(config).map((m) => m.id)).toEqual(["dinner", "breakfast", "snacks"]);
    const restored = ok(restoreMeal(config, "lunch", T(3))).config;
    // Lunch kept its slot (position 1) while breakfast and dinner swapped around it.
    expect(visibleMeals(restored).map((m) => m.id)).toEqual(["dinner", "lunch", "breakfast", "snacks"]);
  });
});

describe("hide, remove and restore (archive, never delete)", () => {
  it("hiding a default archives it and keeps the record", () => {
    const config = ok(archiveMeal(defaultMealConfig(), "snacks", T(1))).config;
    expect(mealStatus(config, "snacks")).toBe("hidden");
    expect(config.meals).toHaveLength(4);
  });

  it("removing an extra meal is an archive tagged removed", () => {
    const config = ok(archiveMeal(ok(addMeal(defaultMealConfig(), T(1), U1)).config, U1, T(2))).config;
    expect(mealStatus(config, U1)).toBe("removed");
    expect(config.meals.some((m) => m.id === U1)).toBe(true);
  });

  it("the last visible meal cannot be hidden or removed", () => {
    let config = defaultMealConfig();
    for (const id of ["breakfast", "lunch", "dinner"]) config = ok(archiveMeal(config, id, T(1))).config;
    expect(archiveMeal(config, "snacks", T(2))).toEqual({ ok: false, reason: "last-visible" });
  });

  it("a restored default returns to its old spot, a restored extra meal goes to the end", () => {
    let config = ok(addMeal(defaultMealConfig(), T(1), U1)).config;
    config = ok(archiveMeal(config, "breakfast", T(2))).config;
    config = ok(archiveMeal(config, U1, T(3))).config;
    const a = ok(restoreMeal(config, "breakfast", T(4))).config;
    expect(visibleMeals(a)[0].id).toBe("breakfast");
    const b = ok(restoreMeal(a, U1, T(5))).config;
    expect(visibleMeals(b).at(-1)?.id).toBe(U1);
  });

  it("an Undo right after removing an extra meal puts it back where it was", () => {
    let config = ok(addMeal(defaultMealConfig(), T(1), U1)).config;
    config = ok(moveMeal(config, U1, 1, T(2))).config;
    const removed = ok(archiveMeal(config, U1, T(3))).config;
    const undone = ok(restoreMeal(removed, U1, T(4), { inPlace: true })).config;
    expect(visibleMeals(undone).map((m) => m.id)).toEqual(["breakfast", U1, "lunch", "dinner", "snacks"]);
  });

  it("restore is blocked at 10 visible; a clashing name is renamed to the next Meal N", () => {
    const full = withExtras(6);
    const first = full.meals.find((m) => !["breakfast", "lunch", "dinner", "snacks"].includes(m.id))!;
    const removed = ok(archiveMeal(full, first.id, T(60))).config;
    const refilled = ok(addMeal(removed, T(61))).config;
    expect(restoreMeal(refilled, first.id, T(62))).toEqual({ ok: false, reason: "limit" });
    const room = ok(archiveMeal(refilled, "snacks", T(63))).config;
    const back = ok(restoreMeal(room, first.id, T(64))).config;
    const names = visibleMeals(back).map((m) => mealName(back, m.id).toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("what Today shows", () => {
  const entries = [
    { id: "e1", meal: "breakfast" },
    { id: "e2", meal: "snacks" },
    { id: "e3", meal: U2 },
  ];

  it("visible meals first, archived meals only when they have entries, unknown ids in Other meal at the end", () => {
    let config = ok(addMeal(defaultMealConfig(), T(1), U1)).config;
    config = ok(archiveMeal(config, "snacks", T(2))).config;
    const groups = mealGroupsForDay(config, entries);
    expect(groups.map((g) => [g.id, g.name, g.tag, g.isLogTarget])).toEqual([
      ["breakfast", "Breakfast", null, true],
      ["lunch", "Lunch", null, true],
      ["dinner", "Dinner", null, true],
      [U1, "Meal 5", null, true],
      ["snacks", "Snacks", "Hidden", false],
      ["other", "Other meal", null, false],
    ]);
    expect(groups.at(-1)?.entryIds).toEqual(["e3"]);
  });

  it("a removed extra meal with entries shows Removed; an empty archived meal is not listed", () => {
    let config = ok(addMeal(defaultMealConfig(), T(1), U1)).config;
    config = ok(archiveMeal(config, U1, T(2))).config;
    expect(mealGroupsForDay(config, [{ id: "x", meal: U1 }]).find((g) => g.id === U1)?.tag).toBe("Removed");
    expect(mealGroupsForDay(config, []).some((g) => g.id === U1)).toBe(false);
  });
});

describe("fallbacks to the first visible meal", () => {
  it("resolveLogMeal keeps a visible target and falls back when the target is hidden or unknown", () => {
    let config = ok(archiveMeal(defaultMealConfig(), "breakfast", T(1))).config;
    expect(resolveLogMeal(config, "lunch")).toBe("lunch");
    expect(resolveLogMeal(config, "breakfast")).toBe("lunch");
    expect(resolveLogMeal(config, U2)).toBe("lunch");
    expect(resolveLogMeal(config, null)).toBe("lunch");
    config = defaultMealConfig();
    expect(firstVisibleMealId(config)).toBe("breakfast");
  });
});

describe("sync merge", () => {
  it("keeps every meal, the newer record wins per meal, and orders are normalised", () => {
    const local = ok(renameMeal(ok(addMeal(defaultMealConfig(), T(1), U1)).config, "lunch", "Midday", T(5))).config;
    const remote = ok(renameMeal(ok(addMeal(defaultMealConfig(), T(2), U2)).config, "lunch", "Noon", T(9))).config;
    const merged = mergeMealConfigs(local, remote);
    expect(mealName(merged, "lunch")).toBe("Noon");
    expect(merged.meals.some((m) => m.id === U1)).toBe(true);
    expect(merged.meals.some((m) => m.id === U2)).toBe(true);
    expect(allMeals(merged).map((m) => m.order)).toEqual(allMeals(merged).map((_, i) => i));
  });

  it("a remote hide wins over an older local edit and an archived record is never dropped", () => {
    const local = defaultMealConfig();
    const remote = ok(archiveMeal(defaultMealConfig(), "snacks", T(3))).config;
    expect(mealStatus(mergeMealConfigs(local, remote), "snacks")).toBe("hidden");
  });
});

describe("local store", () => {
  it("round-trips through localStorage under mike:diary-meals:v1", () => {
    const added = ok(addMeal(defaultMealConfig(), T(1), U1)).config;
    saveMealConfig(added);
    const raw = JSON.parse(window.localStorage.getItem(MEAL_CONFIG_KEY) ?? "null");
    expect(raw.v).toBe(1);
    expect(raw.meals.find((m: { id: string }) => m.id === U1).name).toBe("Meal 5");
    resetMealConfigForTests();
    expect(mealName(getMealConfig(), U1)).toBe("Meal 5");
  });

  it("a corrupt value falls back to the defaults", () => {
    window.localStorage.setItem(MEAL_CONFIG_KEY, "{not json");
    expect(visibleMeals(loadMealConfig())).toHaveLength(4);
  });
});
