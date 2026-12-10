// Batch 2, cluster grains-asian-snacks: rice-bowl, flatbread, pancake, croissant, pasta-long, pasta-short,
// noodle-bowl, sushi, dumpling, chips, popcorn, granola-bar.
// Usage: node qa/food-icons-batch2/draw-grains-asian-snacks.mjs
import { C, svg, path, circle, ellipse, rect, line, edged, group, rot, writeIcons, f, W } from "./lib.mjs";

// Local colours (all reuse batch 1 hues unless noted).
const K = {
  crust: "#E0A055", crustD: "#A9692F", // bread crust (batch 1)
  pasta: "#E3B65A",                    // grain-bowl gold (batch 1)
  caramel: "#E8A93A", caramelD: "#A9561E", // caramel (batch 1)
  foil: "#F2C94C",
  chip: "#F0BE4A",                      // NEW hue: potato-chip gold (base)
  chipMid: "#96602F",
};

/** A wavy-edged ellipse (ruffled chip) as one closed path. */
const ruffle = (cx, cy, rx, ry, n, amp, deg = 0) => {
  const pts = [];
  const N = 72;
  const a = (deg * Math.PI) / 180;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2;
    const k = 1 + amp * Math.sin(n * t);
    const x = rx * k * Math.cos(t), y = ry * k * Math.sin(t);
    pts.push([cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);
  }
  return "M" + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L") + "Z";
};

// Popcorn box stripes: linear interpolation along a tapered box.
const boxX = (side, y) => (side === 0 ? 7 + 2 * ((y - 15) / 13) : 25 - 2 * ((y - 15) / 13));
const boxStripe = (f0, f1) => {
  const at = (fr, y) => f(boxX(0, y) + (boxX(1, y) - boxX(0, y)) * fr);
  return `M${at(f0, 15)} 15L${at(f1, 15)} 15L${at(f1, 28)} 28L${at(f0, 28)} 28Z`;
};

