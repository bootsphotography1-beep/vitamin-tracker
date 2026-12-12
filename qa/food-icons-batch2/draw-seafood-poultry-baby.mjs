// Batch 2, cluster seafood-poultry-baby: fish-small, shrimp, crab-lobster, shellfish,
// chicken-breast, duck-goose, bacon, baby-food, formula.
// Usage: node qa/food-icons-batch2/draw-seafood-poultry-baby.mjs
// Every icon goes through fit(): the geometry is rescaled (never the 1.5 stroke) and centred inside the 3..29 live area.
// Rules: only palette colours; a body outline only on a pale body (glass, cream); no highlight arcs.
import { PALETTE, svg, path, circle, ellipse, rect, line, edged, blob, group, rot, f, writeIcons } from "./lib.mjs";
import { iconBounds } from "./svg-bounds.mjs";

const K = { ...PALETTE.neutral, ...PALETTE.red, ...PALETTE.pink, ...PALETTE.brown, ...PALETTE.gold, ...PALETTE.green, ...PALETTE.blue };

// ---- fit: rescale an icon's geometry (never its 1.5 stroke) and centre it so the visual box lands inside 3..29 ----
const xfD = (d, s, tx, ty) => {
  const tk = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let out = "", cmd = "", i = 0;
  while (i < tk.length) {
    if (/[A-Za-z]/.test(tk[i])) { cmd = tk[i++]; out += cmd; if (cmd === "Z") continue; }
    if (cmd === "Z") continue;
    if (cmd === "H") out += f(Number(tk[i++]) * s + tx) + " ";
    else if (cmd === "V") out += f(Number(tk[i++]) * s + ty) + " ";
    else if (cmd === "A") { const [rx, ry, rot, la, sw, x, y] = tk.slice(i, i + 7).map(Number); i += 7; out += `${f(rx * s)} ${f(ry * s)} ${rot} ${la} ${sw} ${f(x * s + tx)} ${f(y * s + ty)} `; }
    else { const pairs = { M: 2, L: 2, C: 6, S: 4, Q: 4, T: 2 }[cmd]; for (let k = 0; k < pairs; k += 2) out += `${f(Number(tk[i + k]) * s + tx)} ${f(Number(tk[i + k + 1]) * s + ty)} `; i += pairs; }
  }
  return out.replace(/ ([A-Z])/g, "$1").trim();
};
const xf = (body, s, tx, ty) => body.replace(/(?<=\s)(d|cx|cy|r|rx|ry|x|y|width|height)="([^"]*)"/g, (_, k, v) => {
  if (k === "d") return `d="${xfD(v, s, tx, ty)}"`;
  const n = Number(v);
  return `${k}="${f(k === "cx" || k === "x" ? n * s + tx : k === "cy" || k === "y" ? n * s + ty : n * s)}"`;
});
const fit = (...shapes) => {
  const body = shapes.join("\n");
  const sized = (s) => iconBounds(xf(body, s, 0, 0));
  let s = 1;
  for (; s > 0.5; s -= 0.005) { const b = sized(s); if (b.maxX - b.minX <= 25.95 && b.maxY - b.minY <= 25.95) break; }
  const b = sized(s), dx = 16 - (b.minX + b.maxX) / 2, dy = 16 - (b.minY + b.maxY) / 2;
  if (body.includes("<g")) return `<g transform="translate(${f(dx)} ${f(dy)})">${xf(body, s, 0, 0)}</g>`;
  return xf(body, s, dx, dy);
};

// A closed smooth loop through points (Catmull-Rom as cubics).
const smooth = (pts) => {
  const n = pts.length;
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
};

// Wavy rasher: a band whose top and bottom edges follow the same wave (extrema every "step"), plus stripes along the wave.
const wavePts = (x0, step, n, y, amp, flip) => Array.from({ length: n + 1 }, (_, i) => [x0 + i * step, y + ((i + flip) % 2 ? amp : -amp)]);
const curve = (pts) => pts.slice(1).map((p, i) => { const a = pts[i], h = (p[0] - a[0]) / 2; return `C${f(a[0] + h)} ${f(a[1])} ${f(p[0] - h)} ${f(p[1])} ${f(p[0])} ${f(p[1])}`; }).join("");
const rasher = (x0, y, thick, flip, stripes, step = 4.2, n = 6, amp = 1.7) => {
  const top = wavePts(x0, step, n, y, amp, flip), bot = top.map(([x, yy]) => [x, yy + thick]);
  const band = `M${f(top[0][0])} ${f(top[0][1])}${curve(top)}L${f(bot[n][0])} ${f(bot[n][1])}${curve([...bot].reverse())}Z`;
  const inset = (off) => { const p = wavePts(x0, step, n, y + off, amp, flip); p[0] = [p[0][0] + 1.2, p[0][1]]; p[n] = [p[n][0] - 1.2, p[n][1]]; return `M${f(p[0][0])} ${f(p[0][1])}${curve(p)}`; };
  return [path(band, K.red), ...stripes.map(([off, col]) => line(inset(off), col))];
};

