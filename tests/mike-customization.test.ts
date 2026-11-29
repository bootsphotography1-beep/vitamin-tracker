import { beforeEach, describe, expect, it } from "vitest";
import {
  MIKE_STARTER_THEMES,
  MIKE_THEMES,
  evaluateMikeGoals,
  loadState,
  sanitizeState,
  saveState,
  setMikeCosmetic,
} from "../src/lib/mikeCustomization";

const TODAY = "2026-01-01";
const meal = { id: "entry-1", date: TODAY, meal: "breakfast" } as const;

describe("Mike customization", () => {
  beforeEach(() => localStorage.clear());

  it("offers five free starter themes with no violet hues", () => {
    expect(MIKE_STARTER_THEMES.map(({ id }) => id)).toEqual(["classic", "ember", "tide", "harvest", "sage"]);
    for (const theme of MIKE_THEMES) {
      const colors = [theme.bodyLeft, theme.bodyRight, theme.sproutDark, theme.sproutLight, theme.accent, theme.pillTintLight, theme.pillTintDark];
      for (const color of colors) {
        const [red, green, blue] = color.match(/[0-9a-f]{2}/gi)!.map((channel) => parseInt(channel, 16) / 255);
        const max = Math.max(red, green, blue);
        const min = Math.min(red, green, blue);
        const delta = max - min;
        if (delta === 0) continue;
        const hue = (60 * (max === red ? (green - blue) / delta : max === green ? 2 + (blue - red) / delta : 4 + (red - green) / delta) + 360) % 360;
        const saturation = delta / (1 - Math.abs(max + min - 1));
        expect(hue >= 250 && hue <= 315 && saturation > 0.12, color).toBe(false);
      }
    }
  });

  it("drops corrupt receipts, balances, and locked cosmetics on load", () => {
    expect(sanitizeState("garbage").appearance.themeId).toBe("classic");
    const state = sanitizeState({
      version: 1,
      appearance: { themeId: "ember", glassesId: "shades", accessoryId: "chef-hat" },
      gems: -10,
      unlockedIds: ["shades", "unknown", "shades"],
      awardedReceipts: ["goal:first-meal", "goal:first-meal", "goal:full-day:2026-02-31", "goal:weekly-plan:2026-01-01"],
    });
    expect(state.appearance).toEqual({ themeId: "ember", outfitId: "none", glassesId: "shades", accessoryId: "sprout" });
    expect(state.gems).toBe(0);
    expect(state.unlockedIds).toEqual(["shades"]);
    expect(state.awardedReceipts).toEqual(["goal:first-meal"]);
  });

  it("keeps the first meal award across Undo, reload, and re-log", () => {
    const initial = loadState();
    const first = evaluateMikeGoals({ diary: [meal], todayKey: TODAY });
    expect(first.gemsDelta).toBe(25);
    saveState({ ...initial, gems: first.gemsDelta, awardedReceipts: first.newReceipts });
    const reloaded = loadState();
    expect(reloaded.gems).toBe(25);
    expect(evaluateMikeGoals({ diary: [], todayKey: TODAY, awardedReceipts: reloaded.awardedReceipts }).gemsDelta).toBe(0);
    expect(evaluateMikeGoals({ diary: [{ ...meal, id: "relogged" }], todayKey: TODAY, awardedReceipts: reloaded.awardedReceipts }).gemsDelta).toBe(0);
  });

  it("checks the real breakfast, lunch, and dinner slots and complete protein values", () => {
    const diary = [meal, { ...meal, meal: "lunch", id: "entry-2" }] as const;
    const base = { diary, todayKey: TODAY, targets: { protein: 100 } };
    expect(evaluateMikeGoals({
      ...base,
      diary: [...diary, { ...meal, meal: "dinner", id: "demo-dinner" }],
      totals: { protein: { sum: 95, complete: false } },
    }).newReceipts).toEqual(["goal:first-meal"]);
    expect(evaluateMikeGoals({
      ...base,
      diary: [...diary, { ...meal, meal: "dinner", id: "entry-3" }],
      totals: { protein: { sum: 90, complete: true } },
      currentDayStreak: 3,
    }).newReceipts).toEqual(["goal:first-meal", `goal:full-day:${TODAY}`, `goal:protein-target:${TODAY}`, "goal:streak-3"]);
    expect(evaluateMikeGoals({ ...base, diary: [{ ...meal, id: "demo-lunch" }] }).gemsDelta).toBe(0);
  });

  it("deducts only once, equips atomically, and rejects locked items without enough gems", () => {
    const initial = { ...loadState(), gems: 70 };
    expect(setMikeCosmetic(initial, "shades")).toBe(initial);
    const unlocked = setMikeCosmetic(initial, "shades", true);
    expect(unlocked.gems).toBe(0);
    expect(unlocked.appearance.glassesId).toBe("shades");
    expect(unlocked.unlockedIds).toEqual(["shades"]);
    saveState(unlocked);
    const reloaded = loadState();
    expect(setMikeCosmetic(reloaded, "shades", true)).toBe(reloaded);
    expect(setMikeCosmetic(reloaded, "chef-hat", true)).toBe(reloaded);
  });
});
