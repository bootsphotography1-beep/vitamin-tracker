import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EVENT_PROPERTY_ALLOWLIST,
  onAnalyticsEvent,
  resetAnalyticsForTests,
  sanitizeAnalyticsProperties,
  trackEvent,
  type AnalyticsRecord,
} from "../src/lib/analytics";

const UUID = "3f2c9d8e-1a2b-4c3d-8e4f-5a6b7c8d9e0f";

let seen: AnalyticsRecord[] = [];
let off: () => void;
beforeEach(() => {
  seen = [];
  off = onAnalyticsEvent((record) => seen.push(record));
});
afterEach(() => {
  off();
  resetAnalyticsForTests();
});

describe("Meals analytics: allowlist", () => {
  it("adds the five events with counts and booleans only", () => {
    expect(EVENT_PROPERTY_ALLOWLIST.meals_settings_opened).toEqual([]);
    expect(EVENT_PROPERTY_ALLOWLIST.meal_added).toEqual(["meal_count"]);
    expect(EVENT_PROPERTY_ALLOWLIST.meal_removed).toEqual(["meal_count"]);
    expect(EVENT_PROPERTY_ALLOWLIST.meal_renamed).toEqual(["is_default"]);
    expect(EVENT_PROPERTY_ALLOWLIST.meals_reordered).toEqual([]);
  });

  it("drops every property that is not allowlisted (names, ids, slots)", () => {
    trackEvent("meal_added", { meal_count: 5, meal_name: "Pre-workout", meal_id: UUID, meal_slot: "extra" });
    trackEvent("meal_renamed", { is_default: true, name: "Brekkie", meal_id: "breakfast" });
    trackEvent("meals_reordered", { meal_id: UUID, order: [UUID] });
    trackEvent("meals_settings_opened", { meal_name: "x" });
    for (const record of seen) {
      const keys = Object.keys(record.properties);
      expect(keys).not.toContain("meal_name");
      expect(keys).not.toContain("meal_id");
      expect(keys).not.toContain("name");
      expect(keys).not.toContain("order");
    }
    expect(seen[0].properties.meal_count).toBe(5);
    expect(seen[0].properties).not.toHaveProperty("meal_slot");
    expect(seen[1].properties.is_default).toBe(true);
  });

  it("keeps meal_count a whole number from 0 to 10 and is_default a boolean", () => {
    expect(sanitizeAnalyticsProperties("meal_removed", { meal_count: 3 })).toEqual({ meal_count: 3 });
    expect(sanitizeAnalyticsProperties("meal_removed", { meal_count: "3" })).toEqual({});
    expect(sanitizeAnalyticsProperties("meal_removed", { meal_count: 2.5 })).toEqual({});
    expect(sanitizeAnalyticsProperties("meal_removed", { meal_count: 99 })).toEqual({});
    expect(sanitizeAnalyticsProperties("meal_renamed", { is_default: "yes" })).toEqual({});
    expect(sanitizeAnalyticsProperties("meal_renamed", { is_default: false })).toEqual({ is_default: false });
  });
});

describe("Meals analytics: meal_slot value check", () => {
  const slot = (value: unknown) => sanitizeAnalyticsProperties("recipe_meal_logged", { meal_slot: value, ingredient_count: 2 });

  it("passes the four default slots and extra", () => {
    for (const value of ["breakfast", "lunch", "dinner", "snacks", "extra"]) expect(slot(value).meal_slot).toBe(value);
  });

  it("maps a meal id (uuid shape) to extra, never passing it through", () => {
    expect(slot(UUID).meal_slot).toBe("extra");
    expect(slot(UUID.toUpperCase()).meal_slot).toBe("extra");
    expect(JSON.stringify(slot(UUID))).not.toContain(UUID);
  });

  it("drops a custom meal name or anything else", () => {
    for (const value of ["Pre-workout", "Meal 5", "BREAKFAST", "other", "", 5, null, { id: UUID }]) {
      expect(slot(value)).not.toHaveProperty("meal_slot");
    }
    expect(slot("Pre-workout").ingredient_count).toBe(2);
  });

  it("applies to every event that carries meal_slot", () => {
    trackEvent("onboarding_first_meal_logged", { meal_slot: UUID, food_count: 1 });
    trackEvent("onboarding_add_method_tapped", { meal_slot: "Pre-workout", method: "search" });
    expect(seen[0].properties.meal_slot).toBe("extra");
    expect(seen[1].properties).not.toHaveProperty("meal_slot");
  });
});
