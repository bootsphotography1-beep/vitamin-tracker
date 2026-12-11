// Feedback 150 · before / after in Playwright WebKit (393 x 852). Same steps against two builds.
// Usage: node qa/fb150/web-compare.mjs <baseUrl> <outDir> <prefix: before|after> [scenario,...]
import { webkit } from "playwright";
import { mkdirSync } from "node:fs";

const [base, outDir, prefix, only = ""] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const want = only ? only.split(",") : null;

const today = new Date();
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const TODAY = key(today);
const CL = "2026-12-01T10:00:00.000Z";
const rows = [
  ["t1", "breakfast", "usda-173424", "Egg, hard-boiled", 50, 8],
  ["t2", "breakfast", "usda-173904", "Rolled oats, dry", 40, 8],
  ["t3", "lunch", "usda-171477", "Chicken breast, roasted", 120, 12],
];
const seed = {
  "bloom:v1": {
    version: 1,
    diary: rows.map(([id, meal, foodId, name, grams, h], i) => ({ id, date: TODAY, meal, foodId, name, grams, addedAt: new Date(`${TODAY}T${String(h).padStart(2, "0")}:${10 + i}:00`).getTime() })),
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  },
  "mike:auth-session:v1": { accessToken: "local-v7", refreshToken: "local-v7-r", expiresAt: 4102444800000, user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: CL } },
  "mike:premium-paywall:v1": { variant: "claim", firstShownAt: CL, dismissedAt: CL, claimedAt: CL },
  "mike:favourite-foods:v1": ["usda-173904", "usda-173424", "usda-171705", "usda-173944", "usda-169097"].map((foodId, i) => ({ foodId, name: foodId, starredAt: 100 - i })),
  "mike.v7.buddy": { buddy: "cap", glp1: "no", glp1Schedule: null, introDone: true, agentRowDismissed: true },
};

const openLog = (page) => page.click('[data-testid="ms-add-button"]').then(() => page.waitForSelector('[data-testid="v7-log-food"]'));

const scenarios = {
  // 8 + 9: Today after an edit of a logged amount: the "Changes saved." toast and the dot under the days.
  async editToast(page, shot) {
    await page.waitForSelector(".mike-food-row");
    await shot("today-top");
    await page.locator(".mike-food-row").first().click();
    await page.waitForSelector('[data-testid="portion-amount-input"]');
    await page.fill('[data-testid="portion-amount-input"]', "60");
    await page.waitForTimeout(250);
    await page.locator('[data-testid="portion-commit-lane"] button').click();
    await page.waitForTimeout(450);
    await shot("after-save-edit");
  },
  // 4: the amount sheet with an empty amount (error) and with 250 g.
  async amount(page, shot) {
    await openLog(page);
    await page.locator('[data-testid="v7-food-row"] .v7-food-main').first().click();
    await page.waitForSelector('[data-testid="portion-amount-input"]');
    await page.waitForTimeout(500);
    await shot("amount-250");
    await page.fill('[data-testid="portion-amount-input"]', "");
    await page.waitForTimeout(400);
    await shot("amount-error");
  },
  // 4 + 5: Log food (Latest rows).
  async logFood(page, shot) {
    await openLog(page);
    await page.waitForTimeout(500);
    await shot("log-food");
  },
  // 4 + 6: log from Log food, land on the diary.
  async afterLog(page, shot) {
    await openLog(page);
    await page.locator("button.v7-add").first().click();
    await page.waitForTimeout(200);
    await page.click('[data-testid="quick-log-commit"]');
    await page.waitForTimeout(900);
    await shot("diary-after-log");
    await page.waitForTimeout(2600);
    await shot("diary-after-log-settled");
  },
  // 10: Create a food with a focused field.
  async createFood(page, shot) {
    await openLog(page);
    await page.click('[data-testid="ql-tab-quick-add"]');
    await page.waitForSelector('input[aria-label="Food name"]');
    await page.fill('input[aria-label="Food name"]', "Sprouts mct");
    await page.waitForTimeout(300);
    await shot("create-food");
  },
  // 11: leave a search that has a typed query.
  async leaveSearch(page, shot) {
    await openLog(page);
    await page.click('[data-testid="ql-search-door"]');
    await page.waitForSelector('input[type="search"], [role="searchbox"]');
    await page.fill('input[type="search"], [role="searchbox"]', "banana");
    await page.waitForTimeout(300);
    await page.locator('.mike-add-sheet button[aria-label="Close"]').first().click();
    await page.waitForTimeout(500);
    await shot("leave-search");
  },
};

const browser = await webkit.launch();
for (const scheme of ["dark", "light"]) {
  for (const name of Object.keys(scenarios)) {
    if (want && !want.includes(name)) continue;
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, colorScheme: scheme, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.addInitScript((s) => { try { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); } catch {} }, seed);
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1800);
    const shot = (tag) => page.screenshot({ path: `${outDir}/${prefix}-${tag}-${scheme}.png` });
    try { await scenarios[name](page, shot); } catch (e) { console.log(`${prefix} ${scheme} ${name} failed: ${e.message.split("\n")[0]}`); await shot(`${name}-failed`); }
    await ctx.close();
  }
}
await browser.close();
