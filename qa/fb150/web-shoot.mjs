// Feedback 150 · web checks in Playwright WebKit at the phone size (393 x 852), light and dark.
// Usage: node qa/fb150/web-shoot.mjs <baseUrl> <outDir> [scenario,...]
// Seeds a finished-onboarding account (like qa/sim-seed.py) and walks the log flows.
import { webkit } from "playwright";
import { mkdirSync } from "node:fs";

const [base = "http://localhost:5191/", outDir = "qa/fb150/out", only = ""] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const want = only ? only.split(",") : null;

const today = new Date();
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const TODAY = key(today);
const YESTERDAY = key(new Date(today.getTime() - 86400000));
const CL = "2026-12-01T10:00:00.000Z";
const diary = [
  ["y1", "breakfast", "usda-173904", "Rolled oats, dry", 40, YESTERDAY],
  ["y2", "breakfast", "usda-173944", "Banana", 118, YESTERDAY],
  ["y3", "lunch", "usda-171477", "Chicken breast, roasted", 120, YESTERDAY],
  ["t1", "breakfast", "usda-173424", "Egg, hard-boiled", 50, TODAY],
];
const seed = {
  "bloom:v1": {
    version: 1,
    diary: diary.map(([id, meal, foodId, name, grams, date], i) => ({ id, date, meal, foodId, name, grams, addedAt: new Date(`${date}T0${8 + i}:15:00`).getTime() })),
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  },
  "mike:auth-session:v1": { accessToken: "local-v7", refreshToken: "local-v7-r", expiresAt: 4102444800000, user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: CL } },
  "mike:premium-paywall:v1": { variant: "claim", firstShownAt: CL, dismissedAt: CL, claimedAt: CL },
  "mike:favourite-foods:v1": ["usda-173904", "usda-173424", "usda-171705", "usda-173944", "usda-169097"].map((foodId, i) => ({ foodId, name: foodId, starredAt: 100 - i })),
  "mike.v7.buddy": { buddy: "cap", glp1: "no", glp1Schedule: null, introDone: true, agentRowDismissed: true },
};

const scenarios = {
  // Create a food: Log food -> Quick Add tab; type the name and brand, focus the brand field.
  async createFood(page, shot) {
    await page.click('[data-testid="ms-add-button"]');
    await page.waitForSelector('[data-testid="v7-log-food"]');
    await page.click('[data-testid="ql-tab-quick-add"]');
    await page.waitForSelector("text=Create a food");
    await page.fill('input[aria-label="Food name"]', "Sprouts mct");
    await page.fill('input[aria-label="Brand (optional)"]', "Sprouts").catch(() => {});
    await page.focus('input[aria-label="Brand (optional)"]').catch(() => {});
    await page.waitForTimeout(300);
    await shot("create-food-focus");
    const m = await page.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left * 10) / 10, r: Math.round((window.innerWidth - b.right) * 10) / 10, w: Math.round(b.width) }; };
      const body = document.querySelector(".mike-add-sheet-body"); const cs = body ? getComputedStyle(body) : null;
      return { vw: window.innerWidth, bodyPad: cs ? [cs.paddingLeft, cs.paddingRight] : null, field: r('input[aria-label="Food name"]'), brand: r('input[aria-label="Brand (optional)"]'), pill: r(".mike-barcode-pill"), amount: r(".amount-grid") };
    });
    console.log(JSON.stringify(m));
  },
  // Log food with the When control and kcal on rows; then the amount screen.
  async logFood(page, shot) {
    await page.click('[data-testid="ms-add-button"]');
    await page.waitForSelector('[data-testid="v7-log-food"]');
    await page.waitForTimeout(400);
    await shot("log-food");
    await page.click('[data-testid="ql-time"]');
    await page.waitForSelector('[data-testid="ql-when-sheet"]');
    await page.waitForTimeout(400);
    await shot("when-sheet");
  },
};

scenarios.amount = async (page, shot) => {
  await page.click('[data-testid="ms-add-button"]');
  await page.waitForSelector('[data-testid="v7-log-food"]');
  await page.locator('[data-testid="v7-food-row"] .v7-food-main').first().click();
  await page.waitForSelector('[data-testid="portion-amount-input"]');
  await page.waitForTimeout(500);
  await shot("amount");
  await page.fill('[data-testid="portion-amount-input"]', "");
  await page.waitForTimeout(400);
  await shot("amount-error");
  const m = await page.evaluate(() => {
    const err = document.querySelector(".v7-error"); const bar = document.querySelector(".mike-add-sheet-footer");
    const e = err?.getBoundingClientRect(); const b = bar?.getBoundingClientRect();
    return { errBottom: e && Math.round(e.bottom), barTop: b && Math.round(b.top), vh: window.innerHeight };
  });
  console.log("amount-error", JSON.stringify(m));
  await page.fill('[data-testid="portion-amount-input"]', "250");
  await page.waitForTimeout(300);
  await shot("amount-250");
  await page.click('[data-testid="ql-time"]');
  await page.waitForSelector('[data-testid="portion-when-sheet"]');
  await page.waitForTimeout(400);
  await shot("amount-when-sheet");
};
scenarios.landing = async (page, shot) => {
  await page.click('[data-testid="ms-add-button"]');
  await page.waitForSelector('[data-testid="v7-log-food"]');
  await page.locator("button.v7-add").first().click();
  await page.waitForTimeout(200);
  await page.click('[data-testid="ql-time"]');
  await page.waitForSelector('[data-testid="ql-when-sheet"]');
  await page.click('[data-testid="ql-when-sheet"] [role="radio"][data-meal="dinner"]');
  await page.click('[data-testid="ql-when-sheet"] .v7-when-done');
  await page.waitForTimeout(300);
  await page.click('[data-testid="quick-log-commit"]');
  await page.waitForSelector('[data-landed="true"]', { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(500);
  await shot("landed");
  const m = await page.evaluate(() => {
    const row = document.querySelector('[data-landed="true"]'); const sc = document.querySelector(".scroll-viewport");
    const r = row?.getBoundingClientRect(); const s = sc?.getBoundingClientRect();
    return { found: !!row, rowCenterPct: r && s ? Math.round(((r.top + r.height / 2 - s.top) / s.height) * 100) : null, scrollTop: sc && Math.round(sc.scrollTop), meal: row?.closest("[data-meal]")?.getAttribute("data-meal") };
  });
  console.log("landing", JSON.stringify(m));
  await page.waitForTimeout(2200);
  await shot("after-highlight");
};

const browser = await webkit.launch();
for (const scheme of ["light", "dark"]) {
  for (const name of Object.keys(scenarios)) {
    if (want && !want.includes(name)) continue;
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, colorScheme: scheme, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.addInitScript((s) => { try { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); } catch {} }, seed);
    await page.goto(base, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    const shot = (tag) => page.screenshot({ path: `${outDir}/${name}-${tag}-${scheme}.png` });
    try { await scenarios[name](page, shot); } catch (e) { console.log(`${scheme} ${name} failed: ${e.message.split("\n")[0]}`); await shot("failed"); }
    await ctx.close();
  }
}
await browser.close();
