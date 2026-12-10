// Batch 2, cluster legumes-nuts-meals: lentil, chickpea, tofu, almond, peanut, nut-butter, seeds,
// sandwich, burger, taco, salad, stew-curry, fries.
// Usage: node qa/food-icons-batch2/draw-legumes-nuts-meals.mjs
import { C, svg, path, circle, ellipse, rect, line, edged, group, rot, blob, writeIcons, f, W } from "./lib.mjs";

// New hues (local): lentil orange, stew brown (the pudding caramel), fry gold pair.
const X = {
  lentil: "#E0873A", lentilL: "#F6B66E",
  chick: "#E6B964",
  stew: "#A9561E",
  fry: "#F5B02E", fryD: "#DE9A22",
  seed: "#6E5A44", seedL: "#F0D9A0",
};

const rotPt = (x, y, deg) => { const a = (deg * Math.PI) / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
/** A lens (pointed ellipse) centred on cx, cy, length 2*rx, as a closed path. */
const lens = (cx, cy, rx, ry, deg) => {
  const [ax, ay] = rotPt(-rx, 0, deg), [bx, by] = rotPt(rx, 0, deg);
  return `M${f(cx + ax)} ${f(cy + ay)}A${rx} ${ry} ${deg} 0 1 ${f(cx + bx)} ${f(cy + by)}A${rx} ${ry} ${deg} 0 1 ${f(cx + ax)} ${f(cy + ay)}Z`;
};
/** A stick (fry) as a rotated rectangle polygon. */
const stick = (cx, cy, len, w, deg) => {
  const pts = [[-w / 2, -len / 2], [w / 2, -len / 2], [w / 2, len / 2], [-w / 2, len / 2]].map(([x, y]) => rotPt(x, y, deg));
  return "M" + pts.map(([x, y]) => `${f(cx + x)} ${f(cy + y)}`).join("L") + "Z";
};

const chickpea = (x, y, deg, body) => group(`translate(${x} ${y}) rotate(${deg})`,
  path("M-5.4 0.2C-5.4 -3.4 -3 -5.4 -0.2 -5.4C1.4 -5.4 2.4 -5.7 3.2 -6.5C3.6 -5.4 4.4 -4.6 5.1 -3.6C5.7 -2.4 5.7 -0.6 5.4 0.8C4.8 3.8 2.6 5.8 -0.2 5.8C-3.2 5.8 -5.4 3.6 -5.4 0.2Z", body),
  line("M-0.6 -1.6C-1.6 0 -1.4 1.6 -0.6 2.8", C.brownMid),
);
const almond = (x, y, deg, body) => group(`translate(${x} ${y}) rotate(${deg})`,
  path("M0 -10.6C4.4 -6.6 6.6 -2 5.9 3.2C5.4 7.3 2.7 10.2 0 10.2C-2.7 10.2 -5.4 7.3 -5.9 3.2C-6.6 -2 -4.4 -6.6 0 -10.6Z", body),
  line("M2.4 -5.2C3.4 -2 3.4 1.6 2.6 4.4", C.brownMid),
);
const sunSeed = (x, y, deg) => group(`translate(${x} ${y}) rotate(${deg})`,
  path("M-8 0C-8 -4.8 -1.5 -6.4 9.4 0C-1.5 6.4 -8 4.8 -8 0Z", X.seed),
  line("M-4.6 -1.8C-1.4 -2.8 3 -2.2 6 0M-4.6 1.8C-1.4 2.8 3 2.2 6 0", X.seedL),
);

// Seed mound: [x, y, angle] per seed, sunflower and pumpkin interleaved so neighbours differ.
const SUN = [[6.8, 25.4, -12], [16.8, 24.6, 8], [26.2, 25.2, -8], [11.6, 20.2, 24], [21.6, 20.4, -20], [16.4, 15.6, 16], [16.6, 10.6, -8]];
const PUMP = [[11.8, 25.2, 10], [21.6, 25.4, -14], [6.8, 20.4, -22], [16.6, 20, 6], [26.4, 20.6, 18], [11.6, 15.4, -14], [21.6, 15.4, 22]];

const ICONS = {
  // ---------- legumes ----------
  "food-legumes-lentil": svg(
    blob([[7, 23.5, 3.1], [11.8, 24, 3.1], [16.5, 24.2, 3.1], [21.2, 24, 3.1], [25.5, 23.4, 3.1],
      [9.5, 19.5, 3.1], [14.2, 20, 3.1], [18.8, 20, 3.1], [23.2, 19.6, 3.1],
      [12, 15.6, 3.1], [16.5, 15.8, 3.1], [21, 15.4, 3.1], [14.4, 11.8, 3], [18.6, 11.6, 3]], X.lentil),
    path([lens(10.4, 21.6, 1.8, 1.1, -20), lens(18, 22.4, 1.8, 1.1, 15), lens(23.6, 20.6, 1.8, 1.1, -25), lens(13.6, 17.4, 1.8, 1.1, 20), lens(20, 17.6, 1.8, 1.1, -10), lens(16.4, 13.2, 1.8, 1.1, 25)].join(""), X.lentilL),
    line("M12.4 22.2L13 22.4M16.6 21.2L17.2 21M21.2 21.4L21.8 21.6M15 18L15.6 18.2M22.2 18.2L22.8 18M17.2 13.4L17.8 13.6", C.brownMid),
  ),
  "food-legumes-chickpea": svg(
    chickpea(9.6, 20.6, -20, C.tanD),
    chickpea(22, 20.6, 25, C.tanD),
    chickpea(16, 10, 5, C.tan),
  ),

  "food-legumes-tofu": svg(
    edged("M4 9L12 13V22L4 18Z", C.tanL, C.stoneMid),
    edged("M12 13L20 9V18L12 22Z", C.paper, C.stoneMid),
    edged("M12 5L20 9L12 13L4 9Z", C.cream, C.stoneMid),
    edged("M16.5 23.8L23 27V20.4L16.5 17.2Z", C.tanL, C.stoneMid),
    edged("M23 20.4L29.5 17.2V23.8L23 27Z", C.paper, C.stoneMid),
    edged("M23 14L29.5 17.2L23 20.4L16.5 17.2Z", C.cream, C.stoneMid),
    line("M9 8.6h.01M13.6 9.4h.01M11.4 6.8h.01M22.6 17.4h.01M25.8 17.6h.01", C.stoneMid),
  ),

  // ---------- nuts ----------
  "food-nuts-almond": svg(
    almond(10.5, 16.8, -26, C.tanD),
    almond(21.8, 15.6, 24, "#B5834F"),
  ),
  "food-nuts-peanut": svg(group("translate(16 16) rotate(-35)",
    path("M-13 0C-13 -5 -9.4 -6.2 -6 -5.4C-3 -4.8 -1.6 -3 0 -3C1.6 -3 3 -4.8 6 -5.4C9.4 -6.2 13 -5 13 0C13 5 9.4 6.2 6 5.4C3 4.8 1.6 3 0 3C-1.6 3 -3 4.8 -6 5.4C-9.4 6.2 -13 5 -13 0Z", C.tan),
    line("M-9 -1.8h.01M-6.4 1.6h.01M-9.4 2.2h.01M-4 -1.2h.01M-1.8 0.6h.01M8.6 -1.8h.01M6.4 1.6h.01M9.4 2.2h.01M4 -1.2h.01M1.8 0.6h.01M-7 -3.4h.01M7 -3.4h.01", C.brownMid),
  )),
  "food-nuts-nut-butter": svg(
    path("M4 15C4 13.5 5 12.5 6.5 12.5H16.5C18 12.5 19 13.5 19 15V26C19 27.4 18 28.5 16.5 28.5H6.5C5 28.5 4 27.4 4 26Z", C.tan),
    rect(3.4, 7.5, 16.2, 5.6, 1.8, C.red),
    rect(6, 16.5, 11, 7, 1.6, C.cream),
    path("M-13 0C-13 -5 -9.4 -6.2 -6 -5.4C-3 -4.8 -1.6 -3 0 -3C1.6 -3 3 -4.8 6 -5.4C9.4 -6.2 13 -5 13 0C13 5 9.4 6.2 6 5.4C3 4.8 1.6 3 0 3C-1.6 3 -3 4.8 -6 5.4C-9.4 6.2 -13 5 -13 0Z", C.brownMid, { transform: "translate(11.5 20) rotate(-32) scale(0.4)" }),
    path(stick(25.4, 14.4, 16, 2.2, 22), C.silver),
    ellipse(22.6, 23.5, 4.4, 3.2, C.silver),
    ellipse(22.6, 22.4, 3.4, 2.2, C.tanD),
  ),
  // A mound of small seeds (each 6 units long): striped dark sunflower seeds and flat green pumpkin seeds.
  "food-nuts-seeds": svg(
    path(SUN.map(([x, y, d]) => lens(x, y, 3, 1.9, d)).join(""), "#6E5A44"),
    path(SUN.map(([x, y, d]) => lens(x, y, 2.1, 0.5, d)).join(""), "#C4AE86"),
    path(PUMP.map(([x, y, d]) => lens(x, y, 3, 1.9, d)).join(""), "#8CC63F"),
    path(PUMP.map(([x, y, d]) => lens(x, y, 1.7, 0.75, d)).join(""), "#3F8F2E"),
  ),

  // ---------- meals ----------
  "food-meals-sandwich": svg(
    edged("M5.5 14.7L5.5 26.3L26 14.7Z", C.tan, C.tan),
    edged("M5.5 12.6L5.5 24L26 12.6Z", C.ham, C.ham),
    edged("M5.5 10.4L5.5 21.8L26 10.4Z", C.gold, C.gold),
    edged("M5.5 8.2L5.5 19.6L26 8.2Z", C.leafMid, C.leafMid),
    edged("M5 5L5 17L27.5 5Z", C.tanL, C.brownMid),
  ),
  "food-meals-burger": svg(
    path("M4.5 14.5C4.5 8 9 4.5 16 4.5C23 4.5 27.5 8 27.5 14.5Z", "#E0A055"),
    path([lens(10, 9.5, 1.5, 0.8, -30), lens(15, 7.4, 1.5, 0.8, 5), lens(20.4, 8.6, 1.5, 0.8, 25), lens(23.6, 11.6, 1.5, 0.8, 50), lens(12.6, 12, 1.5, 0.8, 10), lens(18.4, 11.8, 1.5, 0.8, -10)].join(""), C.cream),
    path("M3.5 15.2C5 13.4 7 15.8 8.6 14.6C10.2 13.4 12 15.8 13.8 14.6C15.6 13.4 17.4 15.8 19.2 14.6C21 13.4 22.6 15.8 24.2 14.6C25.6 13.6 27 15.4 28.5 15.2V17.2H3.5Z", C.leafMid),
    rect(4.5, 16.4, 23, 3.4, 1.7, C.tomato),
    rect(3.8, 19.2, 24.4, 4.6, 2.3, C.choc),
    path("M4.5 24.2H27.5C27.5 26.6 26 28 24 28H8C6 28 4.5 26.6 4.5 24.2Z", "#E0A055"),
  ),
  "food-meals-taco": svg(group(rot(-8),
    path("M4.5 12.6C9 16 23 16 27.5 12.6C25.5 8 6.5 8 4.5 12.6Z", C.choc),
    path("M4 12C3 9 5.6 7 7.4 8.6C8.2 5.6 11.4 5.6 12.4 8C13.6 5.2 17 5.4 17.8 8C19.4 5.8 22.8 6.4 23 9C25.2 7.6 27.6 9.8 27 12.5Z", C.leafMid),
    path("M17.6 10.6A2.2 2.2 0 1 0 22 10.6A2.2 2.2 0 1 0 17.6 10.6ZM9 11.2A1.9 1.9 0 1 0 12.8 11.2A1.9 1.9 0 1 0 9 11.2Z", C.tomato),
    path("M3 12C9 16.5 23 16.5 29 12C28 21 23 26.5 16 26.5C9 26.5 4 21 3 12Z", C.tan),
    line("M9 20.4h.01M14 22.4h.01M19.6 21.6h.01M23.6 18.6h.01", C.brownMid),
  )),
  "food-meals-salad": svg(
    blob([[8.5, 13, 3.6], [13.5, 10.5, 4.2], [19.2, 10.2, 4.4], [24, 13, 3.8], [16, 15, 4.6]], C.lime),
    path("M7.6 15C8.4 10.6 13 8.6 17.6 10.6C15.6 13.6 11.6 15.8 7.6 15Z", C.leafMid),
    circle(11.8, 8.4, 2.3, C.leafL, { stroke: C.leafMid, "stroke-width": W }),
    circle(22.4, 10.6, 2.8, C.tomato),
    path("M4 16.5C10 19.5 22 19.5 28 16.5C28 23.5 23 28 16 28C9 28 4 23.5 4 16.5Z", C.tanD),
    line("M4 16.5C10 19.5 22 19.5 28 16.5", C.brownMid),
  ),
  "food-meals-stew-curry": svg(
    path("M5.5 13.5H26.5V22C26.5 25.8 23.5 28 20 28H12C8.5 28 5.5 25.8 5.5 22ZM2.5 15.5C2.5 14.5 3.2 14 4 14H5.5V18H4C3.2 18 2.5 17.4 2.5 16.5ZM26.5 14H28C28.8 14 29.5 14.5 29.5 15.5V16.5C29.5 17.4 28.8 18 28 18H26.5Z", C.slate),
    ellipse(16, 13.5, 10.5, 3.6, C.slate),
    ellipse(16, 13.5, 8.8, 2.6, X.stew),
    circle(12.2, 12.6, 1.9, C.orange),
    circle(17.2, 13.2, 2, C.tanL),
    circle(21, 12.4, 1.3, C.leafMid),
    line("M11 8.6C9.6 7.2 12.4 6 11 4M16.5 8.2C15.1 6.8 17.9 5.6 16.5 3.6M22 8.6C20.6 7.2 23.4 6 22 4", C.slate),
  ),
  "food-meals-fries": svg(
    path([stick(10.5, 10.5, 16, 3.4, -16), stick(15, 9.6, 16, 3.4, -5), stick(20.5, 10, 16, 3.4, 10), stick(24, 11, 14, 3.4, 22)].join(""), X.fryD),
    path([stick(12.6, 12, 13, 3.4, -9), stick(17.5, 11.4, 14, 3.4, 4), stick(22, 12.4, 11, 3.4, 15)].join(""), X.fry),
    path("M6.5 13.5L12.5 13.5C13.5 16 14.5 17 16 17C17.5 17 18.5 16 19.5 13.5L25.5 13.5L23.4 27.4C23.3 28.4 22.6 29 21.6 29H10.4C9.4 29 8.7 28.4 8.6 27.4Z", C.red),
    ellipse(16, 23.2, 3.6, 3, C.cream),
  ),
};
writeIcons(ICONS);
