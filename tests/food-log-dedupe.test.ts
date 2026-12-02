import { describe, expect, it } from "vitest";
import { upsertFoodLogDraft, type FoodLogDraft } from "../src/lib/foodLogDraft";

function makeDraft(overrides: Partial<FoodLogDraft>): FoodLogDraft {
  return {
    id: "fld-1",
    step: "portion",
    query: "Rolled oats",
    tab: "all",
    food: {
      foodId: "usda-173904",
      name: "Rolled oats, dry",
      qualifier: "dry",
      per100g: { energy: 379 },
    },
    amount: "65",
    mode: "grams",
    servingLabel: "",
    servingGrams: 0,
    meal: "breakfast",
    date: "2026-11-22",
    quickLog: false,
    updatedAt: 100,
    ...overrides,
  };
}

describe("upsertFoodLogDraft semantic deduplication", () => {
  it("deduplicates a second search→portion session even when its id was created during search", () => {
    const first = makeDraft({ id: "fld-1", query: "Rolled oats", updatedAt: 100 });
    // Second session first checkpoints as a search draft with a brand-new id:
    const secondSearch = makeDraft({
      id: "fld-2",
      step: "search",
      query: "oats",
      food: null,
      amount: "",
      updatedAt: 200,
    });
    const afterSearch = upsertFoodLogDraft([first], secondSearch);
    expect(afterSearch).toHaveLength(2);

    // Then the user picks Rolled oats and types 65 g on that same session id:
    const secondPortion = makeDraft({
      id: "fld-2",
      step: "portion",
      query: "oats",
      amount: "65",
      updatedAt: 300,
    });
    const afterPortion = upsertFoodLogDraft(afterSearch, secondPortion);
    expect(afterPortion).toHaveLength(1);
    expect(afterPortion[0].id).toBe("fld-2");
    expect(afterPortion[0].amount).toBe("65");
  });

  it("keeps genuinely distinct portions (different grams or meals) separate", () => {
    const first = makeDraft({ id: "fld-1", amount: "65", meal: "breakfast" });
    const differentGrams = makeDraft({ id: "fld-2", amount: "40", meal: "breakfast" });
    const differentMeal = makeDraft({ id: "fld-3", amount: "65", meal: "lunch" });
    const list = upsertFoodLogDraft(upsertFoodLogDraft([first], differentGrams), differentMeal);
    expect(list).toHaveLength(3);
  });
});
