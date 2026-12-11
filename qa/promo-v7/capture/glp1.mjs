// Capture More > GLP-1 (unanswered: no answer stored) from the v7 web build. WebKit, seeded day, fixed clock, network blocked.
// Run from a checkout of the commit named in README (440ea9f9 for faces/expr, 089a0613 for glp1) after `npx vite build --base=./ --outDir <dir>`,
// served on 127.0.0.1: node qa/promo-v7/capture/<script>.mjs http://127.0.0.1:<port>/ <out dir>
import { webkit } from "playwright";
import { seed } from "../../seed.mjs";   // qa/seed.mjs of the checked-out commit
const [base, out] = process.argv.slice(2);
const browser = await webkit.launch();
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, colorScheme: scheme, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.route("**/*", (r) => { const u = new URL(r.request().url()); return (u.hostname === "127.0.0.1" || u.protocol === "data:" || u.protocol === "blob:") ? r.continue() : r.abort(); });
  await seed(page, { buddy: "cap", hour: 8, minute: 12 });
  await page.addInitScript(() => { localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "cap", glp1: null, glp1Schedule: null, introDone: true })); });
  await page.goto(base, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${out}/v7-today-${scheme}@3x.png` });
  const btns = await page.evaluate(() => [...document.querySelectorAll("button,[role=button],a")].slice(0, 40).map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 40)));
  console.log(JSON.stringify(btns));
  for (const sel of ['[aria-label*="rofile" i]', '[aria-label*="ccount" i]', '[aria-label*="ettings" i]', '[aria-label*="More" i]']) {
    const el = page.locator(sel).first();
    if (await el.count()) { console.log("click", sel); await el.click(); break; }
  }
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/v7-more-${scheme}@3x.png` });
  const g = page.locator('[data-testid="open-glp1-settings"]');
  console.log("glp1 row", await g.count());
  if (await g.count()) { await g.scrollIntoViewIfNeeded(); await g.click(); await page.waitForTimeout(1200); await page.screenshot({ path: `${out}/v7-glp1-settings-${scheme}@3x.png` }); }
  await ctx.close();
}
await browser.close();
