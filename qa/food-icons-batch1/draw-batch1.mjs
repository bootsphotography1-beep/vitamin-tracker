// Draws the 29 new batch 1 food icons into src/assets/v7/foods/.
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

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "src/assets/v7/foods");
mkdirSync(OUT, { recursive: true });

const W = 1.5; // the one detail stroke weight

// Palette. Each hue: base, one light tone, one dark or mid detail tone.
// "mid" tones sit between luminance 0.13 and 0.26, so they reach 3:1 on both tiles.
const C = {
  coral: "#FF8A6B", coralL: "#FFD9CC", coralMid: "#B8402E",
  tan: "#D9A15B", tanL: "#F0D9A0", tanD: "#C98A4B", brownMid: "#96602F",
  gold: "#FFB020", cream: "#FFF3DC", paper: "#F4F1EC", greyMid: "#7A7A7A", stoneMid: "#8C7A62",
  leaf: "#4C9A2A", leafL: "#CFE88A", leafMid: "#3F8F2E", lime: "#8CC63F",
  blue: "#4C63D6", blueL: "#5A73E8", blueD: "#3F55C4",
  red: "#C94A3F", redL: "#FFD9CC", tomato: "#D8402F",
  maroon: "#8A3A44", maroonL: "#C5707C", ham: "#F29CA3", hamD: "#C25560",
  choc: "#7A4A2E", chocL: "#C08A5E", orange: "#FF9F2E", slate: "#5E6F7A",
};

const f = (n) => Number(n.toFixed(2));
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}="${v}"`).join(" ");

const el = (tag, a) => `<${tag} ${attrs(a)}/>`;
const path = (d, fill, extra = {}) => el("path", { d, fill, ...extra });
const circle = (cx, cy, r, fill, extra = {}) => el("circle", { cx: f(cx), cy: f(cy), r: f(r), fill, ...extra });
const ellipse = (cx, cy, rx, ry, fill, extra = {}) => el("ellipse", { cx: f(cx), cy: f(cy), rx: f(rx), ry: f(ry), fill, ...extra });
const rect = (x, y, w, h, r, fill, extra = {}) => el("rect", { x: f(x), y: f(y), width: f(w), height: f(h), rx: f(r), fill, ...extra });
/** A detail stroke: no fill, round caps and joins. */
const line = (d, stroke, extra = {}) => el("path", { d, stroke, "stroke-width": W, "stroke-linecap": "round", "stroke-linejoin": "round", ...extra });
/** A closed shape that also carries the detail stroke as its edge. */
const edged = (d, fill, stroke) => path(d, fill, { stroke, "stroke-width": W, "stroke-linejoin": "round" });
const group = (transform, ...kids) => `<g transform="${transform}">${kids.join("")}</g>`;
const rot = (deg, cx = 16, cy = 16) => `rotate(${deg} ${cx} ${cy})`;

/** An ellipse with a hole, as one even-odd path (a cereal ring). */
const donut = (cx, cy, rx, ry, irx, iry, fill) => {
  const o = (x, y, a, b) => `M${f(x - a)} ${f(y)} A${a} ${b} 0 1 0 ${f(x + a)} ${f(y)} A${a} ${b} 0 1 0 ${f(x - a)} ${f(y)} Z`;
  return path(`${o(cx, cy, rx, ry)} ${o(cx, cy, irx, iry)}`, fill, { "fill-rule": "evenodd" });
};
/** Several circles as one compound path (they merge into one lumpy shape). */
const blob = (circles, fill) => path(circles.map(([cx, cy, r]) => `M${f(cx - r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx + r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx - r)} ${f(cy)} Z`).join(" "), fill);

const bean = (cx, cy, deg, s, fill) =>
  path("M-6.5 -1C-6.5 -4.8 -2.5 -5.2 0.5 -4.3C4 -3.3 7 -3.4 7 0C7 3.6 3.5 5 0 4.8C-2.5 4.6 -1.8 2.2 -3.5 1.6C-5.2 1.2 -6.5 1.6 -6.5 -1Z", fill, { transform: `translate(${cx} ${cy}) rotate(${deg}) scale(${s})` });

const svg = (...shapes) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none">\n${shapes.join("\n")}\n</svg>\n`;

