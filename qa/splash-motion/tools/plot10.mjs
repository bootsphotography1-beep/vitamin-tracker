// node plot10.mjs <out.png> <title> <data-dir> [takes per row, default 3]: one panel per take from revealed.py data (the published clips, full resolution).
// x: ms after the last splash frame; y: share of the informative pixels that are closer to Today than to the splash. One dot per distinct presented frame.
// Red = a step of more than 15 points. The grey tick marks the largest step an ideal ramp makes at 60 Hz on this very Today (ideal_step_17ms).
import { webkit } from "playwright";
import { readFileSync, existsSync } from "node:fs";
const [out, title, dir, takesArg] = process.argv.slice(2);
const TAKES = Number(takesArg || 3);
const combos = ["cap-light", "cap-dark", "sprig-light", "sprig-dark", "ringo-light", "ringo-dark"];
const W = 400, H = 205, M = { l: 38, r: 8, t: 36, b: 22 };
const panel = (combo, k) => {
  const f = `${dir}/${combo}-take${k}.json`;
  if (!existsSync(f)) return `<div class="p"><svg width="${W}" height="${H}"><text x="10" y="20" font-size="12">${combo} take ${k}: no data</text></svg></div>`;
  const d = JSON.parse(readFileSync(f, "utf8"));
  const t0 = d.frames[0].t;
  const xmax = Math.max(...d.frames.map((x) => (x.t - t0) * 1000)) + 30;
  const xs = (ms) => M.l + (ms / xmax) * (W - M.l - M.r);
  const ys = (a) => H - M.b - a * (H - M.t - M.b);
  const steps = d.frames.map((x, i) => (i ? x.f - d.frames[i - 1].f : 0));
  const line = d.frames.map((x) => `${xs((x.t - t0) * 1000)},${ys(x.f)}`).join(" ");
  const dots = d.frames.map((x, i) => `<circle cx="${xs((x.t - t0) * 1000)}" cy="${ys(x.f)}" r="2.6" fill="${i && steps[i] > 0.15 ? "#c0392b" : "#0a7d4a"}"/>`).join("");
  const grid = [0, 0.25, 0.5, 0.75, 1].map((g) => `<line x1="${M.l}" x2="${W - M.r}" y1="${ys(g)}" y2="${ys(g)}" stroke="#eee"/><text x="${M.l - 4}" y="${ys(g) + 4}" text-anchor="end" font-size="10" fill="#888">${Math.round(g * 100)}</text>`).join("");
  const ok = d.pass;
  return `<div class="p"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
   <text x="${M.l}" y="14" font-size="12.5" font-weight="700">${combo.replace("-", ", ")}, take ${k}</text>
   <text x="${M.l + 125}" y="14" font-size="11.5" fill="${ok ? "#0a7d4a" : "#b3261e"}">${ok ? "pass" : "FAIL"}${!ok && d.pass_vs_ideal ? " (within what the ideal ramp gives for its frame gap)" : ""}</text>
   <text x="${M.l}" y="27" font-size="10.5" fill="#555">first ${(100 * d.first_f).toFixed(1)}%, biggest step ${(100 * d.max_step).toFixed(1)} pts (ideal at 60 Hz: ${(100 * (d.ideal_step_17ms || 0)).toFixed(1)}), ${d.n_distinct} frames</text>
   ${grid}<polyline points="${line}" fill="none" stroke="#bbb"/>${dots}
   <text x="${W - M.r}" y="${H - 6}" text-anchor="end" font-size="10" fill="#888">ms</text></svg></div>`;
};
const rows = combos.map((c) => Array.from({ length: TAKES }, (_, i) => panel(c, i + 1)).join("")).join("");
const html = `<!doctype html><meta charset=utf-8><style>body{margin:0;padding:16px;background:#fff;color:#111;font:13px -apple-system,Helvetica,Arial,sans-serif;width:${TAKES * W + 60}px}
h1{font-size:16px;margin:0 0 4px}p{margin:0 0 12px;color:#555}.g{display:grid;grid-template-columns:repeat(${TAKES},${W}px);gap:6px 14px}</style>
<h1>${title}</h1><p>Share of the informative pixels that are closer to Today than to the splash, per distinct presented frame, on the published clips at full resolution. Red: a step of more than 15 points.</p><div class="g">${rows}</div>`;
const br = await webkit.launch();
const page = await br.newPage({ viewport: { width: TAKES * W + 60, height: 900 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.screenshot({ path: out, fullPage: true });
await br.close();
console.log(out);
