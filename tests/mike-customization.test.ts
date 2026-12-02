import { beforeEach, describe, expect, it } from "vitest";
import {
  MIKE_CUSTOMIZATION_STORAGE_KEY,
  MIKE_THEMES,
  loadState,
  sanitizeState,
  saveState,
} from "../src/lib/mikeCustomization";

describe("Mike customization", () => {
  beforeEach(() => localStorage.clear());

  it("offers five free themes with no violet hues", () => {
    expect(MIKE_THEMES.map(({ id }) => id)).toEqual(["classic", "ember", "tide", "harvest", "sage"]);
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

  it("falls back to the classic look for anything unreadable", () => {
    expect(sanitizeState("garbage").appearance.themeId).toBe("classic");
    expect(sanitizeState({ version: 2, appearance: { themeId: "ember" } }).appearance.themeId).toBe("classic");
  });

  it("ignores the retired gem and wardrobe fields in a legacy payload", () => {
    const state = sanitizeState({
      version: 1,
      appearance: { themeId: "ember", outfitId: "hoodie", glassesId: "shades", accessoryId: "chef-hat" },
      gems: 140,
      unlockedIds: ["shades", "citrus"],
      awardedReceipts: ["goal:first-meal", "goal:streak-7"],
      onboardingCustomized: true,
      journeySeen: true,
    });
    expect(state).toEqual({
      version: 1,
      appearance: { themeId: "ember" },
      onboardingCustomized: true,
      journeySeen: true,
    });
  });

  it("maps a theme that only existed behind gems back to classic", () => {
    for (const themeId of ["citrus", "terracotta", "slate"]) {
      expect(sanitizeState({ version: 1, appearance: { themeId } }).appearance.themeId).toBe("classic");
    }
  });

  it("loads a legacy stored payload without throwing and drops the dead fields on the next save", () => {
    localStorage.setItem(MIKE_CUSTOMIZATION_STORAGE_KEY, JSON.stringify({
      version: 1,
      appearance: { themeId: "tide", outfitId: "jersey", glassesId: "gold-rim", accessoryId: "golden-leaf" },
      gems: 60,
      unlockedIds: ["citrus"],
      awardedReceipts: ["goal:first-meal"],
      onboardingCustomized: true,
      journeySeen: false,
    }));
    const loaded = loadState();
    expect(loaded.appearance.themeId).toBe("tide");
    expect(loaded.onboardingCustomized).toBe(true);
    saveState(loaded);
    const saved = JSON.parse(localStorage.getItem(MIKE_CUSTOMIZATION_STORAGE_KEY)!);
    expect(Object.keys(saved).sort()).toEqual(["appearance", "journeySeen", "onboardingCustomized", "version"]);
    expect(saved.appearance).toEqual({ themeId: "tide" });
  });

  it("treats a malformed stored payload as the default state", () => {
    localStorage.setItem(MIKE_CUSTOMIZATION_STORAGE_KEY, "{not json");
    expect(loadState()).toEqual({
      version: 1,
      appearance: { themeId: "classic" },
      onboardingCustomized: false,
      journeySeen: false,
    });
  });
});
