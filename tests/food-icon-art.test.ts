import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { FoodTile } from "../src/components/v7/FoodTile";
import { ART_ALIAS, FALLBACK_ICON, FOOD_ART, foodIconArt } from "../src/lib/foodIconArt";
import { FOOD_ICONS } from "../src/lib/foodIconMap";
import { HEXES, HEX_SET } from "../qa/food-icons-batch2/palette.mjs";
import { iconBounds } from "./helpers/svgBounds";

const DIR = join(__dirname, "..", "src/assets/v7/foods");
const FILES = readdirSync(DIR).filter((n) => n.endsWith(".svg")).sort();
const CATEGORY = /^food-(?:grains|pasta|sushi|seafood|poultry|red-meat|eggs|dairy|cheese|fruit|vegetables|legumes|nuts|snacks|sweets|drinks|baby|meals|condiments)-/;
const idOf = (file: string) => file.replace(/\.svg$/, "").replace(CATEGORY, "");

/** Batch 1: the top 30 by catalogue coverage, minus baby-food, formula and game-meat (merged into beef-steak),
 *  backfilled with the next most used icons (green-pod, pizza, mixed-nuts). */
const BATCH1 = [
  "beef-steak", "chicken-drumstick", "lamb-chop", "beans", "pork-chop", "cereal", "grain-bowl", "soup", "sauce", "deli-meat",
  "leafy-green", "chocolate", "juice", "fish-fillet", "potato", "cookie", "oil", "bread-loaf", "meal-plate", "organ-meat",
  "candy", "beef-ground", "sausage", "fish-steak", "bread-roll", "pudding", "cracker", "green-pod", "pizza", "mixed-nuts",
];
/** The eight Figma-exported v7 files that set the style. Their art is kept, with only a darker detail tone added where one was missing. */
const ANCHORS = ["oats", "egg", "citrus-orange", "banana", "berries-blue", "yogurt-cup", "avocado", "fish-steak"];
/** Every drawn icon except the eight Figma anchors follows the 32-grid style rules (batch 1 and batch 2). */
const NEW_ICONS = FILES.map(idOf);

const LIGHT_TILE = "#F0F0F0";
const DARK_TILE = "#1A1A1A";

function channel(c: number) { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
/** WCAG 2.x contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const hexOf = (value: string | undefined) => {
  if (!value || value === "none") return null;
  if (value === "white") return "#FFFFFF";
  return /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : null;
};

interface Shape { tag: string; fill: string | null; stroke: string | null; bbox: [number, number, number, number]; area: number; raw: string }

const attr = (raw: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(raw)?.[1];

/** Bounding box of a path, over its end points and control points (absolute and relative commands). */
function pathBox(d: string): [number, number, number, number] {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let x = 0, y = 0, sx = 0, sy = 0, i = 0, cmd = "M";
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const mark = (px: number, py: number) => { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); };
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (up === "Z") { x = sx; y = sy; continue; }
    if (up === "M" || up === "L" || up === "T") { x = ox + num(); y = oy + num(); mark(x, y); if (up === "M") { sx = x; sy = y; cmd = rel ? "l" : "L"; } }
    else if (up === "H") { x = ox + num(); mark(x, y); }
    else if (up === "V") { y = oy + num(); mark(x, y); }
    else if (up === "C") { mark(ox + num(), oy + num()); mark(ox + num(), oy + num()); x = ox + num(); y = oy + num(); mark(x, y); }
    else if (up === "S" || up === "Q") { mark(ox + num(), oy + num()); x = ox + num(); y = oy + num(); mark(x, y); }
    else if (up === "A") { num(); num(); num(); num(); num(); x = ox + num(); y = oy + num(); mark(x, y); }
    else break;
  }
  return [minX, minY, maxX, maxY];
}

function shapesOf(svg: string): Shape[] {
  return [...svg.matchAll(/<(path|circle|ellipse|rect)\b[^>]*\/>/g)].map(([raw, tag]) => {
    let bbox: [number, number, number, number];
    if (tag === "circle") { const [cx, cy, r] = ["cx", "cy", "r"].map((n) => Number(attr(raw, n))); bbox = [cx - r, cy - r, cx + r, cy + r]; }
    else if (tag === "ellipse") { const [cx, cy, rx, ry] = ["cx", "cy", "rx", "ry"].map((n) => Number(attr(raw, n))); bbox = [cx - rx, cy - ry, cx + rx, cy + ry]; }
    else if (tag === "rect") { const [x, y, w, h] = ["x", "y", "width", "height"].map((n) => Number(attr(raw, n))); bbox = [x, y, x + w, y + h]; }
    else bbox = pathBox(attr(raw, "d") ?? "");
    return { tag, fill: hexOf(attr(raw, "fill")), stroke: hexOf(attr(raw, "stroke")), bbox, area: (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]), raw };
  });
}

