// Screenshots of the Today row scaffold (V1, V2, V3) in the real app, 390x844, dark and light.
// Start the app first:  npx vite --port 5291 --strictPort
// Then:                 node qa/today-circles/shoot.mjs <outDir> [v1,v2,v3 | current] [open: tap the beef row's rings first | taps: check the star and the row]
import { mkdirSync } from "node:fs";
import { webkit } from "@playwright/test";

const [out = "qa/today-circles/out", which = "v1,v2,v3", state = ""] = process.argv.slice(2);
const BASE = process.env.BASE || "http://localhost:5291/";
const DAY = "2026-12-22";
mkdirSync(out, { recursive: true });

// [id, meal, foodId, name, grams, amount, unit]
const DIARY = [
  ["b1", "breakfast", "usda-173904", "Rolled oats, dry", 40, 40, "g"],
  ["b2", "breakfast", "usda-173944", "Banana", 118, 118, "g"],
  ["l1", "lunch", "usda-174831", "Coconut water, unsweetened", 330, 330, "ml"],
  ["l2", "lunch", "usda-174755", "Ground beef, 93% lean, cooked", 170, 6, "oz"],
  ["l3", "lunch", "usda-168878", "Jasmine rice, cooked", 180, 180, "g"],
  ["l4", "lunch", "usda-173424", "Eggs, hard-boiled", 200, 4, "large"],
  ["l5", "lunch", "usda-172688", "Whole wheat bread", 64, 2, "slices"],
  ["l6", "lunch", "custom-mct", "MCT oil", 14, 1, "tbsp"],
];

async function seed(page) {
  await page.clock.setFixedTime(new Date(2026, 11, 22, 13, 20));
  await page.route(/posthog/, (r) => r.abort());
  await page.addInitScript(({ diary, DAY }) => {
    if (localStorage.getItem("bloom:v1")) return;
    const CLAIMED = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: diary.map(([id, meal, foodId, name, grams, amount, unit], i) => ({
        id, date: DAY, meal, foodId, name, grams, amount, unit,
        addedAt: new Date(2026, 11, 22, meal === "breakfast" ? 8 : 12, 30 + i).getTime(),
      })),
      customFoods: [{ id: "custom-mct", name: "MCT oil", servingGrams: 14, servingLabel: "1 tbsp", perServing: { energy: 120, protein: 0, carbohydrates: 0, totalFat: 14 } }],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-shot", refreshToken: "local-shot-r", expiresAt: Date.now() + 86_400_000,
      user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: CLAIMED },
    }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: CLAIMED, dismissedAt: CLAIMED, claimedAt: CLAIMED }));
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no" }));
    localStorage.setItem("mike:favourite-foods:v1", JSON.stringify([{ foodId: "usda-174755", name: "Ground beef", starredAt: 2 }, { foodId: "usda-173424", name: "Eggs", starredAt: 1 }]));
  }, { diary: DIARY, DAY });
}

async function shoot(browser, variant, scheme) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: scheme, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[${variant}/${scheme}] page error: ${e.message}`));
  await seed(page);
  await page.goto(variant === "current" ? BASE : `${BASE}?todayRows=${variant}`, { waitUntil: "load" });
  const lunch = page.locator('[data-diary-meal="lunch"]');
  await lunch.locator("[data-entry-id]").first().waitFor({ timeout: 45_000 });
  await page.waitForTimeout(900);
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (await hide.count()) { await hide.click(); await page.waitForTimeout(400); }
  await lunch.evaluate((node) => {
    const scroller = node.closest(".scroll-viewport");
    scroller.scrollBy({ top: node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 66 });
  });
  await page.waitForTimeout(500);
  console.log(`${variant}-${scheme}: lunch card ${Math.round((await lunch.boundingBox()).height)}px`);
  if (state === "open") { await page.getByTestId("tc-toggle-l2").click(); await page.waitForTimeout(500); }
  await page.screenshot({ path: `${out}/${variant}-${scheme}${state ? `-${state}` : ""}.png` });
  if (state === "taps") {
    // Row height, the star, then the row itself: it must open the food for editing.
    const row = page.locator('[data-tc-row="l3"]');
    const height = Math.round((await row.boundingBox()).height);
    const star = row.getByTestId("food-star");
    await star.click();
    const starred = await star.getAttribute("aria-pressed");
    const heights = await page.locator('[data-diary-meal="lunch"]').evaluate((n) => Math.round(n.getBoundingClientRect().height));
    await row.locator(".tc-text").click({ force: true });
    const opened = await page.locator('.mike-add-sheet[data-sheet-route="portion"]').waitFor({ timeout: 8000 }).then(() => true, () => false);
    console.log(`${variant}-${scheme}: rice row ${height}px, lunch card ${heights}px, star ${starred}, row opens editor ${opened}`);
    await ctx.close();
    return;
  }
  // Nothing inside a row may touch anything else in it.
  if (variant !== "current") {
    const hits = await page.evaluate(() => {
      const bad = [];
      for (const row of document.querySelectorAll("[data-tc-row]")) {
        const parts = [...row.querySelectorAll("[data-tc-box]")].filter((n) => n.getClientRects().length);
        parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => {
          const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
          const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
          if (w > 0.5 && h > 0.5) bad.push(`${row.dataset.tcRow}: ${a.dataset.tcBox} x ${b.dataset.tcBox} (${w.toFixed(1)}x${h.toFixed(1)})`);
        }));
        for (const n of parts) if (n.scrollWidth > n.clientWidth + 1 && n.clientWidth) bad.push(`${row.dataset.tcRow}: ${n.dataset.tcBox} overflows`);
      }
      // The star belongs at the row's right edge, level with the food.
      for (const row of document.querySelectorAll("[data-tc-row]")) {
        const [r, s, n] = [row, ...["star", "name"].map((b) => row.querySelector(`[data-tc-box="${b}"]`))].map((x) => x.getBoundingClientRect());
        if (Math.abs(r.right - s.right) > 1 || s.top > n.bottom || s.bottom < n.top) bad.push(`${row.dataset.tcRow}: star out of place`);
      }
      return bad;
    });
    console.log(`${variant}-${scheme}: ${hits.length ? `PROBLEM ${hits.join("; ")}` : "no overlap, star in place"}`);
  }
  await ctx.close();
}

const browser = await webkit.launch();
await Promise.all(which.split(",").flatMap((v) => ["dark", "light"].map((s) => shoot(browser, v, s))));
await browser.close();