/** [file name, shapes]. Names follow food-<category>-<icon id>.svg. */
const ICONS = {
  // Grains and breads
  "food-grains-cereal": svg(
    path("M5 13C5 21 10 27 16 27C22 27 27 21 27 13Z", C.blue),
    ellipse(16, 13, 11, 4.2, C.blueL),
    ellipse(16, 13.1, 9.4, 3.2, C.cream),
    donut(12.2, 12.6, 2.3, 1.45, 1, 0.62, C.gold),
    donut(17.8, 14, 2.3, 1.45, 1, 0.62, C.gold),
    donut(21.2, 11.9, 2.1, 1.3, 0.9, 0.55, C.gold),
  ),
  "food-grains-grain-bowl": svg(
    path("M6.5 16C6.5 9 10.5 5.5 16 5.5C21.5 5.5 25.5 9 25.5 16Z", "#E3B65A"),
    path("M4 15H28C28 22.5 23 27.5 16 27.5C9 27.5 4 22.5 4 15Z", C.leafMid),
    line("M12 10.5L13.2 11.4M17 8.8L18 9.9M20.5 12.2L21.7 12.8M14.5 13.2L15.6 13.9", C.brownMid),
    line("M4 15H28", C.leaf),
  ),
  "food-grains-bread-loaf": svg(
    path("M9 27C7.3 27 6.5 26 6.5 24.5V16C4 15.2 3.5 11 5.5 8.8C7 7.2 9.5 6.5 12 6.5H20C22.5 6.5 25 7.2 26.5 8.8C28.5 11 28 15.2 25.5 16V24.5C25.5 26 24.7 27 23 27Z", "#A9692F"),
    path("M10.3 24.8C9.4 24.8 8.9 24.3 8.9 23.4V14.4C7 13.5 7 10.8 8.2 9.8C9.2 9 10.6 8.7 12.4 8.7H19.6C21.4 8.7 22.8 9 23.8 9.8C25 10.8 25 13.5 23.1 14.4V23.4C23.1 24.3 22.6 24.8 21.7 24.8Z", "#F7E5B8"),
    line("M13 14.2L14.2 14.8M18.4 16.8L19.6 16.3M14.6 20.4L15.8 20.9", "#C98A4B"),
  ),
  "food-grains-bread-roll": svg(
    path("M4.5 20C4.5 12 9.5 7.5 16 7.5C22.5 7.5 27.5 12 27.5 20C27.5 24 24 25.5 16 25.5C8 25.5 4.5 24 4.5 20Z", "#E0A055"),
    path("M5 20.2C6 24 9 25.2 16 25.2C23 25.2 26 24 27 20.2C24 22 20 22.6 16 22.6C12 22.6 8 22 5 20.2Z", "#A9692F"),
    line("M11 11.5C11.8 13 12 14.6 11.8 16.2M16 10.3C16.8 12 17 14 16.8 16M21 11.5C21.8 13 22 14.6 21.8 16.2", C.tanL),
  ),
  "food-grains-cracker": svg(
    rect(5.5, 7, 17.5, 17.5, 3, "#C98A4B", { transform: rot(-14, 14, 15.5) }),
    rect(9.5, 9.5, 17.5, 17.5, 3, "#E6B964", { transform: rot(8, 18, 18) }),
    blob([[14, 14.5, 1.05], [19, 13.5, 1.05], [24, 14.8, 1.05], [15, 19.8, 1.05], [20.4, 19.3, 1.05], [16.2, 24.2, 1.05], [22, 24.5, 1.05]], C.brownMid),
  ),

  // Seafood
  "food-seafood-fish-fillet": svg(
    edged("M3.5 17C5 11 12 8 19 9.5C24 10.5 28.5 13 28.8 15.2C28.5 17.5 24 21 18 22.5C11 24.2 4 22.5 3.5 17Z", "#F6EEDC", C.stoneMid),
    line("M10 13.5C11.5 15 11.5 17.5 10 19.2M15.5 12.2C17 14.4 17 17.8 15.5 20.4M21 12.8C22.4 14.4 22.4 17 21 18.8", "#C4AE86"),
  ),

  // Poultry
  "food-poultry-chicken-drumstick": svg(group(rot(40),
    path("M16 3C22.5 3 25 8 24 12.5C23.2 16.2 20 18.5 18.2 19.5H13.8C12 18.5 8.8 16.2 8 12.5C7 8 9.5 3 16 3Z", "#D2813A"),
    line("M11.8 9C12.6 7.4 14 6.6 15.8 6.4", "#F2B766"),
    circle(14, 26.4, 2.3, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    circle(18, 26.4, 2.3, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    rect(14.2, 19, 3.6, 7, 0.4, C.cream),
    line("M14.2 19.4V25.2M17.8 19.4V25.2", C.stoneMid),
  )),

  // Red meat
  "food-red-meat-beef-steak": svg(
    path("M5 16C4 9.5 10 5.5 16.5 6C22 6.3 28 8.5 28 15C28 22 22 26.5 15 26C9 25.6 5.7 22 5 16Z", C.red),
    path("M17 8.2C21.5 8.6 25 10.5 25.4 14.5C23.5 12.3 20.5 11 16.4 10.8Z", C.redL),
    line("M9.5 14.5C11.5 13.4 13.6 13.8 15 15.2M13 20.5C15.6 21.8 18.8 21.4 21.2 19.6M17.6 15.8C19.4 15.4 21 16 22 17.2", C.redL),
  ),
  "food-red-meat-beef-ground": svg(
    blob([[9.5, 20, 5.5], [16, 21, 6], [22.5, 20, 5.5], [12.5, 14.5, 5], [19.5, 14.5, 5], [16, 10.5, 4.2]], "#B8503F"),
    line("M10 19C11.5 17.8 13 18 14 19.2M17.5 22C19 21 20.5 21.2 21.5 22.4M14.5 12.5C15.7 11.6 17 11.8 17.8 12.8M21 16.5C22 16 23 16.4 23.5 17.2", "#EFA08A"),
    line("M8.2 21.8l1 .5M18 17.6l1 .6M12.4 15.9l.9.7", C.cream),
  ),
  "food-red-meat-pork-chop": svg(
    path("M4.5 18C4 11 10 6.5 17 6.8C24 7 28.5 11.5 28 17.5C27.5 23.5 21.5 26.5 15 26C9.5 25.5 5 23.5 4.5 18Z", "#EBA19B"),
    path("M17.4 8.6C23 9 26.2 12.4 26.2 16.6C25 13.8 22 11.4 17 10.6Z", C.cream),
    rect(7.4, 10.6, 3.4, 12, 1.7, C.cream, { transform: rot(-10, 9.1, 16.6) }),
    line("M15 12.8C18.6 12.4 22.4 14.2 23.6 17.6", C.coralMid),
    line("M14 20.4C17 21.4 20.6 21 22.6 19.4", C.coralMid),
  ),
  "food-red-meat-lamb-chop": svg(group(rot(24, 16, 20),
    path("M5 23C4 16.5 9.5 11.5 16 11.5C22 11.5 27.5 16 27 22C26.5 26.5 21.5 28 16 28C10 28 5.5 26.5 5 23Z", "#A63D40"),
    path("M5.8 19C7 14.5 11 12.3 16 12.3C21 12.3 25.5 14.8 26.7 19C24 16.2 20 15.2 16 15.2C12 15.2 8.5 16.2 5.8 19Z", C.cream),
    rect(14.6, 5.5, 2.8, 7.5, 0.4, C.cream),
    circle(16, 4.8, 2.5, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    line("M14.6 6.5V12.6M17.4 6.5V12.6", C.stoneMid),
    line("M11 22.4C13.5 23.6 18.5 23.6 21 22.4", C.maroonL),
  )),
  "food-red-meat-deli-meat": svg(
    ellipse(19, 14, 10, 9, C.hamD, { transform: rot(-12, 19, 14) }),
    path("M5 17C4 11 9 8 14 9C18 6.5 25 8.5 25.5 14.5C28.5 18 25.5 25 19 25C15 27.5 8 26.5 6.5 22C4.5 21 4.5 19 5 17Z", C.ham),
    line("M9.5 15.2C11.5 13.6 14.5 13.6 16.6 15.4M12 20C14.2 21 17 21 19.5 19.6", C.hamD),
    line("M8.5 11.2C10 10.3 11.6 10.2 13 10.6", C.cream),
  ),
  "food-red-meat-sausage": svg(
    rect(4, 7.5, 23, 8.5, 4.2, "#C9604A", { transform: rot(-26, 16, 16) }),
    rect(5, 16.5, 23, 8.5, 4.2, "#B8503A", { transform: rot(-26, 16, 16) }),
    line("M9 12.4L22 5.8", "#F0A58C"),
    line("M12 19.3l3 -1.4M17 17l3 -1.4M22 14.8l2.6 -1.2", "#7A2E22"),
  ),
  "food-red-meat-organ-meat": svg(
    path("M3.5 17C3 11 8.5 7 15 7.5C19 7.8 20.5 10 24 10.5C27.5 11 29 13.5 28.5 17C28 22.5 22 26.5 15 26C8.5 25.5 4 22.5 3.5 17Z", C.maroon),
    line("M13.5 9.5C14.5 13 14.2 17.5 12.6 24", C.maroonL),
    line("M14 15C17 14.4 21 15.6 24.5 14M13.6 19.6C17 19 20 20.2 23 19", C.maroonL),
  ),

  // Legumes
  "food-legumes-beans": svg(
    bean(11, 12, -20, 1.05, "#A7382E"),
    bean(21.5, 14.5, 25, 1.05, "#B8402E"),
    bean(14, 22, 8, 1.05, "#A7382E"),
    line("M7.4 9.6C8.8 8.9 10.4 9 11.6 9.6M18.2 12.8C19.6 12.2 21.2 12.4 22.4 13.2M10.6 20C12 19.4 13.6 19.5 14.8 20.2", "#F2A99C"),
  ),

  // Vegetables
  "food-vegetables-leafy-green": svg(
    path("M16 4C23 8 25 16 22 22C20 26 17.5 28 16 28.5C14.5 28 12 26 10 22C7 16 9 8 16 4Z", C.leafMid, { transform: rot(-18, 16, 28) }),
    path("M16 4C23 8 25 16 22 22C20 26 17.5 28 16 28.5C14.5 28 12 26 10 22C7 16 9 8 16 4Z", C.lime, { transform: rot(14, 16, 28) }),
    line("M16 9V27M16 15L12.6 12.4M16 15L19.4 12.4M16 20.4L12.6 18M16 20.4L19.4 18", "#E4F2B8", { transform: rot(14, 16, 28) }),
  ),
  "food-vegetables-potato": svg(
    path("M4.5 17C4 11 9 7 16 7.5C22.5 8 28 11 28 17C28 23 22 26.5 15.5 26C9 25.5 5 22.5 4.5 17Z", "#C8955A", { transform: rot(-14) }),
    ellipse(20.5, 12.5, 3.6, 2.1, "#DDB074", { transform: rot(-14, 20.5, 12.5) }),
    line("M9.5 15.5l1.6 .8M14 21l1.6 .6M20.5 19.5l1.4 -.8M12 11.5l1.2 .9", C.brownMid),
  ),
  "food-vegetables-green-pod": svg(
    path("M3.5 18.5C5.5 27.5 24 28.5 28.5 9.5C21 16 9.5 14.5 3.5 18.5Z", C.leafMid),
    path("M6.6 19C12 16.4 21.5 16.8 26 12.6C23 22 11.4 24.4 6.6 19Z", "#D6EC9A"),
    circle(10.8, 19.7, 2.5, C.lime),
    circle(16.3, 19.1, 2.5, C.lime),
    circle(21.7, 16.8, 2.5, C.lime),
    line("M3.8 18C2.6 15.8 3 13.4 4.8 11.8", C.leafMid),
  ),

  // Sweets
  "food-sweets-chocolate": svg(
    rect(6, 3.5, 20, 19, 3, C.choc),
    line("M16 4.5V21.5M7 9.8H25M7 16.1H25", C.chocL),
    path("M5 20.5H27V26C27 27 26.2 28 25 28H7C5.8 28 5 27 5 26Z", "#F2C94C"),
    line("M5 24.2H27", "#B9922A"),
  ),
  "food-sweets-cookie": svg(
    path("M27.3 14A11.5 11.5 0 1 1 23.4 7.2A4.3 4.3 0 0 0 27.3 14Z", C.tan),
    path("M11 12.4l2.4 -.8l.8 2.4l-2.4 .8ZM18.2 17.6l2.6 .2l-.2 2.6l-2.6 -.2ZM10.2 20.2l2.4 .6l-.6 2.4l-2.4 -.6ZM15.4 9l2 .8l-.8 2l-2 -.8ZM21 22l2.2 .4l-.4 2.2l-2.2 -.4Z", "#6B3F26"),
    line("M7.4 15.4C7.6 13.6 8.4 12 9.6 10.8", "#F0D9A0"),
  ),
  "food-sweets-candy": svg(group(rot(-28),
    path("M8.5 16C5.8 14.8 4.2 12.4 3 10C2.6 13.8 2.6 18.2 3 22C4.2 19.6 5.8 17.2 8.5 16Z", "#FF8FB0"),
    path("M23.5 16C26.2 14.8 27.8 12.4 29 10C29.4 13.8 29.4 18.2 29 22C27.8 19.6 26.2 17.2 23.5 16Z", "#FF8FB0"),
    ellipse(16, 16, 9, 7.2, "#E8487A"),
    line("M11.5 10.6C13.4 13.4 13.4 18.6 11.5 21.4M17 9.2C19 12.8 19 19.2 17 22.8", C.cream),
  )),
  "food-sweets-pudding": svg(
    path("M8.8 12L5 25C5 26.5 10 28 16 28C22 28 27 26.5 27 25L23.2 12Z", "#E8A93A"),
    ellipse(16, 11.6, 7.6, 3, "#A9561E"),
    path("M9 12.4V16.2C9 17.4 11 17.4 11 16.2V13.4M14.5 13.8V18.4C14.5 19.6 16.5 19.6 16.5 18.4V14M20.4 13.6V15.8C20.4 17 22.4 17 22.4 15.8V12.8", "#A9561E"),
    circle(16, 7.4, 2.6, "#D83A4A"),
    line("M16.2 4.9C16.6 3.6 17.6 3 18.8 3", C.leafMid),
  ),

  // Drinks
  "food-drinks-juice": svg(
    path("M7.5 8H24.5L22.6 27C22.5 27.6 22 28 21.4 28H10.6C10 28 9.5 27.6 9.4 27Z", "#E8F0F4", { stroke: C.slate, "stroke-width": W, "stroke-linejoin": "round" }),
    path("M8.2 13.5H23.8L22.5 26.6C22.4 27.2 22 27.5 21.4 27.5H10.6C10 27.5 9.6 27.2 9.5 26.6Z", C.orange),
    line("M18 11.8L21.4 3.6", "#E5483B"),
    path("M20 3.6C22.4 2.6 26 3.4 27 6C24.4 6.8 21.6 6.2 20 3.6Z", "#FFC36B"),
    line("M12 19.5C12.2 21.5 12.6 23 13.2 24.2", "#FFC36B"),
  ),

  // Prepared meals
  "food-meals-soup": svg(
    path("M5 14C5 21.5 10 27 16 27C22 27 27 21.5 27 14Z", C.paper, { stroke: C.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    ellipse(16, 14, 11, 4.2, C.paper, { stroke: C.stoneMid, "stroke-width": W }),
    ellipse(16, 14.2, 9, 3, "#E8693A"),
    circle(13.2, 14.2, 0.9, C.leafMid),
    circle(18.6, 14.8, 0.9, C.leafMid),
    line("M11.5 9.2C10.2 7.8 12.8 6.6 11.6 4.8M16.5 9.2C15.2 7.8 17.8 6.6 16.6 4.8M21.5 9.2C20.2 7.8 22.8 6.6 21.6 4.8", C.greyMid),
  ),
  "food-meals-meal-plate": svg(
    circle(16, 16, 12.5, C.paper, { stroke: C.stoneMid, "stroke-width": W }),
    ellipse(12.4, 16.6, 3.6, 5, C.coral, { transform: rot(-12, 12.4, 16.6) }),
    path("M18 11.2C20.8 10.6 23.4 12 23 14.4C22.8 15.8 21.4 16.4 20.4 15.6C19.4 16.8 17.2 16.2 16.8 14.6C16.4 13.2 16.8 11.6 18 11.2Z", C.leaf),
    ellipse(19.2, 20.2, 3.6, 2.6, C.tanL, { stroke: C.tanD, "stroke-width": W }),
  ),
  "food-meals-pizza": svg(
    path("M3.5 8.5C10 5 22 5 28.5 8.5C29 10.5 27.5 11.5 26.5 10.8C21 8.5 11 8.5 5.5 10.8C4.5 11.5 3 10.5 3.5 8.5Z", "#B97A3A"),
    path("M5.5 10.8C11 8.5 21 8.5 26.5 10.8L16 27.5Z", "#F5B02E"),
    path("M10.2 13.5A2.1 2.1 0 1 0 14.4 13.5A2.1 2.1 0 1 0 10.2 13.5ZM17.8 14.6A2.1 2.1 0 1 0 22 14.6A2.1 2.1 0 1 0 17.8 14.6ZM13.9 20.2A2.1 2.1 0 1 0 18.1 20.2A2.1 2.1 0 1 0 13.9 20.2Z", "#C93A32"),
    line("M16 8.4V9.2", "#B97A3A"),
  ),

  // Condiments and fats
  "food-condiments-sauce": svg(
    path("M11 12C11 10 12.6 9 14 8.4V7H18V8.4C19.4 9 21 10 21 12V26C21 27.2 20 28.5 18.6 28.5H13.4C12 28.5 11 27.2 11 26Z", C.tomato),
    rect(13.4, 3, 5.2, 4.8, 1.2, "#F2B84B"),
    rect(12.8, 14.5, 6.4, 7.6, 1.6, C.cream),
    circle(16, 18.3, 1.7, C.tomato),
    line("M12.6 11.6V13.2", C.cream),
  ),
  "food-condiments-oil": svg(
    path("M13.2 6V12C13.2 13.6 8.8 14.6 8.8 19.8V26C8.8 27.4 9.8 28.5 11.2 28.5H20.8C22.2 28.5 23.2 27.4 23.2 26V19.8C23.2 14.6 18.8 13.6 18.8 12V6Z", "#E5A528"),
    rect(12.4, 2.5, 7.2, 4.4, 1.2, C.brownMid),
    rect(11.4, 17.4, 9.2, 7, 1.6, C.cream),
    path("M16 18.6C17.2 19.9 17.8 20.7 17.8 21.4C17.8 22.4 17 23 16 23C15 23 14.2 22.4 14.2 21.4C14.2 20.7 14.8 19.9 16 18.6Z", C.brownMid),
    line("M11.4 12.6C10.6 14 10.2 15.4 10.2 16.8", "#FFD27A"),
  ),

  // Nuts and seeds
  "food-nuts-mixed-nuts": svg(
    path("M4 18.5C3.4 12.5 8 8.2 13.4 8.8C18.4 9.4 21.2 13.4 20.4 18.4C19.6 23.4 14.6 26.4 9.8 25.2C6.4 24.4 4.3 21.6 4 18.5Z", "#B5834F"),
    line("M12.4 9.4C10.8 12.4 12.6 14.6 11 17.4C9.6 19.8 11.2 22 10.4 25", C.brownMid),
    line("M7.6 13.4C8.6 14.4 9.8 14.8 10.8 14.6M14.6 20.2C15.8 20.6 17 20.4 18 19.6", C.brownMid),
    path("M25.4 6C28.4 9.2 29 14 26.6 18.2C24.8 21.2 21.8 22.4 20.4 21.2C19.2 20 19.6 16.6 21 13.2C22.2 9.8 23.4 7 25.4 6Z", "#C98A4B"),
    line("M25 9.4C24.2 12.4 23.2 15.6 22.4 18.4", "#F0D9A0"),
    path("M17.4 26.6C16.4 24 18.6 21.6 21.8 22.6C25.2 23.6 27.6 24.6 28.4 27C28.8 28.6 27 29.4 25.2 29C22 28.4 18.4 28.6 17.4 26.6Z", "#E0B070"),
  ),
};

for (const [name, body] of Object.entries(ICONS)) writeFileSync(join(OUT, `${name}.svg`), body);
console.log(`wrote ${Object.keys(ICONS).length} icons to ${OUT}`);
