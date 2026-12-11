// Capture the real face-only buddy from the mascot build at high DPR (Playwright WebKit, seeded day, fixed clock, network blocked).
// Run from a checkout of the commit named in README (440ea9f9 for faces/expr, 089a0613 for glp1) after `npx vite build --base=./ --outDir <dir>`,
// served on 127.0.0.1: node qa/promo-v7/capture/<script>.mjs http://127.0.0.1:<port>/ <out dir>
import { webkit } from "playwright";
import { seed } from "../../seed.mjs";   // qa/seed.mjs of the checked-out commit
const [base, out] = process.argv.slice(2);
const browser = await webkit.launch();
for (const buddy of ["cap", "sprig", "ringo"]) {
  for (const scheme of ["light"]) {
    const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 6, colorScheme: scheme, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.route("**/*", (r) => { const u = new URL(r.request().url()); return (u.hostname === "127.0.0.1" || u.protocol === "data:" || u.protocol === "blob:") ? r.continue() : r.abort(); });
    await seed(page, { buddy, hour: 8, minute: 12 });
    await page.goto(base, { waitUntil: "load" });
    await page.waitForTimeout(2500);
    const box = await page.evaluate(() => { const e = document.querySelector("[data-mascot-home]"); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    console.log(buddy, scheme, JSON.stringify(box));
    await page.screenshot({ path: `${out}/today-${buddy}-${scheme}@6x.png` });
    if (box) { const m = 6; await page.screenshot({ path: `${out}/face-${buddy}-${scheme}@6x.png`, clip: { x: box.x - m, y: box.y - m, width: box.w + 2 * m, height: box.h + 2 * m } }); }
    await ctx.close();
  }
}
await browser.close();
