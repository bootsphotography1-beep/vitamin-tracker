// Batch 2, cluster drinks-sweets: water, coffee, tea, soda, beer, wine, smoothie, cake, donut, pie, ice-cream.
// Usage: node qa/food-icons-batch2/draw-drinks-sweets.mjs
import { C, svg, path, circle, ellipse, rect, line, edged, f, W, writeIcons } from "./lib.mjs";

// New hues local to this cluster (base, light, mid/dark).
const N = {
  water: "#58B4EA", waterL: "#E6F6FD",                  // water blue + bubble tint
  glass: "#E8F0F4",                                    // clear glass body (same as the approved juice glass)
  coffee: "#4A2C1A",                                   // coffee, on a cream mug
  berry: "#C0397A", berryL: "#F4A7C8",                 // smoothie, frosting, icing, strawberry scoop
  wine: "#A92F4B", wineL: "#E58A9B",
  beer: "#FFB020", beerL: "#FFD27A",
  can: "#D8402F",
  crust: "#A9692F", crustTop: "#E0A055",
};

// A closed smooth wavy loop (icing edge) as a cubic path through alternating radii (Catmull-Rom).
function wavy(cx, cy, rx, ry, lobes, amp) {
  const n = lobes * 2;
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (Math.PI * 2 * i) / n - Math.PI / 2;
    const r = i % 2 ? 1 - amp : 1;
    return [cx + rx * r * Math.cos(a), cy + ry * r * Math.sin(a)];
  });
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
}
const holeD = (cx, cy, rx, ry) => `M${f(cx - rx)} ${f(cy)}A${rx} ${ry} 0 1 0 ${f(cx + rx)} ${f(cy)}A${rx} ${ry} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;

// Sprinkles: short strokes at (angle deg, radius) with their own direction.
const ring = (cx, cy, rx, ry, specs, len = 1.3) =>
  specs.map(([a, r, dir]) => {
    const x = cx + rx * r * Math.cos((a * Math.PI) / 180), y = cy + ry * r * Math.sin((a * Math.PI) / 180);
    const dx = Math.cos((dir * Math.PI) / 180) * len, dy = Math.sin((dir * Math.PI) / 180) * len;
    return `M${f(x - dx)} ${f(y - dy)}L${f(x + dx)} ${f(y + dy)}`;
  }).join("");

// Lattice chords for the pie: lines of direction (1, k) through points on the horizontal centre, clipped to an ellipse.
function chords(cx, cy, rx, ry, dirX, dirY, offsets) {
  return offsets.map((o) => {
    const px = cx + o, py = cy;
    const ax = dirX / rx, ay = dirY / ry, bx = (px - cx) / rx, by = (py - cy) / ry;
    const A = ax * ax + ay * ay, B = 2 * (ax * bx + ay * by), Cc = bx * bx + by * by - 1;
    const disc = Math.sqrt(B * B - 4 * A * Cc);
    const t1 = (-B - disc) / (2 * A), t2 = (-B + disc) / (2 * A);
    return `M${f(px + dirX * t1)} ${f(py + dirY * t1)}L${f(px + dirX * t2)} ${f(py + dirY * t2)}`;
  }).join("");
}

const ICONS = {
  // Drinks
  "food-drinks-water": svg(
    edged("M13 6.5H19V9.4C19 11 23 11.8 23 15.5V27C23 28.2 22.2 29 21 29H11C9.8 29 9 28.2 9 27V15.5C9 11.8 13 11 13 9.4Z", N.glass, C.slate),
    rect(12.2, 2, 7.6, 4.2, 1.2, N.water),
    path("M10 17.4C12 16.2 14 18.4 16 17.4C18 16.2 20 18.4 22 17.4V26.8C22 27.6 21.5 28.2 20.8 28.2H11.2C10.5 28.2 10 27.6 10 26.8Z", N.water),
    circle(13.6, 23.6, 1.3, N.waterL),
    circle(18.2, 21.2, 1, N.waterL),
    circle(17, 25.6, 0.8, N.waterL),
  ),
  "food-drinks-coffee": svg(
    line("M10.5 8C9.3 6.5 11.7 5.3 10.5 3.5M15.5 8C14.3 6.5 16.7 5.3 15.5 3.5", C.greyMid),
    path("M21.6 14.8H24C28.2 14.8 28.2 24.2 24 24.2H20.8V22.4H24C25.6 22.4 25.6 16.6 24 16.6H21.6Z", C.brownMid),
    edged("M5.5 12.5V23C5.5 26 7.7 28 10.5 28H16.5C19.3 28 21.5 26 21.5 23V12.5Z", C.cream, C.brownMid),
    ellipse(13.5, 12.5, 8, 2.6, N.coffee, { stroke: C.brownMid, "stroke-width": W }),
  ),
  "food-drinks-tea": svg(
    ellipse(15, 25.6, 12, 2.6, C.leafL),
    path("M5 12.5A10 2.8 0 0 1 25 12.5C25 19.5 21.5 24.5 15 24.5C8.5 24.5 5 19.5 5 12.5Z", C.leafMid),
    ellipse(15, 12.5, 8.4, 2, C.tanD),
    line("M24.6 14.5C29 14.5 28.8 21 23.2 21.6", C.leafMid),
    line("M18 12.8L19.4 16", C.cream),
    rect(17.2, 16, 4.4, 5, 1, C.cream),
    line("M10.5 8C9.3 6.5 11.7 5.3 10.5 3.5M16 8C14.8 6.5 17.2 5.3 16 3.5", C.greyMid),
  ),
  "food-drinks-soda": svg(
    rect(8.5, 5.5, 15, 22, 2.2, N.can),
    rect(9.8, 3, 12.4, 3.2, 1.2, C.silver),
    rect(9.8, 26.8, 12.4, 2.7, 1.2, C.silver),
    path("M8.5 14.4C12 11.6 15 17 19 14.4C20.8 13.4 22.2 13 23.5 13.4V19C22.2 18.6 20.8 18.9 19 20C15 22.6 12 17.2 8.5 19.8Z", C.cream),
    line("M14 4.6H18", C.greyMid),
  ),
  "food-drinks-beer": svg(
    edged("M7.5 8.5H24.5L22.6 27.2C22.5 28.2 21.9 28.8 21 28.8H11C10.1 28.8 9.5 28.2 9.4 27.2Z", N.beer, C.slate),
    edged("M7.2 9.5C5.6 9.5 5.2 6.6 7.4 6C7.6 3.8 10.4 3.2 12 4.4C13.4 2.6 17.4 2.6 18.8 4.2C20.4 3 23.4 3.8 23.8 5.8C26.2 6.2 26.6 9.5 24.8 9.5Z", C.cream, C.slate),
    line("M11.8 14.5V22.5M16 15.5V19M20.2 14.5V16.5", N.beerL),
  ),
  "food-drinks-wine": svg(
    edged("M10 3.5H22C22.8 10 21.4 16.5 16 17.8C10.6 16.5 9.2 10 10 3.5Z", N.glass, C.slate),
    path("M10.2 10.2C13 11.6 19 8.8 21.8 10.2C21.4 14.2 19.4 16.4 16 17C12.6 16.4 10.6 14.2 10.2 10.2Z", N.wine),
    line("M16 18V26", C.slate),
    ellipse(16, 27.4, 6, 1.7, C.slate),
    line("M12.8 12.8C13.2 14.2 13.8 15 14.6 15.5", N.wineL),
  ),
  "food-drinks-smoothie": svg(
    path("M7.5 12.8H24.5L22.8 27.4C22.7 28.2 22.2 28.8 21.3 28.8H10.7C9.8 28.8 9.3 28.2 9.2 27.4Z", N.berry),
    path("M8.6 11.5C8.6 5.6 12 4 16 4C20 4 23.4 5.6 23.4 11.5Z", N.berryL),
    rect(6, 10.6, 20, 3.2, 1.6, N.berryL),
    line("M16.4 7.5L20.4 1.8", C.leafMid),
    line("M12.6 17.8V24", N.berryL),
  ),

  // Sweets
  "food-sweets-cake": svg(
    rect(5.5, 12, 21, 16, 3, C.tan),
    rect(5.5, 20.4, 21, 2.8, 0, C.cream),
    path("M4.5 13C4.5 10.2 6.2 9 8.5 9H23.5C25.8 9 27.5 10.2 27.5 13V14A2.1 3.2 0 0 1 23.3 14A1.8 1.6 0 0 1 19.7 14A2.1 3.6 0 0 1 15.5 14A1.8 1.6 0 0 1 11.9 14A2.2 3 0 0 1 7.5 14A1.5 1.8 0 0 1 4.5 14Z", N.berryL),
    circle(16, 7.6, 3, C.tomato),
    line("M16.2 4.7C16.6 3.4 17.6 2.8 18.8 2.8", C.leafMid),
  ),
  "food-sweets-donut": svg(
    path(`M4 16A12 11 0 1 0 28 16A12 11 0 1 0 4 16Z ${holeD(16, 16, 4, 3.8)}`, C.tan, { "fill-rule": "evenodd" }),
    path(`${wavy(16, 15.6, 10.2, 9.4, 9, 0.07)} ${holeD(16, 15.6, 5.3, 4.9)}`, N.berryL, { "fill-rule": "evenodd" }),
    line(ring(16, 15.6, 8, 7.4, [[-80, 0.95, 20], [-5, 0.85, -50], [110, 0.95, 70], [215, 0.9, 10]]), N.berry),
    line(ring(16, 15.6, 8, 7.4, [[-40, 0.95, 80], [50, 0.9, 30], [160, 0.95, -30], [250, 0.9, 60]]), C.cream),
    line(ring(16, 15.6, 8, 7.4, [[-115, 0.9, -40], [20, 0.95, 120], [80, 0.85, 10], [190, 0.9, 100]]), C.leafMid),
  ),
  "food-sweets-pie": svg(
    path("M3.5 15.5V19.5C3.5 24.5 9.2 27.5 16 27.5C22.8 27.5 28.5 24.5 28.5 19.5V15.5Z", N.crust),
    ellipse(16, 15, 12.5, 8.8, N.crustTop),
    ellipse(16, 15, 9.2, 5.8, C.red),
    line(chords(16, 15, 10.8, 7.2, 1, 0.9, [-7, 0, 7]) + chords(16, 15, 10.8, 7.2, 1, -0.9, [-7, 0, 7]), C.tanL),
  ),
  "food-sweets-ice-cream": svg(
    path("M8.5 19H23.5L17.2 30C16.7 30.9 15.3 30.9 14.8 30Z", C.tan),
    line("M10.4 21L16.8 29M21.6 21L15.2 29M14 20.4L18.6 26M18 20.4L13.4 26", C.brownMid),
    path("M7.8 17.4C7.8 13.4 11.4 11.2 16 11.2C20.6 11.2 24.2 13.4 24.2 17.4C24.2 19.2 23.2 20 22 20C21 20 20.5 19.4 19.5 19.4C18.5 19.4 18 20.2 16.8 20.2C15.6 20.2 15 19.4 14 19.4C13 19.4 12.4 20 11.4 20C9 20 7.8 19.2 7.8 17.4Z", C.leafL),
    circle(16, 8.2, 5.6, N.berryL),
    line("M12.8 6.6C13.4 5.6 14.4 5.1 15.4 5", C.cream),
  ),
};

writeIcons(ICONS);
