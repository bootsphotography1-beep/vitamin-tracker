/** The visual bounding box of an icon SVG in its own 32 grid: every shape's geometry after the transforms of the
 *  groups around it (and its own `transform`), widened by half the stroke. Handles M L H V C S Q T A Z in absolute
 *  and relative form; elliptical arcs are sampled, curves and arcs are sampled. */

/** @typedef {[number, number, number, number, number, number]} M */
const I = [1, 0, 0, 1, 0, 0];
const mul = (p, q) => [
  p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function parseTransform(t) {
  let m = I;
  for (const [, fn, args] of (t ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const a = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (fn === "translate") m = mul(m, [1, 0, 0, 1, a[0], a[1] ?? 0]);
    else if (fn === "scale") m = mul(m, [a[0], 0, 0, a[1] ?? a[0], 0, 0]);
    else if (fn === "rotate") {
      const r = (a[0] * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      m = mul(m, [1, 0, 0, 1, a[1] ?? 0, a[2] ?? 0]);
      m = mul(m, [c, s, -s, c, 0, 0]);
      m = mul(m, [1, 0, 0, 1, -(a[1] ?? 0), -(a[2] ?? 0)]);
    }
  }
  return m;
}

const attr = (raw, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(raw)?.[1];

function arcPoints(x1, y1, rx, ry, phiDeg, large, sweep, x2, y2) {
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const phi = (phiDeg * Math.PI) / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const co = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const th1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dth = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dth > 0) dth -= 2 * Math.PI;
  if (sweep && dth < 0) dth += 2 * Math.PI;
  const pts = [];
  for (let i = 0; i <= 24; i += 1) {
    const t = th1 + (dth * i) / 24;
    pts.push([cp * rx * Math.cos(t) - sp * ry * Math.sin(t) + cx, sp * rx * Math.cos(t) + cp * ry * Math.sin(t) + cy]);
  }
  return pts;
}

function cubic(x0, y0, x1, y1, x2, y2, x3, y3) {
  const out = [];
  for (let i = 0; i <= 20; i += 1) {
    const t = i / 20, u = 1 - t;
    out.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
  }
  return out;
}

function pathPoints(d) {
  const tk = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const pts = [];
  let x = 0, y = 0, sx = 0, sy = 0, i = 0, cmd = "M";
  let cx2 = 0, cy2 = 0; // the last control point, for S and T
  const num = () => Number(tk[i++]);
  while (i < tk.length) {
    if (/[a-zA-Z]/.test(tk[i])) cmd = tk[i++];
    const rel = cmd === cmd.toLowerCase(), up = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (up === "Z") { x = sx; y = sy; continue; }
    if (up === "M" || up === "L") { x = ox + num(); y = oy + num(); pts.push([x, y]); if (up === "M") { sx = x; sy = y; cmd = rel ? "l" : "L"; } cx2 = x; cy2 = y; }
    else if (up === "H") { x = ox + num(); pts.push([x, y]); cx2 = x; cy2 = y; }
    else if (up === "V") { y = oy + num(); pts.push([x, y]); cx2 = x; cy2 = y; }
    else if (up === "C") {
      const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
      pts.push(...cubic(x, y, x1, y1, x2, y2, x3, y3)); x = x3; y = y3; cx2 = x2; cy2 = y2;
    } else if (up === "S") {
      const x1 = 2 * x - cx2, y1 = 2 * y - cy2, x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
      pts.push(...cubic(x, y, x1, y1, x2, y2, x3, y3)); x = x3; y = y3; cx2 = x2; cy2 = y2;
    } else if (up === "Q" || up === "T") {
      const qx = up === "Q" ? ox + num() : 2 * x - cx2, qy = up === "Q" ? oy + num() : 2 * y - cy2;
      const x3 = ox + num(), y3 = oy + num();
      pts.push(...cubic(x, y, x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x3 + (2 / 3) * (qx - x3), y3 + (2 / 3) * (qy - y3), x3, y3));
      x = x3; y = y3; cx2 = qx; cy2 = qy;
    } else if (up === "A") {
      const rx = num(), ry = num(), rot = num(), large = num(), sweep = num();
      const nx = ox + num(), ny = oy + num();
      pts.push(...arcPoints(x, y, rx, ry, rot, large, sweep, nx, ny));
      x = nx; y = ny; cx2 = x; cy2 = y;
    } else break;
  }
  return pts;
}


/** The visual box of the whole icon, stroke included. */
export function iconBounds(svg) {
  const stack = [I];
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const [raw] of svg.matchAll(/<\/?(?:g|path|circle|ellipse|rect)\b[^>]*>/g)) {
    if (raw.startsWith("</g")) { stack.pop(); continue; }
    if (/^<g\b/.test(raw)) { stack.push(mul(stack[stack.length - 1], parseTransform(attr(raw, "transform")))); continue; }
    const m = mul(stack[stack.length - 1], parseTransform(attr(raw, "transform")));
    const tag = /^<(\w+)/.exec(raw)[1];
    let local = [];
    if (tag === "circle") { const [cx, cy, r] = ["cx", "cy", "r"].map((n) => Number(attr(raw, n))); local = [[cx - r, cy - r], [cx + r, cy - r], [cx - r, cy + r], [cx + r, cy + r]]; }
    else if (tag === "ellipse") {
      const [cx, cy, rx, ry] = ["cx", "cy", "rx", "ry"].map((n) => Number(attr(raw, n)));
      for (let k = 0; k < 32; k += 1) { const t = (k / 32) * 2 * Math.PI; local.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    }
    else if (tag === "rect") { const [x, y, w, h] = ["x", "y", "width", "height"].map((n) => Number(attr(raw, n))); local = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]; }
    else local = pathPoints(attr(raw, "d") ?? "");
    const half = attr(raw, "stroke") && attr(raw, "stroke") !== "none" ? Number(attr(raw, "stroke-width") ?? 1) / 2 : 0;
    for (const [px, py] of local) {
      const [tx, ty] = apply(m, px, py);
      box.minX = Math.min(box.minX, tx - half); box.maxX = Math.max(box.maxX, tx + half);
      box.minY = Math.min(box.minY, ty - half); box.maxY = Math.max(box.maxY, ty + half);
    }
  }
  return box;
}

/** Fit an icon into the 3 to 29 live area: scale down if it is larger than 26 units, then shift it back inside.
 *  Icons already inside are returned unchanged. */
export function fitSvg(svg, lo = 3, hi = 29) {
  const b = iconBounds(svg);
  const w = b.maxX - b.minX, h = b.maxY - b.minY;
  if (b.minX >= lo - 0.05 && b.minY >= lo - 0.05 && b.maxX <= hi + 0.05 && b.maxY <= hi + 0.05) return svg;
  const s = Math.min(1, (hi - lo) / w, (hi - lo) / h);
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  let ncx = cx, ncy = cy;
  const nw = w * s, nh = h * s;
  if (ncx - nw / 2 < lo) ncx = lo + nw / 2;
  if (ncx + nw / 2 > hi) ncx = hi - nw / 2;
  if (ncy - nh / 2 < lo) ncy = lo + nh / 2;
  if (ncy + nh / 2 > hi) ncy = hi - nh / 2;
  const r = (n) => Number(n.toFixed(3));
  const t = `translate(${r(ncx - s * cx)} ${r(ncy - s * cy)})${s < 1 ? ` scale(${r(s)})` : ""}`;
  return svg.replace(/(<svg[^>]*>\n?)([\s\S]*?)(<\/svg>)/, (_, open, body, close) => `${open}<g transform="${t}">${body.trimEnd()}</g>\n${close}`);
}
