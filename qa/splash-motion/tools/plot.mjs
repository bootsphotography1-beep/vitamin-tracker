// node plot.mjs <out.png> <label=hole.json> ... : per-frame hole-size plots (one panel per clip) from holesize.py output.
// x: ms after the iris starts (the 25% crossing minus the ideal ramp's time to 25%); y: hole radius in pt. One dot per presented frame, the line is
// the ideal ramp (linear, or Sprig's ease-in-out) from 0 to the farthest corner. Panel header: the checks.
import { webkit } from "playwright";
import { readFileSync } from "node:fs";
const [out, ...items] = process.argv.slice(2);
const panels = items.map((it) => {
  const [label, file] = it.split("=");
  const d = JSON.parse(readFileSync(file, "utf8"));
  return { label, d };
});
const W = 560, H = 330, M = { l: 46, r: 14, t: 52, b: 36 };
const ease = (u) => { // cubic-bezier(.42,0,.58,1)
  let a = 0, c = 1;
  for (let i = 0; i < 40; i++) { const t = (a + c) / 2; const x = 3 * (1 - t) ** 2 * t * 0.42 + 3 * (1 - t) * t * t * 0.58 + t ** 3; if (x < u) a = t; else c = t; }
  const t = (a + c) / 2; return 3 * (1 - t) * t * t + t ** 3;
};
const panel = ({ label, d }) => {
  const t0 = d.iris_start, R = d.Rend, dur = d.iris_ms;
  const xs = (ms) => M.l + ((ms + 40) / (dur + 140)) * (W - M.l - M.r);
  const ys = (r) => H - M.b - (r / (R * 1.04)) * (H - M.t - M.b);
  const pts = d.frames.filter((f) => f.t >= t0 - 0.04 && f.t <= t0 + dur / 1000 + 0.1);
  const ideal = Array.from({ length: 61 }, (_, i) => { const ms = (i / 60) * dur; const u = ms / dur; return `${xs(ms)},${ys(R * (d.ease === "linear" ? u : ease(u)))}`; }).join(" ");
  const dots = pts.map((f) => f.r_pt > 0
    ? `<circle cx="${xs((f.t - t0) * 1000)}" cy="${ys(f.r_pt)}" r="3.2" fill="#0a7d4a"/>`
    : `<circle cx="${xs((f.t - t0) * 1000)}" cy="${ys(0)}" r="3" fill="none" stroke="#aaa"/>`).join("");
  const blind = `<rect x="${M.l}" y="${ys(118)}" width="${W - M.l - M.r}" height="${ys(0) - ys(118)}" fill="#f1f1f1"/><text x="${W - M.r - 4}" y="${ys(118) + 13}" text-anchor="end" font-size="10.5" fill="#888">hole hidden behind the ring and wordmark (under 118 pt): not measurable</text>`;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((g) => `<line x1="${M.l}" x2="${W - M.r}" y1="${ys(R * g)}" y2="${ys(R * g)}" stroke="#e5e5e5"/><text x="${M.l - 6}" y="${ys(R * g) + 4}" text-anchor="end" font-size="11" fill="#777">${Math.round(R * g)}</text>`).join("");
  const xt = [0, 100, 200, 300, 400].filter((m) => m <= dur + 60).map((m) => `<text x="${xs(m)}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#777">${m}</text>`).join("");
  const verdict = d.monotone_violations === 0 && d.longest_plateau_ms <= 34;
  return `<div class="p"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <text x="${M.l}" y="20" font-size="15" font-weight="700">${label}</text>
    <text x="${M.l}" y="36" font-size="12" fill="${verdict ? "#0a7d4a" : "#b3261e"}">${verdict ? "Pass: monotone, no plateau over 2 frames" : "CHECK FAILED"}</text>
    <text x="${M.l + 230}" y="36" font-size="11.5" fill="#555">${d.growth_frames} growth frames, longest plateau ${Math.round(d.longest_plateau_ms)} ms, gap ${Math.round(d.longest_growth_gap_ms || 0)} ms</text>
    ${blind}${grid}${xt}<line x1="${M.l}" x2="${M.l}" y1="${M.t}" y2="${H - M.b}" stroke="#999"/>
    <polyline points="${ideal}" fill="none" stroke="#999" stroke-dasharray="5 4" stroke-width="1.5"/>${dots}
    <text x="${W - M.r}" y="${H - 2}" text-anchor="end" font-size="11" fill="#777">ms after the iris starts</text>
    <text x="12" y="${M.t - 6}" font-size="11" fill="#777">hole radius, pt</text></svg></div>`;
};
const html = `<!doctype html><meta charset=utf-8><style>body{margin:0;padding:20px;background:#fff;color:#111;font:13px -apple-system,Helvetica,Arial,sans-serif;width:${2 * W + 60}px}
h1{font-size:17px;margin:0 0 4px}p{margin:0 0 14px;color:#555;max-width:1100px}.g{display:grid;grid-template-columns:1fr 1fr;gap:10px 20px}</style>
<h1>Iris hole size per presented frame, iOS simulator</h1>
<p>Each dot is one frame the simulator recorder presented, measured on a recording with a ring pattern under the splash (the hole edge is the farthest ring that shows). The dashed line is the ideal ramp from the schedule. The hole must grow monotonically with no stretch of more than two 60 Hz frames (34 ms) without growth between 25% and 90% of its end radius. Hollow dots at the bottom are frames before the hole is measurable.</p>
<div class="g">${panels.map(panel).join("")}</div>`;
const br = await webkit.launch();
const page = await br.newPage({ viewport: { width: 2 * W + 60, height: 900 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.screenshot({ path: out, fullPage: true });
await br.close();
console.log(out);
