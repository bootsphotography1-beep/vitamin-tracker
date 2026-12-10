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

const HEAD = [[16, 8.6, 4.6], [9.6, 11.4, 4.2], [22.4, 11.4, 4.2], [7.6, 16.4, 3.4], [24.4, 16.4, 3.4], [12.4, 15.6, 4.4], [19.6, 15.6, 4.4], [16, 19, 3.8]];

/** A spear: flat base at bottom, rounded pointed tip at top. */
const spear = (x, top, bot, w) => `M${f(x - w / 2)} ${bot}V${f(top + 4.2)}C${f(x - w / 2)} ${f(top + 1.8)} ${f(x - 0.8)} ${f(top + 0.4)} ${x} ${top}C${f(x + 0.8)} ${f(top + 0.4)} ${f(x + w / 2)} ${f(top + 1.8)} ${f(x + w / 2)} ${f(top + 4.2)}V${bot}Z`;

/** Scale an absolute M/L/C/Q/Z path about (cx, cy) so artwork can grow without scaling the stroke weight. */
const grow = (d, k, cx = 16, cy = 16) => {
  const t = d.match(/[a-zA-Z]|-?\d*\.?\d+/g); let o = "", i = 0;
  while (i < t.length) { if (/[a-zA-Z]/.test(t[i])) { o += t[i++]; continue; } o += `${f(cx + (Number(t[i]) - cx) * k)} ${f(cy + (Number(t[i + 1]) - cy) * k)} `; i += 2; }
  return o.replace(/ ([A-Za-z])/g, "$1").trim();
};
/** A capsule from (x1, y1) to (x2, y2) with radius r, as one path. */
const capsule = (x1, y1, x2, y2, r) => {
  const a = Math.atan2(y2 - y1, x2 - x1), nx = -Math.sin(a) * r, ny = Math.cos(a) * r;
  return `M${f(x1 + nx)} ${f(y1 + ny)}L${f(x2 + nx)} ${f(y2 + ny)}A${r} ${r} 0 0 0 ${f(x2 - nx)} ${f(y2 - ny)}L${f(x1 - nx)} ${f(y1 - ny)}A${r} ${r} 0 0 0 ${f(x1 + nx)} ${f(y1 + ny)}Z`;
};