const source = (id: string) => readFileSync(join(DIR, FILES.find((f) => idOf(f) === id)!), "utf8");

describe("v7 food art files", () => {
  it("names every file food-<category>-<icon id>.svg with an id the mapper knows", () => {
    const known = new Set(FOOD_ICONS.map((i) => i.id));
    for (const file of FILES) {
      expect(file, file).toMatch(CATEGORY);
      expect(file, file).toBe(file.toLowerCase());
      expect(known.has(idOf(file) as never), `${file} -> ${idOf(file)}`).toBe(true);
    }
  });

  it("ships the 30 batch 1 icons and the other seven style anchors", () => {
    const ids = new Set(FILES.map(idOf));
    for (const id of [...BATCH1, ...ANCHORS]) expect(ids.has(id), id).toBe(true);
    expect(BATCH1).toHaveLength(30);
    expect(new Set(BATCH1).size).toBe(30);
    expect(Object.keys(FOOD_ART).sort()).toEqual([...ids].sort());
  });

  it.each(NEW_ICONS)("%s follows the style rules", (id) => {
    const svg = source(id);
    expect(svg).toContain('viewBox="0 0 32 32"');
    expect(svg).not.toMatch(/<(?:linearGradient|radialGradient|filter|style|text|image|use|mask|clipPath)\b/);
    expect(svg).not.toMatch(/\b(?:id|style|class|preserveAspectRatio)=/);
    expect(svg).not.toMatch(/(?:opacity|filter)=/);
    const shapes = shapesOf(svg);
    expect(shapes.length).toBeGreaterThanOrEqual(2);
    expect(shapes.length).toBeLessThanOrEqual(7);
    // One detail stroke weight, round caps where a line is drawn.
    for (const weight of svg.matchAll(/stroke-width="([\d.]+)"/g)) expect(weight[1]).toBe("1.5");
    const colours = new Set(shapes.flatMap((s) => [s.fill, s.stroke]).filter(Boolean));
    expect(colours.size).toBeLessThanOrEqual(6);
    // Live area: the visual box (transforms and strokes included) sits inside the 3-unit padding, 3 to 29.
    const box = iconBounds(svg);
    expect(box.minX, `${id} left edge ${box.minX.toFixed(2)}`).toBeGreaterThanOrEqual(2.75);
    expect(box.minY, `${id} top edge ${box.minY.toFixed(2)}`).toBeGreaterThanOrEqual(2.75);
    expect(box.maxX, `${id} right edge ${box.maxX.toFixed(2)}`).toBeLessThanOrEqual(29.25);
    expect(box.maxY, `${id} bottom edge ${box.maxY.toFixed(2)}`).toBeLessThanOrEqual(29.25);
    // A body is outlined only when it is pale: a non-pale food takes a darker fill tone, not an edge.
    const body = shapes.filter((x) => x.fill).sort((p, q) => q.area - p.area)[0];
    if (body?.stroke && body.fill) expect(contrast(body.fill, LIGHT_TILE), `${id} outlines a non-pale body`).toBeLessThan(1.6);
  });

  it.each(FILES.map(idOf))("%s uses only palette colours", (id) => {
    const colours = new Set([...source(id).matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toUpperCase()));
    for (const c of colours) expect(HEX_SET.has(c), `${id}: ${c} is not in the shared palette`).toBe(true);
  });

  it("keeps the shared palette to one set per hue (about 47 colours)", () => {
    expect(HEXES.length).toBeLessThanOrEqual(52);
    expect(new Set(HEXES).size).toBe(HEXES.length);
  });
});

