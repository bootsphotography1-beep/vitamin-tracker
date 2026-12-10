import type { MascotWorld } from "../src/components/mascot/mascotWorld";
import { clearPath, routeAcrossPerches } from "../src/components/mascot/mascotPaths";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildPlatforms, coversKeepout, freeIntervals, CLEARANCE, MIN_WIDTH, MARGIN, type Platform, type Rect } from "../src/components/mascot/platforms";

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

describe("routes along live card edges", () => {
  const world = (platforms: Platform[], keepouts: Rect[] = []): MascotWorld => ({
    platforms, keepouts, cards: [], stamp: 1, scrollLimit: 0, home: null, ring: null, calories: null, meals: {},
    viewport: { w: 393, h: 852 }, insets: { top: 44, bottom: 34 }, edgePeek: { x: 393, y: 527 },
  });
  const perch = (id: string, y: number, x1: number, x2: number, kind: Platform["kind"] = "card"): Platform =>
    ({ id, y, x1, x2, kind });

  it("walks the top of a card and uses intervening ledges to step down to the floor", () => {
    const tested = world([
      perch("micros", 180, 40, 130),
      perch("calories", 250, 110, 230),
      perch("meal", 320, 180, 290),
      perch("floor", 390, 150, 340, "floor"),
    ]);
    expect(routeAcrossPerches({ x: 50, y: 180 }, { x: 120, y: 180 }, tested))
      .toEqual([{ to: { x: 120, y: 180 }, kind: "walk" }]);
    const down = routeAcrossPerches({ x: 100, y: 180 }, { x: 280, y: 390 }, tested);
    expect(down?.map((leg) => [leg.kind, leg.to.y])).toEqual([
      ["hop", 250], ["hop", 320], ["hop", 390],
    ]);
  });

  it("rejects a route whose arc or walk would cross a keep-out between safe landings", () => {
    const tested = world([
      perch("card-left", 200, 45, 90), perch("card-right", 200, 140, 170),
    ], [{ x: 109, y: 80, w: 12, h: 132 }]);
    expect(clearPath({ x: 72, y: 200 }, { x: 152, y: 200 }, tested)).toBe(false);
    expect(routeAcrossPerches({ x: 72, y: 200 }, { x: 152, y: 200 }, tested)).toBeNull();
  });

  it("moves the feet line with measured geometry and rejects a crowded card on resize", () => {
    const layout = {
      viewport: { w: 393, h: 852 }, insets: { top: 44, bottom: 34 },
      home: null, cards: [{ x: 18, y: 350, w: 357, h: 120 }], keepouts: [], chromeTop: 754,
    };
    expect(buildPlatforms(layout).some((p) => p.kind === "card" && p.y === 350)).toBe(true);
    expect(buildPlatforms({ ...layout, cards: [{ ...layout.cards[0], y: 272 }] })
      .some((p) => p.kind === "card" && p.y === 272)).toBe(true);
    expect(buildPlatforms({ ...layout, viewport: { w: 375, h: 852 },
      keepouts: [{ x: 0, y: 300, w: 375, h: 74 }] })
      .some((p) => p.kind === "card")).toBe(false);
  });
});
