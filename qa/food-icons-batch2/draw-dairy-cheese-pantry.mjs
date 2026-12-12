// Batch 2, cluster dairy-cheese-pantry: 10 icons.
// Usage: node qa/food-icons-batch2/draw-dairy-cheese-pantry.mjs
// Colours come straight from the shared palette (palette.mjs). Rules in this file:
//  - a body outline only on PALE bodies (milk, cream, mozzarella, glass jars, the white carton);
//  - non-pale foods (butter, cheeses, honey) take a darker fill tone on the sides instead of an edge;
//  - cream labels only on jars; the carton has its leaf painted straight on it;
//  - no upper-left highlight arcs.
import { C, svg, path, circle, ellipse, rect, line, edged, group, rot, writeIcons, W, f } from "./lib.mjs";

// Palette names used here.
const P = {
  white: "#FFFFFF", cream: "#FFF3DC", glass: "#E8F0F4", slate: "#5E6F7A", stone: "#8C7A62",
  yellow: "#FFD54A", yellowL: "#FFF0B0", gold: "#FFB020", goldD: "#D98A1E", orangeMid: "#C2531E",
  goldMid: "#8A6A00", brownMid: "#96602F", tan: "#D9A15B", tanD: "#C98A4B", tanL: "#F0D9A0",
  leafMid: "#3F8F2E", lime: "#8CC63F", blueD: "#2B3B9A",
};

/** Several circles or ellipses as one compound path (holes in a cheese). */
const holes = (list, fill) =>
  path(list.map(([cx, cy, rx, ry = rx]) => `M${f(cx - rx)} ${f(cy)} A${rx} ${ry} 0 1 0 ${f(cx + rx)} ${f(cy)} A${rx} ${ry} 0 1 0 ${f(cx - rx)} ${f(cy)} Z`).join(" "), fill);

