// Batch 2, cluster dairy-cheese-pantry: 10 icons.
// Usage: node qa/food-icons-batch2/draw-dairy-cheese-pantry.mjs
import { C, svg, path, circle, ellipse, rect, line, edged, group, rot, blob, writeIcons, W, f } from "./lib.mjs";

// Local extras (genuine food colours): milk white, butter yellow, cheese yellow, honey amber.
const X = {
  milk: "#FBFBF8", milkBlue: "#DDE8F0",
  butter: "#FFD75E", butterL: "#FFEEA6", butterD: "#F0B83A",
  cheese: "#F5B02E", cheeseL: "#FFCB52", cheeseD: "#D98A1E",
  honey: "#F2A81D", honeyD: "#C8780F",
};

/** A blob (compound circles) that also carries the detail edge. */
const blobE = (circles, fill, stroke) =>
  path(circles.map(([cx, cy, r]) => `M${f(cx - r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx + r)} ${f(cy)} A${r} ${r} 0 1 0 ${f(cx - r)} ${f(cy)} Z`).join(" "), fill, { stroke, "stroke-width": W, "stroke-linejoin": "round" });

const icons = {
  // Glass of milk, 3/4 view: tapered glass, oval milk surface, a slosh line.
  "food-dairy-milk-glass": svg(
    edged("M7 8.5L9.3 26C9.4 27.2 10.4 28 11.6 28H20.4C21.6 28 22.6 27.2 22.7 26L25 8.5Z", X.milk, C.slate),
    ellipse(16, 8.5, 9, 3, X.milkBlue, { stroke: C.slate, "stroke-width": W }),
    line("M12 14.5C11.8 18 12.2 21.5 12.8 24", X.milkBlue),
  ),

  // Cream: a small pitcher with a spout and a handle, a thin blue stripe.
  "food-dairy-cream-pot": svg(
    line("M22.5 12.5C28 12 28.6 21 22 22.5", C.stoneMid),
    edged("M7 6.5L11 10.5C10.2 13 8.5 16 8.5 20C8.5 24.5 10.5 27.5 13 27.5H20C22.5 27.5 24.5 24.5 24.5 20C24.5 16 22.8 13 22 10.5V9H11Z", C.cream, C.stoneMid),
    ellipse(16.5, 9.8, 5.5, 1.6, "#F7E3B0", { stroke: C.stoneMid, "stroke-width": W }),
    line("M9.4 19.2C13 20.4 19.6 20.4 23.6 19.2", C.blueD),
  ),

  // Butter: a stick (3/4 view) with a cut pat lying in front of it.
  "food-dairy-butter": svg(
    edged("M3.5 13L7.5 8.5H25L21 13Z", X.butterL, C.brownMid),
    edged("M3.5 13H21V19.5H3.5Z", X.butter, C.brownMid),
    edged("M21 13L25 8.5V15L21 19.5Z", X.butterD, C.brownMid),
    edged("M9 24.5L11.8 21.4H27L24.2 24.5Z", X.butterL, C.brownMid),
    edged("M9 24.5H24.2V27.4H9Z", X.butter, C.brownMid),
  ),

  // Plant milk: a gable-top carton, green, with a leaf on a cream label.
  "food-dairy-plant-milk": svg(
    path("M7 12.5L11.5 6H20.5L25 12.5Z", C.leafMid, { stroke: C.leafMid, "stroke-width": W, "stroke-linejoin": "round" }),
    path("M7 12.5H25V26.5C25 27.4 24.4 28 23.5 28H8.5C7.6 28 7 27.4 7 26.5Z", C.lime),
    rect(10.2, 15.6, 11.6, 9.6, 2.4, C.cream),
    path("M16 24.2C13 21.8 13.6 17.8 17.2 17.2C19.2 17.4 19.8 21 16 24.2Z", C.leafMid),
    line("M16 24.2V20.4", C.cream),
  ),

  // Hard cheese: a triangular wedge with holes, 3/4 view (rind face and slanted top).
  "food-cheese-cheese-hard": svg(
    edged("M3.5 16.2L26.5 6.6C27.6 6.2 28.6 7.2 28.4 8.4L26.8 21.6L3.5 17.6Z", X.cheeseL, C.brownMid),
    edged("M3.5 16.2V24.4C3.5 25.2 4.1 25.8 4.9 25.8H25.6C26.4 25.8 27 25.2 27 24.4V21.6L3.5 17.6Z", X.cheese, C.brownMid),
    blob([[8.5, 21.6, 1.7], [15.5, 22.8, 1.3], [20.5, 21.4, 1.9], [12.5, 18.2, 0.8]], X.cheeseD),
    blob([[17, 13, 1.1], [22.6, 11.4, 1.1]], X.cheese),
  ),

  // Soft cheese: a round wheel with a wedge cut out, rind and a yellow cut face.
  "food-cheese-cheese-soft": svg(
    edged("M4 15C4 12 9 9 16 9C23 9 28 12 28 15V21.5C28 25 23 27.5 16 27.5C9 27.5 4 25 4 21.5Z", "#F0DDA8", C.brownMid),
    ellipse(16, 15, 12, 5.8, C.cream, { stroke: C.brownMid, "stroke-width": W }),
    path("M16 15L22.4 19.6L27.6 17.6Z", X.butter),
    line("M16 15L22.4 19.6M16 15L27.6 17.6", C.brownMid),
    path("M22.4 19.6L27.6 17.6V21.6C27.6 23.4 25.6 24.8 22.4 25.6Z", X.butterD, { stroke: C.brownMid, "stroke-width": W, "stroke-linejoin": "round" }),
  ),

  // Fresh cheese: a coral bowl heaped with a scalloped mound of white curds.
  "food-cheese-cheese-fresh": svg(
    path("M5 16C5 22.5 10 27.5 16 27.5C22 27.5 27 22.5 27 16Z", C.coral),
    ellipse(16, 16, 11, 3.8, C.coralL, { stroke: C.coralMid, "stroke-width": W }),
    edged("M6.6 16.2C5.4 12.6 7.6 10.2 10.4 10.4C10.6 7.4 13.6 5.6 16.4 6.4C19.4 5.2 22.4 7 22.4 10.2C25.4 10.4 27 13.4 25.4 16.2C22 19.2 10 19.2 6.6 16.2Z", X.milk, C.stoneMid),
    line("M12 13.4H12.6M17 11.2H17.6M21 14.2H21.6M15.4 16H16", C.stoneMid),
  ),

  // Processed slices: two squares, the front one with a folded corner.
  "food-cheese-cheese-slice": svg(
    rect(4, 5.5, 19, 19, 2.6, X.cheeseD, { transform: rot(-9, 13.5, 15) }),
    group(rot(5, 18, 18),
      path("M10.5 8.5H20.5L27.5 15.5V25C27.5 26.4 26.4 27.5 25 27.5H10.5C9.4 27.5 8.5 26.6 8.5 25.5V10.5C8.5 9.4 9.4 8.5 10.5 8.5Z", X.cheese),
      edged("M20.5 8.5L27.5 15.5H22.5C21.4 15.5 20.5 14.6 20.5 13.5Z", X.cheeseL, C.brownMid),
      blob([[13, 15, 1.3], [16, 22.6, 1.1], [22, 21.6, 1.5]], X.cheeseD),
    ),
  ),

  // Herbs and spices: a lidded jar of spice with a leaf on the label.
  "food-condiments-herb-spice": svg(
    rect(9, 3.5, 14, 5.6, 2.2, C.leafMid),
    edged("M8.5 11.2C8.5 9.8 9.6 9 11 9H21C22.4 9 23.5 9.8 23.5 11.2V26C23.5 27.2 22.6 28.2 21.4 28.2H10.6C9.4 28.2 8.5 27.2 8.5 26Z", C.paper, C.stoneMid),
    path("M9.2 17.5H22.8V26C22.8 26.9 22.2 27.5 21.4 27.5H10.6C9.8 27.5 9.2 26.9 9.2 26Z", C.brownMid),
    rect(11.2, 14.2, 9.6, 9.6, 2.2, C.cream),
    path("M16 22.6C13.2 20.4 13.8 16.8 17 16.2C19 16.4 19.4 19.8 16 22.6Z", C.leafMid),
  ),

  // Honey jar (3/4 view) with a dipper standing beside it.
  "food-sweets-honey-syrup": svg(
    edged("M3.5 12.5C3.5 11 4.9 10.2 6.5 10.2H17.5C19.1 10.2 20.5 11 20.5 12.5V25C20.5 26.8 19.3 28 17.5 28H6.5C4.7 28 3.5 26.8 3.5 25Z", X.honey, X.honeyD),
    ellipse(12, 10.4, 8.5, 2.6, C.tan, { stroke: C.brownMid, "stroke-width": W }),
    rect(7, 15.8, 10, 8.2, 2.4, C.cream),
    path("M12 22.4C9.6 20.6 10 17.6 12 17.2C14 17.6 14.4 20.6 12 22.4Z", X.honey),
    group(rot(-14, 26, 16),
      rect(25, 2.5, 2, 14, 1, C.brownMid),
      rect(22.6, 14.5, 6.8, 11.5, 3.2, C.tanD, { stroke: C.brownMid, "stroke-width": W }),
      line("M24 19.2H28M24 22H28", C.brownMid),
    ),
  ),
};

writeIcons(icons);
