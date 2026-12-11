// node qa/splash-motion/compose.mjs <buddy> [light|dark]
// Figma storyboard beats (qa/splash-motion/figma/storyboard-<buddy>.png, node 74:250 Cap, 74:643 Sprig, 74:1048 Ringo, light only)
// on the top row, the simulator stills at the same beats (qa/splash-motion/sim/<buddy>-<scheme>-<n>-<beat>-<ms>ms.png) underneath.
// Output: qa/splash-motion/figma-vs-sim-<buddy>-<scheme>.png  (dark has no Figma storyboard, so it is a simulator-only strip).
import { webkit } from "playwright";
import { readdirSync, readFileSync } from "node:fs";
const [buddy, scheme = "light"] = process.argv.slice(2);
const dir = "qa/splash-motion";
const NODE = { cap: "74:250", sprig: "74:643", ringo: "74:1048" }[buddy];
const BEATS = {
  cap: [["Hold", "t = 0 to 220 ms"], ["Squash", "t = 340 ms"], ["Stretch, iris starts", "t = 440 ms"], ["Flight", "t = 640 ms"], ["Land", "t = 920 ms"], ["Home", "t = 1100 ms"]],
  sprig: [["Hold (long)", "t = 0 to 360 ms"], ["Soft anticipation", "t = 500 ms"], ["Iris opens late", "t = 700 ms"], ["Floating flight", "t = 900 ms"], ["Soft land", "t = 1080 ms"], ["Home", "t = 1200 ms"]],
  ringo: [["Hold", "t = 0 to 240 ms"], ["Quick dip", "t = 330 ms"], ["Iris opens early", "t = 450 ms"], ["Straight flight", "t = 650 ms"], ["Exact land", "t = 860 ms"], ["Home", "t = 990 ms"]],
}[buddy];
const XS = [16, 202, 388, 574, 760, 946];
const SHIFT = { cap: 60, sprig: 200, ringo: 80 }[buddy];
const files = readdirSync(`${dir}/sim`).filter((f) => f.startsWith(`${buddy}-${scheme}-`) && f.endsWith(".png")).sort();
const uri = (p) => `data:image/png;base64,${readFileSync(p).toString("base64")}`;
const story = scheme === "light" ? uri(`${dir}/figma/storyboard-${buddy}.png`) : null;
const W = 200, H = 434; // each tile drawn at 200 x 434 (Figma tile is 160 x 348 at 1x)
const col = (i) => {
  const f = files[i];
  const ms = f ? f.match(/-(\d+)ms\.png$/)?.[1] : "";
  return `<div class="col"><div class="lab"><b>${BEATS[i][0]}</b><span>${BEATS[i][1]}</span></div>
  ${story ? `<div class="tile fig" style="background-image:url(${story});background-size:${1140 * W / 160}px ${640 * W / 160}px;background-position:-${XS[i] * W / 160}px -${44 * W / 160}px"></div>` : ""}
  <div class="tile sim" ${f ? `style="background-image:url(${uri(`${dir}/sim/${f}`)})"` : ""}></div>
  <div class="cap">${story ? "" : ""}sim at t0 + ${ms} ms</div></div>`;
};
const html = `<!doctype html><meta charset=utf-8><style>
body{margin:0;padding:24px;background:#fff;color:#111;font:13px -apple-system,Helvetica,Arial,sans-serif;width:${6 * (W + 16) + 48 - 16}px}
h1{font-size:16px;margin:0 0 4px}p{margin:0 0 16px;color:#555}
.row{display:flex;gap:16px}.col{width:${W}px}.lab{display:flex;flex-direction:column;margin-bottom:6px;height:34px}.lab span{color:#3b82f6;font-size:12px}
.tile{width:${W}px;height:${H}px;border:1px solid #d6d6d6;border-radius:10px;background-repeat:no-repeat;background-size:cover;margin-bottom:6px}
.tile.fig{overflow:hidden}.cap{font-size:11px;color:#666;margin-bottom:10px}
.tag{font-size:11px;color:#888;margin:6px 0 2px}
</style>
<h1>${buddy[0].toUpperCase() + buddy.slice(1)}: Figma storyboard ${NODE ? NODE : ""} vs iOS simulator, ${scheme}</h1>
<p>${story ? "Top: Figma tile (light). Bottom: simulator still at the same beat, taken from the cold-start recording. " : "Simulator only: the Figma storyboard is light only. "}t0 = the first frame of the buddy swap and wordmark. Stills are picked by measured events: hold = t0 + 100 ms, squash = the last frame before the iris, iris = the first frame where Today shows, flight, land and home = measured iris start + the storyboard's offset. Today was ready early, so the hold ends at 160 ms and the sim runs ahead of the storyboard's nominal times.</p>
<div class="row">${[0, 1, 2, 3, 4, 5].map(col).join("")}</div>`;
const br = await webkit.launch();
const page = await br.newPage({ viewport: { width: 6 * (W + 16) + 48, height: 900 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.screenshot({ path: `${dir}/figma-vs-sim-${buddy}-${scheme}.png`, fullPage: true });
await br.close();
console.log(`${dir}/figma-vs-sim-${buddy}-${scheme}.png`, files.length, "stills");