const ICONS = {
  // Red rice bowl, 3/4 view, with a white rice dome above the rim.
  "food-grains-rice-bowl": svg(
    path("M4.5 15C4.5 22.5 9.5 27.5 16 27.5C22.5 27.5 27.5 22.5 27.5 15Z", C.red),
    ellipse(16, 15, 11.5, 4, C.redL),
    path("M7 15C7 8 11 5.5 16 5.5C21 5.5 25 8 25 15C25 17.4 21 18.8 16 18.8C11 18.8 7 17.4 7 15Z", C.cream, { stroke: C.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    line("M11.5 10.5L12.8 11.4M16.5 8.6L17.4 9.8M19.8 12.2L21 12.8M13.6 14.6L14.9 15.2M18 15.6L19.2 15.2", C.stoneMid),
  ),

  // Flatbread: two round tortillas / rotis, one behind the other, with charred streaks.
  "food-grains-flatbread": svg(
    ellipse(14.4, 13.2, 11.4, 9, C.tanD, { transform: rot(-14, 14.4, 13.2) }),
    ellipse(17.6, 18.8, 11.6, 9, "#EBC585", { transform: rot(8, 17.6, 18.8), stroke: C.brownMid, "stroke-width": W }),
    line("M11 21.2L14.4 17.2M16.6 24.2L21.2 18.4M18.4 15.6L22 12.2", C.brownMid),
    circle(11.2, 15.8, 1.1, C.brownMid),
  ),

  // Three pancakes in a stack, syrup, butter pat.
  "food-grains-pancake": svg(
    rect(5, 21.2, 22, 6, 3, C.tanD),
    rect(5, 16.4, 22, 6, 3, C.tan),
    rect(5, 11.6, 22, 6, 3, C.tanD),
    ellipse(16, 12.8, 11, 3.8, "#E6B873"),
    path("M8.6 12.6C8.6 10.6 11.8 9.6 16 9.6C20.2 9.6 23.4 10.6 23.4 12.6C23.4 14 22 14.6 21 14.4V17.8C21 19.2 18.8 19.2 18.8 17.8V15.2C17.8 15.4 14.2 15.4 13 15.2V16.6C13 17.8 10.8 17.8 10.8 16.6V14.4C9.4 14.2 8.6 13.6 8.6 12.6Z", K.caramelD),
    rect(13.4, 6.4, 5.2, 4, 1, C.gold, { transform: rot(-8, 16, 8.4) }),
  ),

  // Croissant: five fat segments along a crescent.
  "food-grains-croissant": svg(
    ellipse(5.4, 21, 3.6, 4.8, K.crustD, { transform: rot(22, 5.4, 21) }),
    ellipse(26.6, 21, 3.6, 4.8, K.crustD, { transform: rot(-22, 26.6, 21) }),
    ellipse(9.4, 15.6, 5.8, 7.4, K.crust, { transform: rot(38, 9.4, 15.6) }),
    ellipse(22.6, 15.6, 5.8, 7.4, K.crust, { transform: rot(-38, 22.6, 15.6) }),
    ellipse(16, 13.4, 6.4, 8.6, "#EDB468"),
    line("M11.6 7.4C10.2 11 10.4 15 12.2 18.4M20.4 7.4C21.8 11 21.6 15 19.8 18.4", K.crustD),
  ),

  // Long pasta: a twirled nest of strands on a plate with tomato sauce and a basil leaf.
  "food-pasta-pasta-long": svg(
    ellipse(16, 21, 13.5, 7, C.paper, { stroke: C.stoneMid, "stroke-width": W }),
    path("M16 6.4C23 6.4 27 10 27 14.6C27 19 23 22 16 22C9 22 5 19 5 14.6C5 10 9 6.4 16 6.4Z", K.pasta, { stroke: C.brownMid, "stroke-width": W, "stroke-linejoin": "round" }),
    line("M16.4 14C18 14.2 18 16.4 16 16.6C13.4 16.8 12 14.4 13 12C14.2 9.2 18.4 9 20.6 11.4C22.6 13.6 22 17.4 19 19.2M9.4 15.6C9.6 18 11.6 19.6 14 20", C.brownMid),
    circle(16, 11.6, 3, C.tomato),
    path("M17.6 9.2C19.4 7 22.2 7.2 22.8 9C21.2 10.8 19 10.6 17.6 9.2Z", C.leafMid),
  ),

  // Short pasta: two penne tubes with open slanted ends.
  "food-pasta-pasta-short": svg(
    group("translate(14 9) rotate(-20)",
      path("M-10 -4.2L5.6 -4.2L9.6 4.2L-6 4.2Z", K.pasta, { stroke: C.brownMid, "stroke-width": W, "stroke-linejoin": "round" }),
      ellipse(7.8, 0, 1.9, 4.3, C.tanD, { transform: rot(-27, 7.8, 0), stroke: C.brownMid, "stroke-width": W }),
      line("M-4.6 -2.4L-3 2.4M-0.6 -2.4L1 2.4", C.brownMid)),
    group("translate(17 22.6) rotate(14)",
      path("M-10 -4.2L5.6 -4.2L9.6 4.2L-6 4.2Z", K.pasta, { stroke: C.brownMid, "stroke-width": W, "stroke-linejoin": "round" }),
      ellipse(7.8, 0, 1.9, 4.3, C.tanD, { transform: rot(-27, 7.8, 0), stroke: C.brownMid, "stroke-width": W }),
      line("M-4.6 -2.4L-3 2.4M-0.6 -2.4L1 2.4", C.brownMid)),
  ),

  // Noodle bowl: blue bowl, amber broth, noodle mound, chopsticks, soft egg.
  "food-pasta-noodle-bowl": svg(
    path("M4.5 15C4.5 22.5 9.5 27.5 16 27.5C22.5 27.5 27.5 22.5 27.5 15Z", C.blue),
    ellipse(16, 15, 11.5, 4, K.caramel),
    path("M8 15C8 8.6 11.4 6 16 6C20.6 6 24 8.6 24 15C24 17 20.6 18.2 16 18.2C11.4 18.2 8 17 8 15Z", C.tanL, { stroke: C.brownMid, "stroke-width": W, "stroke-linejoin": "round" }),
    line("M11 11.4C12.4 10 13.8 12.6 15.2 11.2C16.6 9.8 18 12.4 19.4 11M10.4 14.6C11.8 13.2 13.2 15.8 14.6 14.4C16 13 17.4 15.6 18.8 14.2C19.8 13.4 20.8 14 21.6 14", C.brownMid),
    line("M19 8.4L27 2.4M21.4 10L28.4 5", C.brownMid),
  ),

  // Nigiri, front view: pale rice block with a salmon slab draped over it.
  "food-sushi-sushi": svg(
    rect(4.5, 14.5, 23, 12, 5.5, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    path("M3.5 14.8C3.5 10.4 9.5 8.6 16 8.6C22.5 8.6 28.5 10.4 28.5 14.8C28.5 18 26.4 18.6 24.6 17.6C20.6 15.6 11.4 15.6 7.4 17.6C5.6 18.6 3.5 18 3.5 14.8Z", C.coral),
    line("M10 10.6L11.6 14.6M16 9.8V14.2M22 10.6L20.4 14.6", C.coralL),
  ),

  // Dumpling: a half-moon with a crimped, pleated top edge.
  "food-sushi-dumpling": svg(group(rot(-8),
    path("M3.5 18.4C5 23.4 10 27 16 27C22 27 27 23.4 28.5 18.4C28.6 16.2 28 14.6 26.6 13A2.3 2.3 0 0 0 22.4 11.8A2.3 2.3 0 0 0 18.2 11.2A2.3 2.3 0 0 0 13.8 11.2A2.3 2.3 0 0 0 9.6 11.8A2.3 2.3 0 0 0 5.4 13C4 14.6 3.4 16.2 3.5 18.4Z", C.cream, { stroke: C.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    line("M22.4 11.8L21 15M18.2 11.2L17.6 14.6M13.8 11.2L14.4 14.6M9.6 11.8L11 15", C.stoneMid),
  )),

  // Chips: two ruffled potato chips, one overlapping the other.
  "food-snacks-chips": svg(
    path(ruffle(12.6, 12, 9.6, 7.2, 7, 0.07, 24), "#E3A93A"),
    path(ruffle(18.8, 19.6, 10.6, 7.6, 7, 0.07, -14), K.chip),
    line("M9.4 10.6C11 8.8 12.8 11 14.6 9.4M8.6 14.2C10.4 12.6 12.2 14.6 14 13", K.chipMid),
    line("M11.6 20.8C13.4 18.8 15.4 21.4 17.6 19.4C19.6 17.6 21.6 20 24 18M13.6 24.2C15.2 22.8 17 24.8 19 23.2C20.6 21.8 22 23.2 23.4 22.2", K.chipMid),
  ),

  // Popcorn in a red-and-white striped box.
  "food-snacks-popcorn": svg(
    path("M7 15L25 15L23 28L9 28Z", C.red, { stroke: C.red, "stroke-width": W, "stroke-linejoin": "round" }),
    path(`${boxStripe(0.2, 0.4)} ${boxStripe(0.6, 0.8)}`, C.cream),
    circle(10.5, 11.8, 3.8, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    circle(21.5, 11.6, 3.8, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    circle(16, 8.4, 4.2, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    circle(15.6, 12.8, 3.6, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
  ),

  // Granola bar half out of a green wrapper, oat chunks and a chocolate drizzle.
  "food-snacks-granola-bar": svg(group(rot(-24),
    rect(12, 9.6, 17.5, 12.8, 3, C.tan),
    path("M16 12.6A1.8 1.4 0 1 0 19.6 12.6A1.8 1.4 0 1 0 16 12.6ZM22 18.8A1.8 1.4 0 1 0 25.6 18.8A1.8 1.4 0 1 0 22 18.8ZM16.6 18A1.6 1.3 0 1 0 19.8 18A1.6 1.3 0 1 0 16.6 18ZM23.4 12.4A1.5 1.2 0 1 0 26.4 12.4A1.5 1.2 0 1 0 23.4 12.4Z", C.tanL),
    line("M17 15.8L19.6 14.6L21.4 16.4L24 15L26.4 16.2", C.choc),
    path("M4.8 9.6L16 9.6L14.4 11.4L16 13.2L14.4 15L16 16.8L14.4 18.6L16 20.4L16 22.4L4.8 22.4L3 20.6L4.8 19L3 17.4L4.8 15.8L3 14.2L4.8 12.6L3 11Z", C.leafMid),
    line("M7.6 13.6V18.4", C.leafL),
  )),
};

writeIcons(ICONS);
