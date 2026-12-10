import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOOD_ART, foodIconArt } from "../src/lib/foodIconArt";
import { iconForFood } from "../src/lib/foodIconMap";

const rows = readFileSync(join(__dirname, "..", "qa/food-icon-map.csv"), "utf8")
  .split("\n").slice(1)
  .map((line) => /^(usda-\d+),\d+,[\w-]+,(?:"((?:[^"]|"")*)"|([^,]*)),/.exec(line))
  .filter((m): m is RegExpExecArray => !!m)
  .map((m) => (m[2] ?? m[3] ?? "").replace(/""/g, '"'));

const NUT_FAMILY = new Set(["almond", "peanut", "mixed-nuts", "nut-butter", "seeds"]);

describe("nuts and seeds show the mixed-nuts art, never the meal plate", () => {
  it("maps almonds to the mixed-nuts drawing", () => {
    const almonds = foodIconArt("Almonds");
    expect(almonds.icon).toBe("almond");
    expect(almonds.shown).toBe("mixed-nuts");
    expect(almonds.src).toBe(FOOD_ART["mixed-nuts"]);
    expect(almonds.src).not.toBe(FOOD_ART["meal-plate"]);
  });

  it.each([
    ["Peanuts, all types, raw", "peanut"],
    ["Peanut butter, smooth", "nut-butter"],
    ["Cashew butter, plain", "nut-butter"],
    ["Seeds, sunflower seed kernels, dry roasted", "seeds"],
    ["Seeds, chia seeds, dried", "seeds"],
    ["Seeds, pumpkin and squash seed kernels, roasted", "seeds"],
    ["Nuts, walnuts, english", "mixed-nuts"],
    ["Nuts, pistachio nuts, raw", "mixed-nuts"],
    ["Snacks, trail mix, regular", "mixed-nuts"],
  ])("%s shows mixed-nuts", (name, icon) => {
    const art = foodIconArt(name);
    expect(art.icon).toBe(icon);
    expect(art.shown).toBe("mixed-nuts");
  });

  it("fixes the names that only mention a nut or seed", () => {
    expect(iconForFood("Raspberries, puree, with seeds").icon).toBe("berries-red");
    expect(iconForFood("Restaurant, Chinese, sesame chicken").icon).not.toBe("seeds");
    expect(iconForFood("Seeds, sunflower seed kernels from shell, dry roasted, with salt added").icon).toBe("seeds");
    expect(iconForFood("Nuts, mixed nuts, dry roasted, with peanuts, with salt added").icon).toBe("mixed-nuts");
  });

  it("covers every catalogue food the mapper puts in the nuts and seeds family", () => {
    const family = rows.filter((name) => NUT_FAMILY.has(iconForFood(name).icon));
    expect(family.length).toBeGreaterThan(150);
    const plate = family.filter((name) => foodIconArt(name).src === FOOD_ART["meal-plate"]);
    expect(plate).toEqual([]);
  });

  it("leaves no nut or seed food without a rule (no mapper fallback)", () => {
    // Bars, milks, pies and ice creams that mention a nut take the icon of what they are (batch 2 and later).
    const nutty = /\b(?:almonds?|peanuts?|walnuts?|pecans?|cashews?|pistachios?|hazelnuts?|macadamias?|sunflower|chia|flax|sesame|pepitas?|tahini|trail mix)\b/i;
    const stranded = rows.filter((name) => nutty.test(name) && iconForFood(name).fallback);
    expect(stranded).toEqual([]);
  });
});