const ICONS = {
  "food-vegetables-broccoli": svg(
    path("M11.6 17H20.4C20 21 20.6 24.2 22 27.2C22.2 28 21.6 28.6 20.8 28.6H11.2C10.4 28.6 9.8 28 10 27.2C11.4 24.2 12 21 11.6 17Z", C.lime),
    dots([[8.5, 13.6, 5.2], [16, 9.6, 6], [23.5, 13.6, 5.2], [12, 18.2, 4.6], [20, 18.2, 4.6]], C.leafMid),
    dots([[8, 12.5, 1.1], [13, 7.8, 1.1], [18.4, 7.4, 1.1], [24, 12.4, 1.1], [16, 13.6, 1.1], [11.4, 17.6, 1.1], [21, 17.4, 1.1]], C.lime),
  ),
  "food-vegetables-tomato": svg(
    path("M16 7.6C20 6.4 27.6 8.4 28.4 15.6C29.2 22.8 23.6 27.6 16 27.6C8.4 27.6 2.8 22.8 3.6 15.6C4.4 8.4 12 6.4 16 7.6Z", C.tomato),
    edged("M16 11.4L19.2 8.2L18.6 11.6L24 10.8L20.2 13.8L22.4 16.8L17.6 14.6L16 17.8L14.4 14.6L9.6 16.8L11.8 13.8L8 10.8L13.4 11.6L12.8 8.2Z", C.leafMid, C.leafMid),
    line("M16 10.6V5.2", C.leafMid),
  ),
  // Cucumber with a cut slice.
  "food-vegetables-cucumber-celery": svg(
    path(capsule(7.6, 8.2, 18.2, 15.4, 4.5), C.leafMid),
    line("M8.8 8.4L16.6 13.6M10.4 11.4L15.4 14.8", C.lime),
    circle(21.6, 21.8, 6.8, C.leafMid),
    circle(21.6, 21.8, 5.2, C.leafL),
    dots([[21.6, 18.8, 0.85], [18.8, 22.6, 0.85], [24.4, 22.6, 0.85], [21.6, 24.8, 0.85]], C.leaf),
  ),
  "food-vegetables-carrot": svg(group(`translate(-1 1.4) ${rot(38, 16, 16)}`,
    path("M16 9.6C12.8 7.6 11 4 12 1.6C14.2 2.6 16 5.6 16 9.6ZM16 9.6C19.2 7.6 21 4 20 1.6C17.8 2.6 16 5.6 16 9.6ZM16 9.6C14.6 6.8 14.8 3.8 16 1.2C17.2 3.8 17.4 6.8 16 9.6Z", C.leafMid),
    path("M10.6 12.4C10.6 10.4 12.6 9.6 16 9.6C19.4 9.6 21.4 10.4 21.4 12.4C21.4 18.6 19 24 16 29C13 24 10.6 18.6 10.6 12.4Z", C.orange),
    line("M11.4 15H14.6M17.4 19H20.2M12.8 22.8H15", "#C2531E"),
  )),
  // Bulb onion: papery skin, pointed top, root tuft.
  "food-vegetables-onion": svg(
    path("M16 3.4C17.2 6 18.6 7.6 20.6 9.2C24.6 11.8 27.2 15 26.6 19.2C26 23.6 21.8 26 16 26C10.2 26 6 23.6 5.4 19.2C4.8 15 7.4 11.8 11.4 9.2C13.4 7.6 14.8 6 16 3.4Z", C.tan),
    line("M16 7.4C11.8 11.6 11.4 20.6 16 24.6M16 7.4C20.2 11.6 20.6 20.6 16 24.6", C.brownMid),
    line("M13.6 26.8L12.6 28.2M16 27V28.2M18.4 26.8L19.4 28.2", C.brownMid),
  ),
  "food-vegetables-pepper": svg(
    path(grow("M16 9.4C13 7.4 7.8 7.8 6.8 12.6C5.8 17.4 7 22 10 25.6C11.6 27.6 14 27 16 26C18 27 20.4 27.6 22 25.6C25 22 26.2 17.4 25.2 12.6C24.2 7.8 19 7.4 16 9.4Z", 1.12, 16, 16), C.red),
    line(grow("M11.8 11.4C10.4 15.4 10.6 20.6 12.6 25M20.2 11.4C21.6 15.4 21.4 20.6 19.4 25", 1.12, 16, 16), C.coralMid),
    path(grow("M13.2 9.6C13.4 7.4 14.8 5.8 18 5C18.8 4.8 19.6 5.8 19 6.6C17.8 7.4 17.4 8.4 17.6 9.8C16.4 10.4 14.4 10.6 13.2 9.6Z", 1.12, 16, 16), C.leafMid),
  ),
  "food-vegetables-eggplant": svg(group(`translate(0 -0.4) ${rot(32, 16, 16.6)}`,
    path(grow("M16 7C19 7 19.6 10 20 13C20.4 17 23.8 18.4 23.6 23C23.4 27 20 29.4 16 29.4C12 29.4 8.6 27 8.4 23C8.2 18.4 11.6 17 12 13C12.4 10 13 7 16 7Z", 1.03, 16, 16.6), P.base),
    line(grow("M12.6 21C12.4 23.6 13.6 25.8 15.4 26.8", 1.03, 16, 16.6), P.light),
    path(grow("M9.6 8.6C11.4 7.8 13 8.8 16 8.6C19 8.8 20.6 7.8 22.4 8.6C21.6 11.2 19.4 12.4 16 12.2C12.6 12.4 10.4 11.2 9.6 8.6Z", 1.03, 16, 16.6), C.leafMid),
    line(grow("M16 8.6V4", 1.03, 16, 16.6), C.leafMid),
  )),
  // Pumpkin: squat orange body with curved ribs, a brown stem and a green curl.
  "food-vegetables-squash": svg(
    path("M16 10C13 7.6 6.2 8.2 4.4 14.8C2.8 21 7.4 27.4 13.2 27.6C14.6 27.7 15.2 27.2 16 27.2C16.8 27.2 17.4 27.7 18.8 27.6C24.6 27.4 29.2 21 27.6 14.8C25.8 8.2 19 7.6 16 10Z", C.orange),
    line("M13.2 9.4C8.6 13.2 8.8 22.6 13 27M18.8 9.4C23.4 13.2 23.2 22.6 19 27M16 10.4V27", "#C2531E"),
    path("M14 10.4L14.4 5.8C14.5 4.6 15.2 4 16.2 4C17.2 4 17.8 4.6 17.8 5.8L18 10.4Z", C.brownMid),
    line("M18 6.4C20.2 5 22.6 5.6 23.2 7.6", C.leafMid),
  ),
  "food-vegetables-corn": svg(group(rot(28, 16, 16),
    path("M16 3C20.8 3 22.6 8.4 22.6 14.2C22.6 20 20 24 16 24C12 24 9.4 20 9.4 14.2C9.4 8.4 11.2 3 16 3Z", K.base),
    dots([[13.4, 6.6, 0.85], [16, 5.6, 0.85], [18.6, 6.6, 0.85], [12.6, 9.8, 0.85], [16, 9.4, 0.85], [19.4, 9.8, 0.85], [12.6, 13, 0.85], [16, 12.8, 0.85], [19.4, 13, 0.85]], K.light),
    path("M16 29C7.6 28.2 5.8 20.4 8.8 14C10.6 18 13.4 20.2 16 21.6Z", C.leafMid),
    path("M16 29C24.4 28.2 26.2 20.4 23.2 14C21.4 18 18.6 20.2 16 21.6Z", C.lime),
  )),
  "food-vegetables-mushroom": svg(
    path("M11.6 17H20.4C20.4 21 21.2 24.2 22.6 26.8C22.8 27.8 22.2 28.2 21.4 28.2H10.6C9.8 28.2 9.2 27.8 9.4 26.8C10.8 24.2 11.6 21 11.6 17Z", C.paper, { stroke: C.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    path("M3.8 17C3.8 9.6 9.4 5 16 5C22.6 5 28.2 9.6 28.2 17C28.2 18.6 27 19.4 25.6 19.4H6.4C5 19.4 3.8 18.6 3.8 17Z", C.brownMid),
    dots([[11, 10.6, 1.3], [17.6, 8.6, 1.3], [22.4, 12.4, 1.3], [14, 14.4, 1.3]], C.tanL),
  ),
  // A fanned bundle of spears tied with a band.
  "food-vegetables-asparagus": svg(
    group(rot(-11, 16, 28.2), path(spear(16, 5.6, 27.8, 5.4), C.leafMid, { transform: "translate(-2 0)" })),
    group(rot(11, 16, 28.2), path(spear(16, 5.6, 27.8, 5.4), C.leafMid, { transform: "translate(2 0)" })),
    path(spear(16, 3.8, 27.8, 5.8), C.lime),
    line("M14.2 8.2L16 10L17.8 8.2M14.2 12L16 13.8L17.8 12", C.leafMid),
    rect(8.8, 20.4, 14.4, 4.2, 1.6, C.tan, { stroke: C.brownMid, "stroke-width": W }),
  ),
  "food-vegetables-beet-root": svg(
    path(grow("M16 10.4C22 10.4 25 14 24.6 18.2C24.2 22 20.4 24.2 17.2 25.2C17 26.4 16.6 27.6 16 28.6C15.4 27.6 15 26.4 14.8 25.2C11.6 24.2 7.8 22 7.4 18.2C7 14 10 10.4 16 10.4Z", 1.03, 16, 16.2), B.base),
    path(grow("M16 11.2C14.6 8.4 10.6 7.2 7.4 7.4C7.8 4.6 12.4 3.6 14.8 5.6C15.8 6.4 16 8.6 16 11.2ZM16 11.2C17.4 8.4 21.4 7.2 24.6 7.4C24.2 4.6 19.6 3.6 17.2 5.6C16.2 6.4 16 8.6 16 11.2Z", 1.03, 16, 16.2), C.leafMid),
    line(grow("M16 11.2C15.2 8.6 13 7.2 10.4 6.6", 1.03, 16, 16.2), B.light),
  ),
  // Cauliflower: a pale head of four round florets (each edged, the front ones overlap the back) in two green leaves.
  "food-vegetables-veg-mixed": svg(
    circle(16, 9.6, 5.4, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    circle(9.4, 14, 5, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    circle(22.6, 14, 5, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    circle(16, 15.4, 5.4, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    path("M16 28.6C8.2 27.8 3.8 22.4 4.6 15.8C7.2 19.2 11.4 20.6 16 21.6Z", C.leafMid),
    path("M16 28.6C23.8 27.8 28.2 22.4 27.4 15.8C24.8 19.2 20.6 20.6 16 21.6Z", C.lime),
    line("M15.2 25.8C11.4 24.6 8.4 22.4 6.6 19M16.8 25.8C20.6 24.6 23.6 22.4 25.4 19", C.leafL),
  ),
};

writeIcons(ICONS);
