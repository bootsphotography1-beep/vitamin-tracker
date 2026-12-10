// Batch 2, vegetables cluster: 13 flat v7 icons into src/assets/v7/foods/.
// Usage: node qa/food-icons-batch2/draw-vegetables.mjs
import { C, svg, path, circle, ellipse, rect, line, edged, group, rot, writeIcons, W, f } from "./lib.mjs";

// New hues (base, light, mid) for real food colours only.
const P = { base: "#6A3F9E", light: "#A68BD6" };               // eggplant purple
const B = { base: "#9B2F5E", light: "#E08AAE" };               // beet magenta
const K = { base: "#EDB32A", light: "#FFF0B0", mid: "#8A6A00" }; // sweet corn yellow
const SPOT = "#FFF3DC";

/** Circles as one compound path with the detail stroke as its edge (overlaps show as floret lines). */
const blobEdged = (cs, fill, stroke) =>
  path(cs.map(([cx, cy, r]) => `M${f(cx - r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx + r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx - r)} ${f(cy)} Z`).join(" "), fill, { stroke, "stroke-width": W, "stroke-linejoin": "round" });
const dots = (cs, fill) =>
  path(cs.map(([cx, cy, r]) => `M${f(cx - r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx + r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx - r)} ${f(cy)} Z`).join(" "), fill);

const HEAD = [[9.6, 13.4, 5.2], [16, 9.4, 6], [22.4, 13.4, 5.2], [11.6, 18.4, 5], [20.4, 18.4, 5]];

