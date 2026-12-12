import { describe, expect, it } from "vitest";
import { mealConfigFromDocument, resolveAccountMeal } from "../src/meals";

const T = "2026-12-12T08:00:00.000Z";
const EXTRA = "5f2b6a3c-1d4e-4f60-8a9b-0c1d2e3f4a5b";
const body = (meals: unknown[]) => ({ v: 1, value: meals });
const rec = (id: string, order: number, archivedAt: string | null = null, name: string | null = null) => ({ id, name, order, archivedAt, updatedAt: T });

describe("log_meal meal fallback for hidden meals", () => {
  it("no document, null or malformed bodies keep the requested meal", () => {
    for (const doc of [null, undefined, "x", {}, { v: 1, value: "nope" }]) {
      expect(resolveAccountMeal("dinner", doc)).toBe("dinner");
    }
    expect(mealConfigFromDocument(null).meals).toHaveLength(4);
  });

  it("a visible default is kept", () => {
    const doc = body([rec("breakfast", 0), rec("lunch", 1), rec("dinner", 2), rec("snacks", 3)]);
    expect(resolveAccountMeal("lunch", doc)).toBe("lunch");
  });

  it("a hidden default goes to the first visible meal", () => {
    const doc = body([rec("breakfast", 0, T), rec("lunch", 1), rec("dinner", 2), rec("snacks", 3)]);
    expect(resolveAccountMeal("breakfast", doc)).toBe("lunch");
  });

  it("the first visible meal can be one the person added", () => {
    const doc = body([rec(EXTRA, 0, null, "Pre-workout"), rec("breakfast", 1, T), rec("lunch", 2), rec("dinner", 3), rec("snacks", 4)]);
    expect(resolveAccountMeal("breakfast", doc)).toBe(EXTRA);
    expect(resolveAccountMeal("dinner", doc)).toBe("dinner");
  });
});
