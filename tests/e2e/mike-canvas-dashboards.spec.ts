import { expect, test, type Page } from "@playwright/test";
import { openMike, openTab } from "./trainTrendsSeed";

/* The easy-to-read dashboard previews (H Numbers, J Next, K Week; src/lib/canvasPreview.ts) on real data. Nothing here ships:
 * the first test holds the app people use to exactly what it was. */

const pick = (page: Page, design: string | null) => page.addInitScript(design => {
  if (design) sessionStorage.setItem("mike:canvas-preview", design);
  localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify({ version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } }));
}, design);
/** Dinner not logged yet, as at half past five. */
const beforeDinner = async (page: Page) => {
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("bloom:v1")!); s.diary = s.diary.filter((e: { date: string; meal: string }) => e.date !== "2026-12-22" || e.meal !== "dinner"); localStorage.setItem("bloom:v1", JSON.stringify(s)); });
  await page.reload();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
};
const number = (text: string | null) => Number(text!.replace(/[^\d]/g, ""));

test("the comparison layout retains the original Today and Trends", async ({ page }) => {
  await pick(page, "off");
  await page.addInitScript(() => sessionStorage.setItem("mike:canvas-preview:bare", "1"));
  await openMike(page);
  await expect(page.locator(".mike-bento-score")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".canvas-switch, .cv")).toHaveCount(0);
  await openTab(page, "Trends");
  await expect(page.getByTestId("chart-bento")).toBeVisible();
  await expect(page.locator(".cv")).toHaveCount(0);
});

test("the switch offers the four cards and goes back to Now", async ({ page }) => {
  await pick(page, "off");
  await openMike(page);
  const choices = page.getByRole("radiogroup", { name: "Canvas preview" });
  await expect(choices.getByRole("radio")).toHaveText(["Now", "Ring", "Bar", "Rider", "Lanes"]);
  for (const name of ["Ring", "Bar", "Rider", "Lanes"]) {
    await choices.getByRole("radio", { name }).click();
    await expect(page.getByTestId("canvas-today")).toBeVisible();
  }
  await choices.getByRole("radio", { name: "Now" }).click();
  await expect(page.locator(".mike-bento-score")).toBeVisible();
  // Everything the preview put in the top bar goes with it.
  await expect(page.locator(".dc")).toHaveCount(0);
  await expect(page.locator(".mike-today-head")).toBeVisible();
});

test("the earlier rounds still open from the address", async ({ page }) => {
  await openMike(page);
  for (const design of ["g", "h", "j", "k"]) {
    await page.goto(`/?canvas=${design}`);
    await expect(page.getByTestId("canvas-today")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".cv-card")).toHaveCount(0);
  }
});

test("Numbers: eaten and left add up to the goal on every row", async ({ page }) => {
  await pick(page, "h");
  await openMike(page);
  await beforeDinner(page);
  const rows = page.locator(".ez-table tbody tr");
  await expect(rows).toHaveCount(4);
  for (const row of await rows.all()) {
    const [eaten, goal, left] = await row.locator("td").allTextContents();
    expect(number(eaten!) + (/over/.test(left!) ? -1 : 1) * number(left!), `${eaten} ${goal} ${left}`).toBe(number(goal!));
  }
  await openTab(page, "Trends");
  await page.getByRole("button", { name: /^Calories/ }).click();
  await expect(page.locator("#nb-calories [role=slider]")).toBeVisible();
});

test("Next: logs the usual dinner in one tap and the numbers follow", async ({ page }) => {
  await pick(page, "j");
  await openMike(page);
  await beforeDinner(page);
  const big = page.locator(".ez-hero .ez-big");
  await expect(big).toContainText("calories left");
  await expect(page.getByRole("button", { name: "Add to Dinner" }).first()).toBeVisible();
  const before = number(await big.textContent()), again = page.getByRole("button", { name: /^Log Dinner: Same as last time/ }), adds = number((await again.locator("b").textContent()));
  await again.click();
  await expect(page.locator(".ez-hero .cv-cta")).toHaveCount(0);
  await expect.poll(async () => Math.abs(Math.abs(number(await big.textContent())) - Math.abs(before - adds))).toBeLessThanOrEqual(1);
  await expect(page.locator('[aria-controls="nx-dinner"]')).toContainText("Chicken breast, Avocado");
});

test("Week: a bar opens its day and the view keeps eaten or left", async ({ page }) => {
  await pick(page, "k");
  await openMike(page);
  const bars = page.locator(".ez-week button");
  await expect(bars).toHaveCount(7);
  const amount = await bars.nth(3).locator(".ez-amount").textContent();
  await bars.nth(3).click();
  await expect(bars.nth(3)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".ez-big")).toContainText(amount!);
  await page.getByRole("radio", { name: "Left" }).click();
  await expect(page.locator(".ez-big")).toContainText(/calories (under|over)/);
  await page.getByRole("button", { name: "The week before" }).click();
  await expect(page.locator(".ez-between p")).toHaveText("Dec 9 to Dec 15");
  await expect(page.locator(".mike-meal").first()).toBeVisible();
});

for (const design of ["h", "j", "k"]) test(`${design}: an empty diary, a narrow phone and Reduce Motion`, async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(String(e)));
  await pick(page, design);
  await openMike(page, { empty: true, reduced: true });
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tab of ["today", "trends"] as const) {
    if (tab === "trends") await openTab(page, "Trends");
    await expect(page.getByTestId(`canvas-${tab}`).first()).toBeVisible();
    await expect(page.locator(".cv").first()).not.toContainText(/NaN|undefined|null|Infinity/);
    expect(await page.locator(".mike-refresh-surface > .scroll-viewport").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.getAnimations().filter(a => (a.effect as KeyframeEffect | null)?.target?.closest(".cv")).length)).toBe(0);
  }
  expect(errors).toEqual([]);
});
