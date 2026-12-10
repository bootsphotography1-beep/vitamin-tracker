// The eight original Figma-exported style anchors, redrawn as clean generated icons on the one 32 grid:
// oats (now a flat pale porridge bowl), egg, avocado, fish-steak, banana, yogurt-cup, citrus-orange, berries-blue.
// Usage: node qa/food-icons-batch2/draw-anchors.mjs
import { C, svg, path, circle, ellipse, rect, line, edged, blob, writeIcons } from "./lib.mjs";

const T = {
  yellow: "#FFD54A", goldMid: "#8A6A00", goldD: "#D98A1E",
  orange: "#FF9F2E", orangeL: "#FFC36B", orangeMid: "#C2531E",
  leafMid: "#3F8F2E", leafL: "#CFE88A", choc: "#7A4A2E",
  blueD: "#2B3B9A", brownMid: "#96602F", pink: "#F2B0A8", coralL: "#FFD9CC",
};

/** Rescales absolute path data from an old Figma grid: (x, y) -> (tx + k (x - cx), ty + k (y - cy)). */
function scalePath(d, k, cx, cy, tx = 16, ty = 16) {
  const out = [];
  for (const [, cmd, args] of d.matchAll(/([MLHVCZ])([^MLHVCZ]*)/g)) {
    const n = (args.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const r = (v) => Number(v.toFixed(2));
    if (cmd === "H") out.push(`H${r(tx + k * (n[0] - cx))}`);
    else if (cmd === "V") out.push(`V${r(ty + k * (n[0] - cy))}`);
    else if (cmd === "Z") out.push("Z");
    else out.push(cmd + n.map((v, i) => r(i % 2 === 0 ? tx + k * (v - cx) : ty + k * (v - cy))).join(" "));
  }
  return out.join("");
}

const icons = {
  // Flat pale porridge in a tan bowl (3/4 view): pale surface edged in stone, a spoon resting in it, three blueberries.
  "food-grains-oats": svg(
    path("M5 14.5C5 22.5 10 28.5 16 28.5C22 28.5 27 22.5 27 14.5Z", C.tan),
    ellipse(16, 14.5, 11, 4.2, C.cream, { stroke: C.stoneMid, "stroke-width": 1.5 }),
    line("M22.2 13.2L27 4.6", C.greyMid),
    ellipse(21.4, 14.4, 2.6, 1.5, C.silver, { stroke: C.greyMid, "stroke-width": 1.5, transform: "rotate(-45 21.4 14.4)" }),
    blob([[9.8, 14.6, 1.9], [13.8, 15.9, 1.9], [11.9, 12.4, 1.9]], C.blue),
  ),

  // Fried egg: pale white with a stone-grey edge, gold yolk.
  "food-eggs-egg": svg(
    edged(scalePath("M8.432 21.08C8.432 13.702 14.756 8.432 21.08 8.432C29.512 8.432 34.782 13.702 33.728 21.08C32.674 29.512 25.296 34.782 18.972 32.674C11.594 31.62 8.432 27.404 8.432 21.08Z", 0.98, 21.08, 21.08), "#FFFFFF", C.greyMid),
    circle(16, 16, 6.6, C.gold),
  ),

  // Avocado half: leaf-green skin, pale flesh, brown stone.
  "food-fruit-avocado": svg(
    path(scalePath("M21.08 4.216C27.404 4.216 31.62 12.648 31.62 21.08C31.62 29.512 27.404 37.944 21.08 37.944C14.756 37.944 10.54 29.512 10.54 21.08C10.54 12.648 14.756 4.216 21.08 4.216Z", 0.78, 21.08, 21.08), T.leafMid),
    path(scalePath("M21.08 8.432C25.296 8.432 28.458 14.756 28.458 21.08C28.458 27.404 25.296 33.728 21.08 33.728C16.864 33.728 13.702 27.404 13.702 21.08C13.702 14.756 16.864 8.432 21.08 8.432Z", 0.78, 21.08, 21.08), T.leafL),
    circle(16, 19.2, 4.4, T.brownMid),
  ),

  // Salmon slab: a plain coral oval with three vertical fat lines.
  "food-seafood-fish-steak": svg(
    ellipse(16, 16, 12.8, 9.6, C.coral),
    line("M10.8 10.4V21.6M16 8.2V23.8M21.2 10.4V21.6", C.coralMid),
  ),

  // Banana: a clear crescent, pointed at the left tip, with a brown stem stub at the right. Gold edge for the pale yellow.
  "food-fruit-banana": svg(
    edged("M4.6 20.6C6.6 28 17.6 28.6 23.4 22.2C27.6 17.6 28.6 11.8 26.4 8.4L22 9.8C22.4 14.4 20.4 17.8 16.2 19.4C12.4 20.8 8 20.2 4.6 20.6Z", T.yellow, T.goldMid),
    path("M22 9.8L22.6 4.4L26.2 5.2L26.4 8.4Z", T.brownMid),
    line("M8 23.4C13.4 25 19.6 22.8 23 16.4", T.goldMid),
  ),

  // Yogurt cup: pale paper cup with a stone edge, coral lid, a pink strawberry label.
  "food-dairy-yogurt-cup": svg(
    edged(scalePath("M7.038 10.948H24.242L22.287 26.588H8.993L7.038 10.948Z", 1.1, 15.64, 17.2), C.paper, C.stoneMid),
    rect(5.6, 5.4, 20.8, 5.4, 2.6, C.coral),
    circle(16, 18.2, 3.6, T.pink),
  ),

  // Orange slice: orange rind, pale flesh, four segment lines through the centre.
  "food-fruit-citrus-orange": svg(
    circle(16, 16, 12.5, T.orange),
    circle(16, 16, 10, T.orangeL),
    line("M16 6V26M6 16H26M8.9 8.9L23.1 23.1M23.1 8.9L8.9 23.1", T.orangeMid),
  ),

  // Blueberries: three round berries with dark crowns.
  "food-fruit-berries-blue": svg(
    circle(10, 18.6, 5.9, C.blue),
    circle(22, 18.6, 5.9, C.blue),
    circle(16, 11.4, 5.9, C.blueL),
    blob([[10, 18.6, 1.4], [22, 18.6, 1.4], [16, 11.4, 1.4]], T.blueD),
  ),
};

writeIcons(icons);
