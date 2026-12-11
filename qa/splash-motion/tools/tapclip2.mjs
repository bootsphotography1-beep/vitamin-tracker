// Records a real touch tap on the splash in WebKit (touch events, mobile emulation) and keeps the first attempt where the
// splash was skipped with Today already painted. Usage: node tapclip2.mjs <buddy> <outdir>
import { webkit } from "file://${REPO}/node_modules/playwright/index.mjs";
import { seed } from "file://${REPO}/qa/seed.mjs";
import { renameSync, rmSync, mkdirSync } from "node:fs";
const buddy = process.argv[2] || "cap";
const out = process.argv[3];
mkdirSync(out, { recursive: true });
const br = await webkit.launch();
let kept = null;
for (let attempt = 1; attempt <= 12 && !kept; attempt += 1) {
  const ctx = await br.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, recordVideo: { dir: out + "/tmp", size: { width: 804, height: 1748 } } });
  const page = await ctx.newPage();
  await seed(page, { buddy });
  await page.addInitScript(() => { localStorage.setItem("mike:sync:adoption:v1", JSON.stringify({ v: 1, decisions: { "11111111-1111-4111-8111-111111111111": { choice: "keep", at: Date.now() } } })); });
  await page.goto("http://localhost:5198/");
  let ok = false;
  try {
    await page.waitForFunction(() => {
      const s = document.querySelector('[data-testid="cold-start-splash"]');
      return !!s && ["hold", "squash"].includes(s.getAttribute("data-phase")) && !!document.querySelector("[data-mascot-home]");
    }, null, { timeout: 25000, polling: "raf" });
    await page.touchscreen.tap(201, 437);
    await page.waitForTimeout(900);
    ok = await page.evaluate(() => !document.querySelector('[data-testid="cold-start-splash"]') && !!document.querySelector("[data-mascot-home] .mk-buddy"));
  } catch (e) { ok = false; }
  const path = await page.video().path();
  await page.close(); await ctx.close();
  if (ok) { kept = out + "/tap-skip-" + buddy + "-attempt" + attempt + ".webm"; renameSync(path, kept); } else rmSync(path, { force: true });
  console.log("attempt", attempt, ok ? "kept" : "no skip with Today painted");
}
await br.close();
console.log("RESULT", kept);
