import { describe, expect, it } from "vitest";
import { buildNutrientContextModel } from "../src/components/desktop/nutrientContextModel";

const entries = [
  { id: "e1", name: "Lentil soup", value: 3.3 },
  { id: "e2", name: "Rolled oats", value: 1.9 },
  { id: "e3", name: "Mystery snack", value: null },
  { id: "e4", name: "Spinach", value: 9.1 },
];

describe("nutrient context model", () => {
  it("sorts contributors by amount, largest first, with formatted amounts", () => {
    const model = buildNutrientContextModel({ entries, unit: "mg", target: 18 });
    expect(model.contributors.map((item) => item.name)).toEqual(["Spinach", "Lentil soup", "Rolled oats"]);
    expect(model.contributors.map((item) => item.valueText)).toEqual(["9.1 mg", "3.3 mg", "1.9 mg"]);
  });

  it("counts foods that do not report the value instead of inventing a number", () => {
    const model = buildNutrientContextModel({ entries, unit: "mg", target: 18 });
    expect(model.unreportedCount).toBe(1);
    expect(model.contributors.some((item) => item.name === "Mystery snack")).toBe(false);
  });

  it("lists only foods with an amount above zero; reported zeros are counted, not listed", () => {
    const model = buildNutrientContextModel({
      entries: [
        { id: "z1", name: "Rolled oats, dry", value: 0 },
        { id: "z2", name: "Chicken breast, roasted", value: 0 },
        { id: "p1", name: "Banana", value: 10.4 },
        { id: "u1", name: "Unknown snack", value: null },
      ],
      unit: "mg",
      target: 90,
    });
    expect(model.contributors.map((item) => item.name)).toEqual(["Banana"]);
    expect(model.zeroCount).toBe(2);
    expect(model.unreportedCount).toBe(1);
    expect(model.note).toBe("Reported amounts add up to 12% of the target, so the total is partial. Banana is the largest reported contributor at 10.4 mg.");
  });

  it("says logged foods report none when every reported value is zero", () => {
    const model = buildNutrientContextModel({
      entries: [
        { id: "z1", name: "Rolled oats, dry", value: 0 },
        { id: "z2", name: "Chicken breast, roasted", value: 0 },
      ],
      unit: "mg",
      target: 90,
    });
    expect(model.contributors).toEqual([]);
    expect(model.zeroCount).toBe(2);
    expect(model.unreportedCount).toBe(0);
    expect(model.note).toBe("Logged foods report none of this nutrient for this day.");
  });

  it("writes the note from the logged values only: share of target and the top contributor", () => {
    const model = buildNutrientContextModel({ entries, unit: "mg", target: 18 });
    // 9.1 + 3.3 + 1.9 = 14.3 mg of 18 mg = 79%
    expect(model.note).toBe("Reported amounts add up to 79% of the target, so the total is partial. Spinach is the largest reported contributor at 9.1 mg.");
  });

  it("shows — for an unknown target and leaves out the percentage", () => {
    const model = buildNutrientContextModel({ entries, unit: "mg", target: null });
    expect(model.targetText).toBe("—");
    expect(model.note).not.toContain("%");
    expect(model.note).toContain("Spinach is the largest reported contributor at 9.1 mg.");
  });

  it("says so when no food reports the nutrient, and shows — for an unknown target", () => {
    const model = buildNutrientContextModel({
      entries: [{ id: "x", name: "Water", value: null }],
      unit: "µg",
      target: null,
    });
    expect(model.contributors).toEqual([]);
    expect(model.unreportedCount).toBe(1);
    expect(model.note).toBe("No logged food reports this nutrient for this day.");
    expect(model.targetText).toBe("—");
  });

  it("formats the target with its unit when it is known", () => {
    const model = buildNutrientContextModel({ entries: [], unit: "mg", target: 90 });
    expect(model.targetText).toBe("90 mg");
    expect(model.note).toBe("No logged food reports this nutrient for this day.");
  });
});