const icons = {
  // Glass of milk, 3/4 view: tapered glass, oval milk surface. Pale body, so it keeps the slate edge.
  "food-dairy-milk-glass": svg(
    edged("M7 8.5L9.3 26C9.4 27.2 10.4 28 11.6 28H20.4C21.6 28 22.6 27.2 22.7 26L25 8.5Z", P.white, P.slate),
    ellipse(16, 8.5, 9, 3, P.glass, { stroke: P.slate, "stroke-width": W }),
  ),

  // Cream: a small pitcher with a spout and a handle, a thin blue stripe. Pale, so it keeps its stone edge.
  "food-dairy-cream-pot": svg(
    line("M22.5 12.5C28 12 28.6 21 22 22.5", P.stone),
    edged("M7 6.5L11 10.5C10.2 13 8.5 16 8.5 20C8.5 24.5 10.5 27.5 13 27.5H20C22.5 27.5 24.5 24.5 24.5 20C24.5 16 22.8 13 22 10.5V9H11Z", P.cream, P.stone),
    ellipse(16.5, 9.8, 5.5, 1.6, P.yellowL, { stroke: P.stone, "stroke-width": W }),
    line("M9.4 19.2C13 20.4 19.6 20.4 23.6 19.2", P.blueD),
  ),

  // Butter: a stick (3/4 view) with a cut pat in front. No outlines: light top, gold front, darker end.
  "food-dairy-butter": svg(
    path("M3.5 13L7.5 8.5H25L21 13Z", P.yellow),
    path("M3.5 13H21V19.5H3.5Z", P.gold),
    path("M21 13L25 8.5V15L21 19.5Z", P.goldD),
    path("M9 24.5L11.8 21.4H27L24.2 24.5Z", P.yellow),
    path("M9 24.5H24.2V27.4H9Z", P.gold),
    line("M16.5 14.8V18", P.goldMid),
  ),

  // Plant milk: a gable-top carton with a green top band and the leaf painted straight on the carton.
  "food-dairy-plant-milk": svg(
    path("M7 12.5L11.5 6H20.5L25 12.5Z", P.leafMid, { stroke: P.leafMid, "stroke-width": W, "stroke-linejoin": "round" }),
    edged("M7 12.5H25V26.5C25 27.4 24.4 28 23.5 28H8.5C7.6 28 7 27.4 7 26.5Z", P.white, P.stone),
    path("M16 25.4C11.6 22.6 12.2 16.6 18 15.6C21.6 16.4 21.4 22.2 16 25.4Z", P.leafMid),
    line("M16 25.4V20", P.white),
  ),

  // Hard cheese: a wedge, 3/4 view. Gold slanted top, a darker rind face, dark holes, no outline.
  "food-cheese-cheese-hard": svg(
    path("M3.5 16.2L26.5 6.6C27.6 6.2 28.6 7.2 28.4 8.4L26.8 21.6L3.5 17.6Z", P.gold),
    path("M3.5 16.2V24.4C3.5 25.2 4.1 25.8 4.9 25.8H25.6C26.4 25.8 27 25.2 27 24.4V21.6L3.5 17.6Z", P.goldD),
    holes([[8.5, 21.6, 1.7], [15.5, 22.8, 1.3], [20.5, 21.4, 1.9], [12.5, 18.2, 0.8]], P.orangeMid),
    holes([[17, 13, 1.1], [22.6, 11.4, 1.1]], P.goldD),
  ),

  // Soft cheese: a round wheel with a wedge cut out. The tan rind rings a pale top; no outline.
  "food-cheese-cheese-soft": svg(
    path("M4 15C4 12 9 9 16 9C23 9 28 12 28 15V21.5C28 25 23 27.5 16 27.5C9 27.5 4 25 4 21.5Z", P.tan),
    ellipse(16, 14.8, 10.6, 4.6, P.tanL),
    path("M16 14.8L22.4 19L27 17.4C27.4 15.8 25.8 14.6 23.6 13.6Z", P.yellow),
    path("M22.4 19L27.6 17.4V21.6C27.6 23.4 25.6 24.8 22.4 25.6Z", P.goldD),
    line("M16 14.8L22.4 19L27.4 17.2", P.brownMid),
  ),

  // Fresh cheese: a mozzarella ball (cream, stone edge) with one slice cut off leaning against it, and a basil leaf.
  "food-cheese-cheese-fresh": svg(
    circle(12.4, 13.4, 10, P.cream, { stroke: P.stone, "stroke-width": W }),
    group(rot(22, 23, 19.6),
      ellipse(25.2, 19.6, 3.6, 7.4, P.cream, { stroke: P.stone, "stroke-width": W }),
      ellipse(22.4, 19.6, 3.6, 7.4, P.white, { stroke: P.stone, "stroke-width": W }),
    ),
    path("M4 27.6C3 21.6 8 18.6 14 20C14.4 25.8 10 29.2 4 27.6Z", P.leafMid),
    line("M5.6 26.2C8 24 10.6 22.4 12.6 21.4", P.cream),
  ),

  // Processed slice: a 3/4 slab with a darker front edge, three holes and a bite out of the right corner.
  "food-cheese-cheese-slice": svg(
    path("M16 5.5L25.6 9.9A3.2 3.2 0 0 0 25.6 16L16 20.3L3 14.3Z", P.gold),
    path("M3 14.3L16 20.3V25L3 19Z", P.goldD),
    path("M16 20.3L25.6 16V20.4L16 25Z", P.goldD),
    holes([[12, 11.6, 1.8, 1.2], [18.4, 14.2, 1.4, 0.9], [9.6, 15.6, 1.1, 0.7]], P.orangeMid),
  ),

  // Herbs and spices: a glass jar with a green lid, spice at the bottom and a leaf painted on the glass (no label).
  "food-condiments-herb-spice": svg(
    rect(9, 3.5, 14, 5.6, 2.2, P.leafMid),
    edged("M8.5 11.2C8.5 9.8 9.6 9 11 9H21C22.4 9 23.5 9.8 23.5 11.2V26C23.5 27.2 22.6 28.2 21.4 28.2H10.6C9.4 28.2 8.5 27.2 8.5 26Z", P.glass, P.stone),
    path("M9.2 21H22.8V26C22.8 26.9 22.2 27.5 21.4 27.5H10.6C9.8 27.5 9.2 26.9 9.2 26Z", P.brownMid),
    path("M16 19.4C11.8 16.6 12.4 11.8 17.4 11.4C20.6 12.4 20 16.6 16 19.4Z", P.leafMid),
    line("M16 19.4V15.2", P.glass),
  ),

  // Honey jar with a cream label carrying a honeycomb hexagon, a dipper standing beside it.
  "food-sweets-honey-syrup": svg(
    path("M3.5 12.5C3.5 11 4.9 10.2 6.5 10.2H17.5C19.1 10.2 20.5 11 20.5 12.5V25C20.5 26.8 19.3 28 17.5 28H6.5C4.7 28 3.5 26.8 3.5 25Z", P.goldD),
    rect(4.5, 6.4, 14, 4.6, 1.6, P.brownMid),
    rect(5.6, 14.4, 11.8, 9.6, 2, P.cream),
    path("M11.5 15.8L14.2 17.4V20.6L11.5 22.2L8.8 20.6V17.4Z", P.goldD),
    line("M26 3.5V14.5", P.brownMid),
    rect(22.6, 14.2, 6.8, 11.6, 3.2, P.tan),
    line("M24.4 18.8H27.6M24.4 21.6H27.6", P.brownMid),
  ),
};

writeIcons(icons);
