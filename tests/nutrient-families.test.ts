import { describe, expect, it } from "vitest";
import { RING_NUTRIENT_ORDER } from "../src/components/micronutrientRingGeometry";
import { familyColor, familyOf, familyOfRingIndex, familySoft, MEAL_FAMILY } from "../src/lib/nutrientFamilies";

describe("nutrient families", () => {
  it("splits the 28 ring segments 5 / 9 / 3 / 6 / 5 in ring order", () => {
    const counts: Record<string, number> = {};
    RING_NUTRIENT_ORDER.forEach((_, index) => {
      const family = familyOfRingIndex(index);
      counts[family] = (counts[family] ?? 0) + 1;
    });
    expect(counts).toEqual({ sun: 5, leaf: 9, sky: 3, berry: 6, coral: 5 });
  });

  it("maps nutrients to their family", () => {
    expect(familyOf("vitaminC")).toBe("sun");
    expect(familyOf("folateDfe")).toBe("leaf");
    expect(familyOf("choline")).toBe("leaf");
    expect(familyOf("magnesium")).toBe("sky");
    expect(familyOf("iron")).toBe("berry");
    expect(familyOf("chromium")).toBe("coral");
  });

  it("gives CSS token values and a family per meal", () => {
    expect(familyColor("berry")).toBe("var(--fam-berry)");
    expect(familySoft("coral")).toBe("var(--fam-coral-soft)");
    expect(MEAL_FAMILY.snacks).toBe("coral");
  });
});
