// node qa/splash-v1/capture.mjs  -> qa/splash-v1/sim/{native-asset,web-first-frame}-{light,dark}.png
// native-asset: the shipped LaunchRingMark image on the new ground, placed as the storyboard places it (176 pt, centre x, centre y - 27).
// web-first-frame: the web splash's first paint on a returning cold start, before the minimum hold ends.
import { webkit } from "playwright";
import { seed } from "../seed.mjs";
import { readFileSync } from "node:fs";
const A = "native/ios/App/App/Assets.xcassets/LaunchRingMark.imageset";
const br = await webkit.launch();
for (const scheme of ["light", "dark"]) {
  const ctx = await br.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: scheme });
  const page = await ctx.newPage();
  const png = readFileSync(`${A}/launch-ring-mark-${scheme}@3x.png`).toString("base64");
  const ground = scheme === "light" ? "#FFFFFF" : "#000000";
  await page.setContent(`<body style="margin:0;background:${ground}"><img src="data:image/png;base64,${png}" style="position:absolute;left:${201 - 88}px;top:${437 - 27 - 88}px;width:176px;height:176px"></body>`);
  await page.screenshot({ path: `qa/splash-v1/sim/native-asset-${scheme}.png` });
  const p2 = await ctx.newPage();
  await seed(p2, { buddy: "cap" });
  await p2.goto("http://127.0.0.1:5173/");
  await p2.waitForSelector('[data-testid="cold-start-splash"]', { timeout: 8000 }).catch(() => {});
  await p2.waitForTimeout(150);
  await p2.screenshot({ path: `qa/splash-v1/sim/web-first-frame-${scheme}.png` });
  await ctx.close();
}
await br.close();
