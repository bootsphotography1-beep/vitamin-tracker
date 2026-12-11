// node plot9.mjs <out.png> <title> <data-dir> : one panel per take (rows = buddy and theme, columns = take 1 to 3) from clipfrac.py data.
// x: ms after the last splash frame; y: how much of the screen the iris has opened (area, percent), one dot per presented frame of the published clip.
// Red dots end a step of more than 15 points; the dashed line is the ideal ramp read on the same Today; the band is where the hole is hidden behind the ring.
import { webkit } from "playwright";
import { readFileSync, existsSync } from "node:fs";
const [out, title, dir, takesArg] = process.argv.slice(2);
const TAKES = Number(takesArg || 3);
const combos = ["cap-light", "cap-dark", "sprig-light", "sprig-dark", "ringo-light", "ringo-dark"];
const W = 400, H = 210, M = { l: 38, r: 8, t: 34, b: 24 };
const panel = (combo, k) => {
  const f = `${dir}/${combo}-take${k}.json`;
  if (!existsSync(f)) return `<div class="p"><svg width="${W}" height="${H}"><text x="10" y="20" font-size="12">${combo} take ${k}: no data</text></svg></div>`;
  const d = JSON.parse(readFileSync(f, "utf8"));
  if (d.error) return `<div class="p"><svg width="${W}" height="${H}"><text x="10" y="20" font-size="12">${combo} take ${k}: ${d.error}</text></svg></div>`;
  const t0 = d.frames[0].t;
  const xmax = Math.max(...d.frames.map((x) => (x.t - t0) * 1000), 380) + 20;
  const xs = (ms) => M.l + (ms / xmax) * (W - M.l - M.r);
  const ys = (a) => H - M.b - a * (H - M.t - M.b);
  const steps = d.frames.map((x, i) => (i ? x.area - d.frames[i - 1].area : 0));
  const dots = d.frames.map((x, i) => `<circle cx="${xs((x.t - t0) * 1000)}" cy="${ys(x.area)}" r="2.8" fill="${i && steps[i] > 0.15 ? "#c0392b" : x.area === 0 ? "none" : "#0a7d4a"}" ${x.area === 0 ? 'stroke="#aaa"' : ""}/>`).join("");
  const pos = d.ideal_curve.filter((p) => p[1] > 0);
  const shift = pos.length ? pos[0][0] : 0; // the ramp is drawn from the moment it leaves the hidden zone, to line up with the first measurable frame
  const ideal = pos.map((p) => `${xs(p[0] - shift)},${ys(p[1])}`).join(" ");
  const ok = d.pass;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((g) => `<line x1="${M.l}" x2="${W - M.r}" y1="${ys(g)}" y2="${ys(g)}" stroke="#eee"/><text x="${M.l - 4}" y="${ys(g) + 4}" text-anchor="end" font-size="10" fill="#888">${Math.round(g * 100)}</text>`).join("");
  return `<div class="p"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
   <text x="${M.l}" y="14" font-size="12.5" font-weight="700">${combo.replace("-", ", ")}, take ${k}</text>
   <text x="${M.l + 120}" y="14" font-size="11.5" fill="${ok ? "#0a7d4a" : "#b3261e"}">${ok ? "pass" : d.pass_adjusted ? "fail by 0.5 pt; ok for its frame gap" : "FAIL"}</text>
   <text x="${M.l}" y="27" font-size="10.5" fill="#555">first ${Math.round(d.first_area * 100)}%, biggest later step ${Math.round(d.max_step_after_first * 100)} pts, ${d.n_presented} frames, longest gap ${Math.round(d.max_gap_ms)} ms</text>
   <rect x="${M.l}" y="${ys(0.1)}" width="${W - M.l - M.r}" height="${ys(0) - ys(0.1)}" fill="#f4f4f4"/>${grid}
   <polyline points="${ideal}" fill="none" stroke="#999" stroke-dasharray="4 3"/>${dots}
   <text x="${W - M.r}" y="${H - 6}" text-anchor="end" font-size="10" fill="#888">ms</text></svg></div>`;
};
const rows = combos.map((c) => Array.from({ length: TAKES }, (_, i) => panel(c, i + 1)).join("")).join("");
const html = `<!doctype html><meta charset=utf-8><style>body{margin:0;padding:16px;background:#fff;color:#111;font:13px -apple-system,Helvetica,Arial,sans-serif;width:${TAKES * W + 60}px}
h1{font-size:16px;margin:0 0 4px}p{margin:0 0 12px;color:#555}.g{display:grid;grid-template-columns:repeat(${TAKES},${W}px);gap:6px 14px}</style>
<h1>${title}</h1><p>Percent of the screen the iris has opened, per presented frame, measured on the published clips themselves. Grey band: hole hidden behind the splash ring (under about 10%). Red: a step of more than 15 points. Dashed: the ideal ramp on the same Today, drawn from where it leaves the hidden zone.</p><div class="g">${rows}</div>`;
const br = await webkit.launch();
const page = await br.newPage({ viewport: { width: TAKES * W + 60, height: 900 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.screenshot({ path: out, fullPage: true });
await br.close();
console.log(out);