const ICONS = {
  "food-vegetables-broccoli": svg(
    path("M11.6 17H20.4C20 21 20.6 24.2 22 27.2C22.2 28 21.6 28.6 20.8 28.6H11.2C10.4 28.6 9.8 28 10 27.2C11.4 24.2 12 21 11.6 17Z", C.lime),
    dots([[8.5, 13.6, 5.2], [16, 9.6, 6], [23.5, 13.6, 5.2], [12, 18.2, 4.6], [20, 18.2, 4.6]], C.leafMid),
    dots([[8, 12.5, 1.1], [13, 7.8, 1.1], [18.4, 7.4, 1.1], [24, 12.4, 1.1], [16, 13.6, 1.1], [11.4, 17.6, 1.1], [21, 17.4, 1.1]], C.lime),
  ),
  "food-vegetables-tomato": svg(
    path("M16 7.6C20 6.4 27.6 8.4 28.4 15.6C29.2 22.8 23.6 27.6 16 27.6C8.4 27.6 2.8 22.8 3.6 15.6C4.4 8.4 12 6.4 16 7.6Z", C.tomato),
    line("M7.6 15C7.8 12.8 9.2 11.4 11.2 10.6", C.pink),
    edged("M16 11.4L19.2 8.2L18.6 11.6L24 10.8L20.2 13.8L22.4 16.8L17.6 14.6L16 17.8L14.4 14.6L9.6 16.8L11.8 13.8L8 10.8L13.4 11.6L12.8 8.2Z", C.leafMid, C.leafMid),
    line("M16 10.6V5.2", C.leafMid),
  ),
  // Cucumber with a cut slice.
  "food-vegetables-cucumber-celery": svg(
    group(rot(-32, 16, 16),
      rect(2.5, 7.6, 24, 10.4, 5.2, C.leafMid),
      line("M7 11.4H20M8 14.6H18", C.lime),
    ),
    circle(22, 21.6, 7, C.leafMid),
    circle(22, 21.6, 5.4, C.leafL),
    dots([[22, 18.6, 0.85], [19.2, 22.4, 0.85], [24.8, 22.4, 0.85], [22, 24.6, 0.85]], C.leaf),
  ),
  "food-vegetables-carrot": svg(group(rot(38, 16, 16),
    path("M16 11.5C12.6 9.4 10.6 5 11.8 1.6C14.2 2.8 16 6 16 11.5ZM16 11.5C19.4 9.4 21.4 5 20.2 1.6C17.8 2.8 16 6 16 11.5ZM16 11.5C14.4 8.2 14.6 4 16 0.8C17.4 4 17.6 8.2 16 11.5Z", C.leafMid),
    path("M10.4 12.6C10.4 10.4 12.6 9.6 16 9.6C19.4 9.6 21.6 10.4 21.6 12.6C21.6 19.4 19 25.4 16 31C13 25.4 10.4 19.4 10.4 12.6Z", C.orange),
    line("M11 15.4H14.6M17.4 19.6H20.4M12.6 23.4H15", "#C2531E"),
  )),
  // Bulb onion: papery skin, pointed top, root tuft.
  "food-vegetables-onion": svg(
    path("M16 3.2C17.2 6 18.6 7.6 20.6 9.4C24.6 12 27.4 15.6 26.8 20C26.2 24.8 21.8 27.4 16 27.4C10.2 27.4 5.8 24.8 5.2 20C4.6 15.6 7.4 12 11.4 9.4C13.4 7.6 14.8 6 16 3.2Z", C.tan),
    line("M16 7.6C11.6 12 11.2 22 16 26.6M16 7.6C20.4 12 20.8 22 16 26.6", C.brownMid),
    line("M9.6 12C8 15 8 19.4 9.4 22.2", C.tanL),
    line("M13.4 28.4L12.4 30M16 28.6V30M18.6 28.4L19.6 30", C.brownMid),
  ),
  "food-vegetables-pepper": svg(
    path("M16 9.4C13 7.4 7.8 7.8 6.8 12.6C5.8 17.4 7 22 10 25.6C11.6 27.6 14 27 16 26C18 27 20.4 27.6 22 25.6C25 22 26.2 17.4 25.2 12.6C24.2 7.8 19 7.4 16 9.4Z", C.red),
    line("M11.8 11.4C10.4 15.4 10.6 20.6 12.6 25M20.2 11.4C21.6 15.4 21.4 20.6 19.4 25", C.coralMid),
    line("M8.8 13C9 11.6 9.8 10.6 11 10", C.pink),
    path("M13.2 9.6C13.4 7.4 14.8 5.8 18 5C18.8 4.8 19.6 5.8 19 6.6C17.8 7.4 17.4 8.4 17.6 9.8C16.4 10.4 14.4 10.6 13.2 9.6Z", C.leafMid),
  ),
  "food-vegetables-eggplant": svg(group(`translate(-1.92 -1.92) scale(1.12) ${rot(32, 16, 16)}`,
    path("M16 7C19 7 19.6 10 20 13C20.4 17 23.8 18.4 23.6 23C23.4 27 20 29.6 16 29.6C12 29.6 8.6 27 8.4 23C8.2 18.4 11.6 17 12 13C12.4 10 13 7 16 7Z", P.base),
    line("M12.6 21C12.4 23.6 13.6 25.8 15.4 26.8", P.light),
    path("M9.6 8.6C11.4 7.8 13 8.8 16 8.6C19 8.8 20.6 7.8 22.4 8.6C21.6 11.2 19.4 12.4 16 12.2C12.6 12.4 10.4 11.2 9.6 8.6Z", C.leafMid),
    line("M16 8.6V3.6", C.leafMid),
  )),
  // Butternut squash.
  "food-vegetables-squash": svg(
    path("M10.8 9.4C10.8 7.6 21.2 7.6 21.2 9.4C21.4 13.4 21.2 14.6 23.4 16.2C26.6 18.4 28.2 21 27.6 24.6C27 27.8 22.6 29 16 29C9.4 29 5 27.8 4.4 24.6C3.8 21 5.4 18.4 8.6 16.2C10.8 14.6 10.6 13.4 10.8 9.4Z", C.tan),
    path("M13.6 8.4L13.2 4.6C13.2 3.6 13.8 3.2 14.6 3.2H17.4C18.2 3.2 18.8 3.6 18.8 4.6L18.4 8.4Z", C.brownMid),
    line("M8.4 22C8.6 24.2 9.8 25.6 11.8 26.2", C.tanL),
    line("M16 15V19.4M20.2 22.4C21 24.4 22.6 25.2 24.8 25", C.brownMid),
  ),
  "food-vegetables-corn": svg(group(rot(30, 16, 16),
    path("M16 2.5C20.5 2.5 22 8 22 14C22 20 19.5 24 16 24C12.5 24 10 20 10 14C10 8 11.5 2.5 16 2.5Z", K.base, { stroke: K.mid, "stroke-width": W, "stroke-linejoin": "round" }),
    dots([[13.6, 6, 0.8], [16, 5, 0.8], [18.4, 6, 0.8], [13, 9, 0.8], [16, 8.6, 0.8], [19, 9, 0.8], [13, 12, 0.8], [16, 11.8, 0.8], [19, 12, 0.8]], K.light),
    path("M16 29.6C8 28.6 6.4 20.4 9.4 14C11 17.8 13.4 20 16 21.4Z", C.leafMid),
    path("M16 29.6C24 28.6 25.6 20.4 22.6 14C21 17.8 18.6 20 16 21.4Z", C.lime),
  )),
  "food-vegetables-mushroom": svg(
    path("M11.6 17H20.4C20.4 21 21.2 24.4 22.6 27.4C22.8 28.4 22.2 29 21.4 29H10.6C9.8 29 9.2 28.4 9.4 27.4C10.8 24.4 11.6 21 11.6 17Z", C.paper, { stroke: C.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    path("M3.8 17C3.8 9.6 9.4 5 16 5C22.6 5 28.2 9.6 28.2 17C28.2 18.6 27 19.4 25.6 19.4H6.4C5 19.4 3.8 18.6 3.8 17Z", C.brownMid),
    dots([[11, 10.6, 1.3], [17.6, 8.6, 1.3], [22.4, 12.4, 1.3], [14, 14.4, 1.3]], C.tanL),
  ),
  // A fanned bundle of spears tied with a band.
  "food-vegetables-asparagus": svg(
    group(rot(-12, 16, 23),
      path("M12.6 29V7.4C12.6 4.6 14.2 2.6 15.4 2C16.6 2.6 18.2 4.6 18.2 7.4V29Z", C.leafMid, { transform: "translate(-3.4 0)" }),
    ),
    group(rot(12, 16, 23),
      path("M12.6 29V7.4C12.6 4.6 14.2 2.6 15.4 2C16.6 2.6 18.2 4.6 18.2 7.4V29Z", C.leafMid, { transform: "translate(3.4 0)" }),
    ),
    path("M13.2 29V6.4C13.2 3.8 14.8 2.2 16 1.6C17.2 2.2 18.8 3.8 18.8 6.4V29Z", C.lime),
    line("M14.2 6.8L16 8.6L17.8 6.8M14.2 10.4L16 12.2L17.8 10.4", C.leafMid),
    rect(8.4, 20.4, 15.2, 4.2, 1.6, C.tan, { stroke: C.brownMid, "stroke-width": W }),
  ),
  "food-vegetables-beet-root": svg(
    path("M16 9.6C22 9.6 25 13.4 24.6 17.8C24.2 22 20.4 24.4 17.2 25.4C17 26.8 16.6 28.4 16 29.6C15.4 28.4 15 26.8 14.8 25.4C11.6 24.4 7.8 22 7.4 17.8C7 13.4 10 9.6 16 9.6Z", B.base),
    path("M16 10.6C14.6 7.6 10.6 6.4 7.2 6.6C7.6 3.6 12.4 2.4 14.8 4.6C15.8 5.6 16 8 16 10.6ZM16 10.6C17.4 7.6 21.4 6.4 24.8 6.6C24.4 3.6 19.6 2.4 17.2 4.6C16.2 5.6 16 8 16 10.6Z", C.leafMid),
    line("M16 10.6C15.2 8 13 6.6 10.4 6", B.light),
    line("M10.6 14.6C9.8 16.4 10 18.6 11 20.2", B.light),
  ),
  // Cauliflower head wrapped in green leaves (also the generic mixed-vegetable icon).
  "food-vegetables-veg-mixed": svg(
    dots(HEAD.map(([x, y, r]) => [x, y, r + 0.75]), C.stoneMid),
    dots(HEAD, C.cream),
    line("M7.6 12.4C8.4 11 9.8 10.4 11.4 10.6M14 7.6C15.2 6.6 17 6.6 18.2 7.6M21 11.2C22.4 10.6 24 11.2 24.8 12.6M13 16.4C14.4 15.6 16 15.8 17 16.8", C.tanD),
    path("M16 29C8 28.2 3.8 22.4 4.8 15.6C7.4 19 11.4 20.4 16 21.4Z", C.leafMid),
    path("M16 29C24 28.2 28.2 22.4 27.2 15.6C24.6 19 20.6 20.4 16 21.4Z", C.lime),
    line("M15.2 26.2C11.4 25 8.4 22.4 6.6 18.8M16.8 26.2C20.6 25 23.6 22.4 25.4 18.8", C.leafL),
  ),
};

writeIcons(ICONS);
