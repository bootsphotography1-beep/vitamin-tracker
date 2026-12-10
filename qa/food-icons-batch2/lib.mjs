// Shared drawing helpers for the Mike food icons (batch 2 uses these; batch 1 has its own copy).
//
// One 32 x 32 grid, flat fills, 2 to 7 shapes, one 1.5 unit detail stroke with
// round caps, no gradients, filters, text or ids. Every icon carries at least
// one tone that reaches 3:1 against both tiles (#F0F0F0 light, #1A1A1A dark),
// and a pale body gets an edge stroke in a mid tone.
//
// Usage: node qa/food-icons-batch1/draw-batch1.mjs
// The SVGs it writes are the source of truth. Edit them directly or here.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fitSvg } from "./svg-bounds.mjs";
import { snapSvg, PALETTE } from "./palette.mjs";
export { PALETTE };

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const OUT = join(ROOT, "src/assets/v7/foods");
mkdirSync(OUT, { recursive: true });


export const W = 1.5; // the one detail stroke weight

// Palette. Each hue: base, one light tone, one dark or mid detail tone.
// "mid" tones sit between luminance 0.13 and 0.26, so they reach 3:1 on both tiles.
export const C = {
  coral: "#FF8A6B", coralL: "#FFD9CC", coralMid: "#B8402E",
  tan: "#D9A15B", tanL: "#F0D9A0", tanD: "#C98A4B", brownMid: "#96602F",
  gold: "#FFB020", cream: "#FFF3DC", paper: "#F4F1EC", greyMid: "#7A7A7A", stoneMid: "#8C7A62",
  leaf: "#4C9A2A", leafL: "#CFE88A", leafMid: "#3F8F2E", lime: "#8CC63F",
  blue: "#4C63D6", blueL: "#5A73E8", blueD: "#3F55C4",
  red: "#C94A3F", redL: "#FFD9CC", pork: "#E4B4A2", tomato: "#D8402F", pink: "#F2B0A8", silver: "#AEB6BE", beanRed: "#8E2F2A", beanPale: "#F2C7BE", potato: "#A08B72", potatoMid: "#6E5A44",
  maroon: "#8A3A44", maroonL: "#C5707C", ham: "#F29CA3", hamD: "#C25560",
  choc: "#7A4A2E", chocL: "#C08A5E", orange: "#FF9F2E", slate: "#5E6F7A",
};

export const f = (n) => Number(n.toFixed(2));
export const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}="${v}"`).join(" ");

export const el = (tag, a) => `<${tag} ${attrs(a)}/>`;
export const path = (d, fill, extra = {}) => el("path", { d, fill, ...extra });
export const circle = (cx, cy, r, fill, extra = {}) => el("circle", { cx: f(cx), cy: f(cy), r: f(r), fill, ...extra });
export const ellipse = (cx, cy, rx, ry, fill, extra = {}) => el("ellipse", { cx: f(cx), cy: f(cy), rx: f(rx), ry: f(ry), fill, ...extra });
export const rect = (x, y, w, h, r, fill, extra = {}) => el("rect", { x: f(x), y: f(y), width: f(w), height: f(h), rx: f(r), fill, ...extra });
/** A detail stroke: no fill, round caps and joins. */
export const line = (d, stroke, extra = {}) => el("path", { d, stroke, "stroke-width": W, "stroke-linecap": "round", "stroke-linejoin": "round", ...extra });
/** A closed shape that also carries the detail stroke as its edge. */
export const edged = (d, fill, stroke) => path(d, fill, { stroke, "stroke-width": W, "stroke-linejoin": "round" });
export const group = (transform, ...kids) => `<g transform="${transform}">${kids.join("")}</g>`;
export const rot = (deg, cx = 16, cy = 16) => `rotate(${deg} ${cx} ${cy})`;

/** An ellipse with a hole, as one even-odd path (a cereal ring). */
export const donut = (cx, cy, rx, ry, irx, iry, fill) => {
  const o = (x, y, a, b) => `M${f(x - a)} ${f(y)} A${a} ${b} 0 1 0 ${f(x + a)} ${f(y)} A${a} ${b} 0 1 0 ${f(x - a)} ${f(y)} Z`;
  return path(`${o(cx, cy, rx, ry)} ${o(cx, cy, irx, iry)}`, fill, { "fill-rule": "evenodd" });
};
/** Several circles as one compound path (they merge into one lumpy shape). */
export const blob = (circles, fill) => path(circles.map(([cx, cy, r]) => `M${f(cx - r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx + r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx - r)} ${f(cy)} Z`).join(" "), fill);

export const bean = (cx, cy, deg, s, fill) =>
  path("M-6.5 -1C-6.5 -4.8 -2.5 -5.2 0.5 -4.3C4 -3.3 7 -3.4 7 0C7 3.6 3.5 5 0 4.8C-2.5 4.6 -1.8 2.2 -3.5 1.6C-5.2 1.2 -6.5 1.6 -6.5 -1Z", fill, { transform: `translate(${cx} ${cy}) rotate(${deg}) scale(${s})` });

/** A kidney bean with its pale hilum line, drawn at the origin and placed by a transform. */
export const beanG = (cx, cy, deg, sc) =>
  group(`translate(${cx} ${cy}) rotate(${deg}) scale(${sc})`,
    path("M-6.5 -1C-6.5 -4.8 -2.5 -5.2 0.5 -4.3C4 -3.3 7 -3.4 7 0C7 3.6 3.5 5 0 4.8C-2.5 4.6 -1.8 2.2 -3.5 1.6C-5.2 1.2 -6.5 1.6 -6.5 -1Z", C.beanRed),
    line("M-3.4 0.2C-2.2 -0.7 -0.6 -1 0.8 -0.5", C.beanPale));

export const svg = (...shapes) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none">\n${shapes.join("\n")}\n</svg>\n`;


/** Write icons: { "food-<category>-<icon id>": svgString }. Prints what it wrote. */
export function writeIcons(icons) {
  for (const [name, body] of Object.entries(icons)) writeFileSync(join(OUT, `${name}.svg`), fitSvg(snapSvg(body)));
  console.log(`wrote ${Object.keys(icons).length} icons to ${OUT}`);
}
