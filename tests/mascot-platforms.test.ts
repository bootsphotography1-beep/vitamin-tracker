import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildPlatforms, coversKeepout, freeIntervals, CLEARANCE, MIN_WIDTH, MARGIN, type Rect } from "../src/components/mascot/platforms";

const measured = JSON.parse(readFileSync("qa/mascot-v1/measure-dark.json", "utf8")) as { keepouts: Rect[]; cards: Rect[]; home: number[]; chrome: Rect[]; platforms: { kind: string; id: string; y: number; x1: number; x2: number }[] };
const input = {
  viewport: { w: 402, h: 874 }, insets: { top: 58, bottom: 34 },
  keepouts: measured.keepouts, cards: measured.cards,
  home: { x: measured.home[0], y: measured.home[1], w: measured.home[2], h: measured.home[3] },
  chromeTop: measured.chrome[0].y,
};

describe("platform solver", () => {
  it("never puts the buddy on a keep-out: sampled along every platform", () => {
    const platforms = buildPlatforms(input);
    expect(platforms.length).toBeGreaterThan(1);
    for (const p of platforms.filter((q) => q.kind !== "home")) {
      for (let x = p.x1; x <= p.x2; x += 4) expect(coversKeepout(x, p.y, input.keepouts)).toBe(false);
    }
  });

  it("every platform has the clear height and width the spec asks for", () => {
    for (const p of buildPlatforms(input).filter((q) => q.kind !== "home")) {
      const spans = freeIntervals(p.y, 8 + 18, 402 - 8 - 18, input.keepouts);
      expect(spans.some(([a, b]) => b - a >= MIN_WIDTH)).toBe(true);
      expect(p.y - CLEARANCE).toBeGreaterThanOrEqual(input.insets.top);
    }
  });

  it("keeps clear of the tab pill, the + button and the 96 pt corner band", () => {
    const band: Rect = { x: 402 - 96, y: 874 - 96 - 34, w: 96, h: 96 + 34 };
    const withChrome = { ...input, keepouts: [...input.keepouts, band] };
    for (const p of buildPlatforms(withChrome).filter((q) => q.kind !== "home")) {
      for (let x = p.x1; x <= p.x2; x += 4) expect(coversKeepout(x, p.y, [band, ...measured.chrome])).toBe(false);
    }
  });

  it("finds the home perch, the calories band beside its label and the Meals row on the measured build", () => {
    const platforms = buildPlatforms(input);
    expect(platforms.find((p) => p.kind === "home")).toBeTruthy();
    // Calories card top band (the free strip right of the "Calories" label): feet 360 to 390 in web px, x about 250 to 310.
    expect(platforms.some((p) => p.kind === "card" && p.y > 350 && p.y < 395 && p.x1 <= 270 && p.x2 >= 290)).toBe(true);
    // Meals row: the empty middle between "Meals" and "974 kcal", resting on the Breakfast card (web y about 575).
    expect(platforms.some((p) => p.kind === "card" && Math.abs(p.y - 575) < 6 && p.x1 <= 120 && p.x2 >= 200)).toBe(true);
  });

  it("inflates every keep-out by the margin", () => {
    const k: Rect = { x: 100, y: 100, w: 50, h: 20 };
    // A body whose edge is 4 pt from the keep-out still collides (margin is 6).
    expect(coversKeepout(100 - 18 - (MARGIN - 2), 130, [k])).toBe(true);
    expect(coversKeepout(100 - 18 - MARGIN - 2, 130, [k])).toBe(false);
  });

  it("is deterministic: the same rects give the same platforms", () => {
    expect(buildPlatforms(input)).toEqual(buildPlatforms(input));
  });
});
