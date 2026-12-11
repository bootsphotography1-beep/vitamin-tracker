// Capture Cap's face in the two expressions the films lift from (Reduce Motion = static expression swap, no scale).
// Run from a checkout of the commit named in README (440ea9f9 for faces/expr, 089a0613 for glp1) after `npx vite build --base=./ --outDir <dir>`,
// served on 127.0.0.1: node qa/promo-v7/capture/<script>.mjs http://127.0.0.1:<port>/ <out dir>
// tap: happy eyes + smile (the run 8 lift frame); three taps in 1.2 s = giggle: happy eyes + grin (the run 7 close-up lift frame).
import { webkit } from "playwright";
import { seed } from "../../seed.mjs";   // qa/seed.mjs of the checked-out commit
const [base, out] = process.argv.slice(2);
const browser = await webkit.launch();
for (const [name, taps, wait] of [["smile2", 2, 60], ["smile2b", 2, 200], ["smile1", 1, 30], ["grin", 3, 160]]) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 6, colorScheme: "light", hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.route("**/*", (r) => { const u = new URL(r.request().url()); return (u.hostname === "127.0.0.1" || u.protocol === "data:" || u.protocol === "blob:") ? r.continue() : r.abort(); });
  await seed(page, { buddy: "cap", hour: 8, minute: 12 });
  await page.goto(base, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  await page.evaluate((n) => { const b = document.querySelector('[aria-label^="Cap, your buddy"]'); for (let i = 0; i < n; i++) b.click(); }, taps);
  await page.waitForTimeout(wait);
  const box = await page.evaluate(() => { const r = document.querySelector("[data-mascot-home]").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const m = 6;
  await page.screenshot({ path: `${out}/face-cap-${name}-light@6x.png`, clip: { x: box.x - m, y: box.y - m, width: box.w + 2 * m, height: box.h + 2 * m } });
  console.log(name, JSON.stringify(box));
  await ctx.close();
}
await browser.close();