describe("icon contrast against the tile (light #F0F0F0, dark #1A1A1A)", () => {
  const all = FILES.map(idOf);
  for (const [mode, tile] of [["light", LIGHT_TILE], ["dark", DARK_TILE]] as const) {
    it.each(all)(`%s reaches 3:1 somewhere and separates from the ${mode} tile`, (id) => {
      const shapes = shapesOf(source(id));
      const tones = [...new Set(shapes.flatMap((s) => [s.fill, s.stroke]).filter((c): c is string => !!c))];
      const best = Math.max(...tones.map((t) => contrast(t, tile)));
      // 1. The icon carries a tone that reaches 3:1 against its tile.
      expect(best, `${id} on ${mode}: best tone ${best.toFixed(2)}`).toBeGreaterThanOrEqual(3);
      // 2. The body (largest shape) separates by 1.5:1, or its edge stroke reaches 3:1.
      const body = shapes.filter((s) => s.fill).sort((a, b) => b.area - a.area)[0];
      const bodyRatio = body.fill ? contrast(body.fill, tile) : 0;
      const edgeRatio = body.stroke ? contrast(body.stroke, tile) : 0;
      expect(Math.max(bodyRatio >= 1.5 ? bodyRatio : 0, edgeRatio >= 3 ? edgeRatio : 0), `${id} body on ${mode}: fill ${bodyRatio.toFixed(2)}, edge ${edgeRatio.toFixed(2)}`).toBeGreaterThan(0);
    });
  }

  it("reports the contrast table (light, dark) for the batch", () => {
    const rows = FILES.map(idOf).map((id) => {
      const tones = [...new Set(shapesOf(source(id)).flatMap((s) => [s.fill, s.stroke]).filter((c): c is string => !!c))];
      const top = (tile: string) => Math.max(...tones.map((t) => contrast(t, tile))).toFixed(2);
      return `${id}: ${top(LIGHT_TILE)} / ${top(DARK_TILE)}`;
    });
    console.info(`best tone contrast, light / dark\n${rows.join("\n")}`);
    expect(rows.length).toBe(FILES.length);
  });
});

describe("resolving a food to its art", () => {
  it("maps canonical foods to their batch 1 icon", () => {
    const cases: Array<[string, string]> = [
      ["Beef, ribeye steak, cooked", "beef-steak"],
      ["Chicken, drumstick, roasted", "chicken-drumstick"],
      ["Lamb, loin chop, grilled", "lamb-chop"],
      ["Black beans, canned", "beans"],
      ["Pork chop, broiled", "pork-chop"],
      ["Chocolate chip cookie", "cookie"],
      ["Salmon, Atlantic, cooked", "fish-steak"],
      ["Orange juice", "juice"],
      ["Cheese pizza", "pizza"],
      ["White bread", "bread-loaf"],
    ];
    for (const [name, icon] of cases) expect(foodIconArt(name).shown, name).toBe(icon);
  });

  it("falls back to the meal plate only for a food no rule matches", () => {
    const unmatched = foodIconArt("Zzqx brand mystery item");
    expect(unmatched.shown).toBe(FALLBACK_ICON);
    expect(unmatched.fallback).toBe(true);
    expect(unmatched.src).toBe(FOOD_ART["meal-plate"]);
  });

  it("has a drawing for every icon in the taxonomy (no stand-ins, no undrawn icons)", () => {
    for (const def of FOOD_ICONS) expect(FOOD_ART[def.id], def.id).toBeTruthy();
    expect(ART_ALIAS).toEqual({});
  });

  it("pins the two review cases: roasted chicken breast and cooked brown rice have their own icons, not stand-ins", () => {
    const chicken = foodIconArt("Chicken breast, roasted");
    expect(chicken.icon).toBe("chicken-breast");
    expect(chicken.shown).toBe("chicken-breast");
    expect(chicken.fallback).toBe(false);
    expect(chicken.src).toBe(FOOD_ART["chicken-breast"]);
    expect(chicken.src).not.toBe(FOOD_ART["chicken-drumstick"]);
    const rice = foodIconArt("Brown rice, cooked");
    expect(rice.icon).toBe("rice-bowl");
    expect(rice.shown).toBe("rice-bowl");
    expect(rice.fallback).toBe(false);
    expect(rice.src).toBe(FOOD_ART["rice-bowl"]);
    expect(rice.src).not.toBe(FOOD_ART["grain-bowl"]);
    // Neither shows the generic plate.
    expect(chicken.src).not.toBe(FOOD_ART["meal-plate"]);
    expect(rice.src).not.toBe(FOOD_ART["meal-plate"]);
  });

  it("keeps the old rules out of the picture: avocado oil is oil, not an avocado", () => {
    expect(foodIconArt("Oil, avocado").shown).toBe("oil");
  });

  it("renders a tile with the art and the v7 scope, never a photo or a line glyph", () => {
    const html = renderToStaticMarkup(createElement(FoodTile, { name: "Cheese pizza", id: "usda-1", size: 46, radius: 14 }));
    expect(html).toContain('class="v7 v7-tile"');
    expect(html).toContain('data-food-icon="pizza"');
    expect(html).toContain("<img");
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain("<svg");
  });
});
