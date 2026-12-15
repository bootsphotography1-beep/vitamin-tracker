import { describe, expect, it, beforeEach } from "vitest";
import { computeTotals } from "../src/lib/nutrition";
import { FOOD_MAP } from "../src/data/foods";
import { defaultState, loadState, saveState, STORAGE_KEY, type PersistedState } from "../src/lib/storage";
import { initialAppState, type Action } from "../src/state/AppStateContext";
import { reducer } from "../src/state/AppStateContext";

const getFood = (id: string) => FOOD_MAP[id];

/** Entries belong to one local day. Selecting or logging another day must
 *  never mix totals across dates. */
describe("date isolation", () => {
  it("totals only include the entries passed for that date", () => {
    const monday = [
      { foodId: "usda-173904", grams: 40, meal: "breakfast" as const },
      { foodId: "usda-173944", grams: 118, meal: "snacks" as const },
    ];
    const tuesday = [{ foodId: "usda-169704", grams: 158, meal: "lunch" as const }];

    const mondayTotals = computeTotals(monday, getFood);
    const tuesdayTotals = computeTotals(tuesday, getFood);
    const mondayOnly = computeTotals(
      [...monday, ...tuesday].slice(0, 2),
      getFood,
    );

    expect(mondayTotals.totals.energy.sum).not.toEqual(tuesdayTotals.totals.energy.sum);
    expect(mondayOnly.totals.energy.sum).toEqual(mondayTotals.totals.energy.sum);
  });

  it("reducer setDate switches the selected day without touching diary rows", () => {
    const state = initialAppState();
    state.diary = [
      {
        id: "e1",
        date: "2026-11-14",
        foodId: "usda-173904",
        grams: 40,
        name: "Rolled oats, dry",
        meal: "breakfast",
        addedAt: 1,
      },
    ];
    const next = reducer(state, { type: "setDate", date: "2026-11-15" });
    expect(next.selectedDate).toBe("2026-11-15");
    expect(next.diary).toHaveLength(1);
    expect(next.diary[0].date).toBe("2026-11-14");
  });

  it("saveEntry lands on the selected date only", () => {
    const state = initialAppState();
    state.selectedDate = "2026-11-15";
    const saved = reducer(state, {
      type: "saveEntry",
      entry: {
        id: "e2",
        date: state.selectedDate,
        foodId: "usda-173904",
        grams: 40,
        name: "Rolled oats, dry",
        meal: "breakfast",
        addedAt: Date.now(),
      },
    });
    expect(saved.diary.filter((e) => e.date === "2026-11-15")).toHaveLength(1);
  });
});

/** Persistence round-trip with a clean localStorage per test. */
describe("persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips state through storage", () => {
    const state: PersistedState = {
      version: 1,
      diary: [
        {
          id: "e1",
          date: "2026-11-15",
          foodId: "usda-173904",
          grams: 40,
          amount: 40,
          unit: "g",
          name: "Rolled oats, dry",
          meal: "breakfast",
          addedAt: 123,
        },
      ],
      customFoods: [
        {
          id: "custom-1",
          name: "My drink",
          servingGrams: 240,
          servingLabel: "1 serving",
          perServing: { energy: 160 },
          createdAt: 4,
        },
      ],
      preferences: { diet: "vegan", exclusions: ["dairy"] },
      demo: false,
      // v6 addition, round-tripped like the rest of the payload.
      savedPortions: [],
    };
    expect(saveState(state)).toBeNull();
    const loaded = loadState();
    expect(loaded.error).toBeNull();
    expect(loaded.state).toEqual(state);
  });

  it("a payload written before v6 still loads (no savedPortions field)", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [
          { id: "old-1", date: "2026-11-14", foodId: "usda-173904", grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
        ],
        customFoods: [
          { id: "custom-old", name: "My drink", servingGrams: 240, servingLabel: "1 serving", perServing: { energy: 160 }, createdAt: 4 },
        ],
        preferences: { diet: "vegan", exclusions: ["dairy"] },
        demo: true,
      }),
    );
    const loaded = loadState();
    expect(loaded.error).toBeNull();
    // Old diary, custom food and preferences survive untouched; the new
    // list simply starts empty instead of invalidating the payload.
    expect(loaded.state.diary).toHaveLength(1);
    expect(loaded.state.customFoods).toHaveLength(1);
    expect(loaded.state.preferences).toEqual({ diet: "vegan", exclusions: ["dairy"] });
    expect(loaded.state.demo).toBe(true);
    expect(loaded.state.savedPortions).toEqual([]);
  });

  it("invalid saved portions are dropped, valid ones survive a reload", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [
          { id: "keep", foodId: "usda-173904", grams: 40, name: "Rolled oats, dry", savedAt: 9 },
          { id: "bad-grams", foodId: "usda-173904", grams: 0, name: "x", savedAt: 1 },
          { id: "bad-shape", grams: 40 },
          null,
        ],
      }),
    );
    const loaded = loadState();
    expect(loaded.error).toBeNull();
    expect(loaded.state.savedPortions.map((p) => p.id)).toEqual(["keep"]);
  });

  it("corrupt storage falls back to defaults with an error message", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not json");
    const loaded = loadState();
    expect(loaded.state).toEqual(defaultState());
    expect(loaded.error).toMatch(/couldn't be saved|unreadable/i);
  });

  it("sanitize drops invalid diary rows instead of crashing", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [
          { id: "ok", date: "2026-11-15", foodId: "usda-173904", grams: 40, name: "x", meal: "breakfast", addedAt: 1 },
          { id: "bad", grams: -2 },
          null,
          { id: "bad2", date: "2026-11-15", foodId: "x", grams: "40" },
        ],
        customFoods: "nope",
        preferences: { diet: "none", exclusions: [] },
        demo: false,
      }),
    );
    const loaded = loadState();
    expect(loaded.state.diary).toHaveLength(1);
    expect(loaded.state.diary[0].id).toBe("ok");
    expect(loaded.state.customFoods).toEqual([]);
  });

  it("save failure returns an error message (quota / private mode)", () => {
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      const err = saveState(defaultState());
      expect(err).toMatch(/couldn't be saved/i);
    } finally {
      window.localStorage.setItem = original;
    }
  });
});
