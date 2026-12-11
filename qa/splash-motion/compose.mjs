// node qa/splash-motion/compose.mjs <buddy> [light|dark] [run directory, default run8]
// Figma beats on the top row, simulator stills at the same storyboard times underneath.
//  - Figma beats: qa/splash-motion/figma/<buddy>-beat<1..6>@3x.png, exported at 3x from the storyboard frames
//    (node 74:250 Cap, 74:643 Sprig, 74:1048 Ringo).
//  - Dark: the storyboards are light only, so the top row is the same light tiles, except the hold tile (and Cap's
//    home tile), which are Figma's own dark frames (73:416 / 73:480 / 73:546 hold, 73:821 Cap landed) at 2x.
//  - Sim stills: qa/splash-motion/<run>/stills/<buddy>-<scheme>-<n>-<beat>-<ms>ms.png, taken at the storyboard beat times.
// Output: qa/splash-motion/<run>/figma-vs-sim-<buddy>-<scheme>.png
import { webkit } from "playwright";
import { existsSync, readdirSync, readFileSync } from "node:fs";
const [buddy, scheme = "light", run = "run8"] = process.argv.slice(2);
const dir = "qa/splash-motion";
const NODE = { cap: "74:250", sprig: "74:643", ringo: "74:1048" }[buddy];
const BEATS = {
  cap: [["Hold", "t = 0 to 220 ms"], ["Squash", "t = 340 ms"], ["Stretch, iris starts", "t = 440 ms"], ["Flight", "t = 640 ms"], ["Land", "t = 920 ms"], ["Home", "t = 1100 ms"]],
  sprig: [["Hold (long)", "t = 0 to 360 ms"], ["Soft anticipation", "t = 500 ms"], ["Iris opens late", "t = 700 ms"], ["Floating flight", "t = 900 ms"], ["Soft land", "t = 1080 ms"], ["Home", "t = 1200 ms"]],
  ringo: [["Hold", "t = 0 to 240 ms"], ["Quick dip", "t = 330 ms"], ["Iris opens early", "t = 450 ms"], ["Straight flight", "t = 650 ms"], ["Exact land", "t = 860 ms"], ["Home", "t = 990 ms"]],
}[buddy];
const uri = (p) => `data:image/png;base64,${readFileSync(p).toString("base64")}`;
const files = readdirSync(`${dir}/${run}/stills`).filter((f) => f.startsWith(`${buddy}-${scheme}-`) && f.endsWith(".png")).sort();
const figmaTile = (i) => {
  if (scheme === "dark" && i === 0) return { src: `${dir}/figma/${buddy}-hold-dark@2x.png`, tag: "Figma dark frame" };
  if (scheme === "dark" && i === 5 && buddy === "cap") return { src: `${dir}/figma/cap-home-dark@2x.png`, tag: "Figma dark frame" };
  return { src: `${dir}/figma/${buddy}-beat${i + 1}@3x.png`, tag: scheme === "dark" ? "Figma storyboard (light only)" : "Figma storyboard" };
};
const W = 200, H = 435;
const col = (i) => {
  const f = files[i];
  const ms = f ? f.match(/-(\d+)ms\.png$/)?.[1] : "";
  const t = figmaTile(i);
  return `<div class="col"><div class="lab"><b>${BEATS[i][0]}</b><span>${BEATS[i][1]}</span></div>
  <div class="tag">${t.tag}</div><img class="tile" src="${uri(t.src)}">
  <div class="tag">Simulator, ${scheme}</div>${f ? `<img class="tile" src="${uri(`${dir}/${run}/stills/${f}`)}">` : `<div class="tile"></div>`}
  <div class="cap">still at t = ${ms} ms</div></div>`;
};
const html = `<!doctype html><meta charset=utf-8><style>
body{margin:0;padding:24px;background:#fff;color:#111;font:13px -apple-system,Helvetica,Arial,sans-serif;width:${6 * (W + 16) + 32}px}
h1{font-size:16px;margin:0 0 4px}p{margin:0 0 16px;color:#555;max-width:1250px}
.row{display:flex;gap:16px}.col{width:${W}px}.lab{display:flex;flex-direction:column;margin-bottom:6px;height:34px}.lab span{color:#3b82f6;font-size:12px}
.tile{display:block;width:${W}px;height:${H}px;object-fit:fill;border:1px solid #d6d6d6;border-radius:10px;margin-bottom:8px;background:#fff}
.tag{font-size:11px;color:#888;margin:0 0 3px}.cap{font-size:11px;color:#666}
</style>
<h1>${buddy[0].toUpperCase() + buddy.slice(1)}: Figma storyboard ${NODE} vs iOS simulator, ${scheme}</h1>
<p>Top: Figma at 3x. Bottom: a simulator still at the same storyboard beat, from the cold-start recording. t = 0 is derived from the iris start (the phase beacon in the recording, corrected for the main-thread paint lag, minus the storyboard's iris start), so the iris start lines up by construction. The Home still is taken about 250 ms after the Figma Home time, once the header face has finished fading in. By request nothing flies over Today any more: the buddy leaves in place as the iris opens and the mascot fades in at the header at the landing beat, so the sim intentionally differs from the Figma tiles at the Flight beat; at the Land and Home beats the header buddy is the new face-only buddy (anchored in the scroll content), not the full-body art in the tile. ${scheme === "dark" ? "The storyboards are light only, so the Figma row shows the light tiles, with Figma's own dark frames for the hold" + (buddy === "cap" ? " and the landed beat" : "") + "." : ""}</p>
<div class="row">${[0, 1, 2, 3, 4, 5].map(col).join("")}</div>`;
const br = await webkit.launch();
const page = await br.newPage({ viewport: { width: 6 * (W + 16) + 56, height: 900 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.screenshot({ path: `${dir}/${run}/figma-vs-sim-${buddy}-${scheme}.png`, fullPage: true });
await br.close();
console.log(`${dir}/${run}/figma-vs-sim-${buddy}-${scheme}.png`, files.length, "stills");