// Curled shrimp: a crescent body (thick at the head, thin at the tail) with a round head and a rounded three-lobe tail fan.
const shrimp = () => {
  const cx = 16, cy = 16, R = 7.8, a0 = 205, a1 = 445;
  const at = (a, r) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const thick = (a) => 9.2 - ((a - a0) / (a1 - a0)) * 3.6;
  const outer = [], inner = [];
  for (let i = 0; i <= 10; i++) { const a = a0 + ((a1 - a0) * i) / 10; outer.push(at(a, R + thick(a) / 2)); inner.push(at(a, R - thick(a) / 2)); }
  const body = smooth([...outer, ...inner.reverse()]);
  const head = at(a0 + 4, R), tail = at(a1, R);
  const tg = [-Math.sin((a1 * Math.PI) / 180), Math.cos((a1 * Math.PI) / 180)], nm = [-tg[1], tg[0]];
  const lobe = (fwd, side) => [tail[0] + tg[0] * fwd + nm[0] * side, tail[1] + tg[1] * fwd + nm[1] * side];
  const fan = [[...lobe(1.8, -2.6), 2.7], [...lobe(3.2, 0), 3], [...lobe(1.8, 2.6), 2.7]];
  const seg = [255, 305, 355, 405].map((a) => { const [x1, y1] = at(a, R - 1.4), [x2, y2] = at(a, R + 1.4); return `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`; }).join("");
  const ant = at(a0 - 6, R + 4.2);
  return [
    blob(fan, K.redMid),
    path(body, K.coral),
    circle(head[0], head[1], 5.2, K.coral),
    line(seg, K.redMid),
    line(`M${f(ant[0])} ${f(ant[1])}C${f(ant[0] - 1)} ${f(ant[1] - 3)} ${f(ant[0] + 2)} ${f(ant[1] - 5.6)} ${f(ant[0] + 5.6)} ${f(ant[1] - 6)}`, K.redMid),
    circle(head[0] - 1.3, head[1] - 0.6, 1.2, K.cream),
  ];
};

