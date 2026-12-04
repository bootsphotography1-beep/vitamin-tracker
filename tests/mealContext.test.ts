import { describe, expect, it } from "vitest";
import { slotForScheduledMeal } from "../src/lib/mealContext";

// Only the slot mapping is live: meal check-in reminders use it. The resolver tests that were here covered a meal
// context resolver with no UI consumer; they were removed with that resolver (R6-WEB).
describe("scheduled meal slots", () => {
  it("recognises stable ids and exact canonical names only", () => {
    expect(slotForScheduledMeal({ id: "meal-breakfast", name: "Anything" })).toBe("breakfast");
    expect(slotForScheduledMeal({ id: "x", name: "Lunch" })).toBe("lunch");
    expect(slotForScheduledMeal({ id: "x", name: "lunch" })).toBe("lunch");
    expect(slotForScheduledMeal({ id: "x", name: "Snacks" })).toBe("snacks");
    expect(slotForScheduledMeal({ id: "x", name: "Brunch" })).toBeNull();
    expect(slotForScheduledMeal({ id: "x", name: "Morning oats" })).toBeNull();
  });
});