writeIcons({
  // Slim silver fish, head left, forked tail, dark back, cream belly, eye dot.
  "food-seafood-fish-small": svg(fit(
    path("M13.6 11.4L16.6 7.2L20.4 12.2Z", K.slate),
    path("M3 16.5C5.5 12.2 11 10.5 16 11C20 11.4 22.6 13.6 24.5 16C22.6 18.6 20 20.8 16 21.2C11 21.6 5.5 20.6 3 16.5Z", K.silver),
    path("M4.8 14.8C8 12 12.5 11.1 16 11.4C20 11.8 22.2 13.4 23.8 15.2C19 13.6 9 13 4.8 14.8Z", K.slate),
    path("M23.2 16L29.5 10.5L27.4 16L29.5 21.5Z", K.slate),
    path("M5.4 18.2C9 19.8 14 20.4 18 19.6C20 19.2 21.6 18.4 22.8 17.4C21.6 19.4 19 21 16 21.2C11 21.6 7 20.4 5.4 18.2Z", K.cream),
    circle(7.4, 15.6, 1.1, K.ink),
  )),

  "food-seafood-shrimp": svg(fit(...shrimp())),

  // Crab seen from above: round shell, two raised claws, three legs a side. No highlight.
  "food-seafood-crab-lobster": svg(fit(
    line("M6.5 19L3 17M6.8 22L3.8 24.6M9.5 25L7.5 28.4M25.5 19L29 17M25.2 22L28.2 24.6M22.5 25L24.5 28.4", K.red),
    line("M10 15.5C7 14 6 11.5 7 9M22 15.5C25 14 26 11.5 25 9", K.red),
    path("M4.5 9C3 6.5 5 3.5 8.5 4C9.5 5 9.5 6.5 8.2 7.6C9.4 8.4 10 9.6 9.4 10.6C7.6 11.2 5.4 10.8 4.5 9Z", K.red),
    path("M27.5 9C29 6.5 27 3.5 23.5 4C22.5 5 22.5 6.5 23.8 7.6C22.6 8.4 22 9.6 22.6 10.6C24.4 11.2 26.6 10.8 27.5 9Z", K.red),
    ellipse(16, 19.5, 10.5, 7.5, K.red),
  )),

  // Scallop shell: a darker tan rim (no outline), a lighter inner fan, cream ribs, a hinge.
  "food-seafood-shellfish": svg(fit(
    path("M12 25H20L22 29H10Z", K.brownMid),
    path("M16 26.5C10 24.5 3.5 19.5 3.8 13.5C4 10.2 6.4 8.4 8.4 8.4C9.2 5.6 11.8 4 16 4C20.2 4 22.8 5.6 23.6 8.4C25.6 8.4 28 10.2 28.2 13.5C28.5 19.5 22 24.5 16 26.5Z", K.tanD),
    path("M16 24.4C11 22.6 6 18.8 6.2 14C6.3 11.8 7.8 10.6 9.4 10.6C10.4 8.4 12.6 6.6 16 6.6C19.4 6.6 21.6 8.4 22.6 10.6C24.2 10.6 25.7 11.8 25.8 14C26 18.8 21 22.6 16 24.4Z", K.tanL),
    line("M16 23V9.4M16 23L10.8 11.2M16 23L21.2 11.2M16 23L8.2 14.6M16 23L23.8 14.6", K.tanD),
  )),

  // Cooked breast: a plump golden fillet with a small tender at its tip, grill marks and a cream cut edge. No highlight.
  "food-poultry-chicken-breast": svg(fit(
    path("M2.6 20.4C1.8 17.2 4 14.6 7 15C9.4 15.4 10.4 17.4 9.8 20C9.2 22.6 7.4 24.4 5.2 24C3.6 23.6 3 22 2.6 20.4Z", K.tan),
    path("M6 17C5.6 11.4 10.4 7.6 15.2 8.8C17.6 9.4 19 11 21.6 10.2C26.6 8.6 30 12.6 29.2 17.6C28.4 23 22.4 26.6 15.6 26.2C9.8 25.8 6.3 22.4 6 17Z", K.tanD),
    path("M9 22.4C12.4 25 19.6 25.4 24.6 22.2C26.4 21 27.6 19.4 28.2 17.6C27.6 22.6 22.4 26.2 15.6 26.2C12.6 26 10.2 24.6 9 22.4Z", K.cream),
    line("M12 18.2L16.2 12.8M17.4 19.6L21.6 14.2", K.brownMid),
  )),

  // Mallard duck silhouette: green head, orange beak, white neck ring, brown body and wing.
  "food-poultry-duck-goose": svg(fit(
    path("M2.5 12L9 16.5L7.5 21C9.5 25.4 14.5 27.4 19.5 26.8C25 26.2 28 22 26.4 17.4C25.2 14.4 21.8 13 18 13.6C14 14.2 11 15.6 9 16.5Z", K.brownMid),
    path("M12 18.4C14.5 17 18.5 17 21 19C22.6 20.4 22 23 20 24C16.5 25.2 12 23.4 11 20.8Z", K.tanD),
    rect(18.6, 8, 6.4, 9, 3.2, K.leafMid),
    circle(22.8, 8.6, 5, K.leafMid),
    line("M18.4 16.6H25.4", K.cream),
    path("M27 6.8C30 7.2 30.4 9.6 27.6 10.8C26.2 11.2 25.8 8.8 27 6.8Z", K.orange),
  )),

  // Two wavy rashers, meat red with a cream fat stripe and a pink one running along the wave. Not tilted, no outline.
  "food-red-meat-bacon": svg(fit(
    ...rasher(3.5, 5.5, 7.4, 0, [[2.6, K.cream], [5, K.pink]], 4.2, 6, 1.7),
    ...rasher(3.5, 18, 7.4, 1, [[2.6, K.cream], [5, K.pink]], 4.2, 6, 1.7),
  )),

  // Baby food jar: blue lid, pale glass with slate edge, orange puree, a blue band around the middle with one white dot.
  "food-baby-baby-food": svg(fit(
    rect(8.5, 4, 15, 5.5, 1.8, K.blue),
    edged("M8 11C8 9.8 8.8 9.2 10 9.2H22C23.2 9.2 24 9.8 24 11V25.5C24 27 23 28 21.5 28H10.5C9 28 8 27 8 25.5Z", K.glass, K.slate),
    path("M8.8 12.6H23.2V25.5C23.2 26.5 22.6 27.2 21.5 27.2H10.5C9.4 27.2 8.8 26.5 8.8 25.5Z", K.orange),
    rect(8.2, 15.6, 15.6, 6.6, 0.8, K.blue),
    circle(16, 18.9, 1.7, K.white),
  )),

  // Feeding bottle: nipple, collar, pale body with slate edge and measure ticks. Tilted a little.
  "food-baby-formula": svg(fit(group(rot(-16),
    path("M16 2.6C18 2.6 19.2 4 19.2 6V8.4H12.8V6C12.8 4 14 2.6 16 2.6Z", K.tan),
    rect(9.6, 8.4, 12.8, 4, 1.4, K.blue),
    edged("M10.6 12.4H21.4C22.4 12.4 23 13 23 14V26.4C23 27.8 22 28.8 20.6 28.8H11.4C10 28.8 9 27.8 9 26.4V14C9 13 9.6 12.4 10.6 12.4Z", K.cream, K.slate),
    line("M12.4 17.4H16.4M12.4 21H16.4M12.4 24.6H16.4", K.slate),
  ))),
});
