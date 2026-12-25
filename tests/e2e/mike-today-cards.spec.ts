import { expect, test, type Page } from "@playwright/test";
import { openMike, openTab, TODAY } from "./trainTrendsSeed";

/* Bar and Ring as they were when they said what is left (the first design argument, docs/design/today-card-debate-2026-12-24.md), on real data. They open
 * from the address as bar-left and ring-left; mike-today-eaten.spec.ts has the cards that replaced them.
 * Preview only (src/lib/canvasPreview.ts); mike-canvas-dashboards.spec.ts holds the shipped app to what it was. */

type Day = "usual" | "over" | "empty" | "nogoals";
/** Opens Today with a card picked, then swaps in the day: dinner not logged yet, twice the food, nothing, or no goals. */
async function openCard(page: Page, card: "bar" | "ring", day: Day = "usual", options: Parameters<typeof openMike>[1] = {}) {
  await page.addInitScript(card => sessionStorage.setItem("mike:canvas-preview", card), `${card}-left`);
  await openMike(page, options);
  await page.evaluate(({ day, TODAY }) => {
    // From the first seed every time, so one test can walk through several days.
    if (!sessionStorage.getItem("first")) sessionStorage.setItem("first", localStorage.getItem("bloom:v1")!);
    const s = JSON.parse(sessionStorage.getItem("first")!), today = (e: { date: string }) => e.date === TODAY;
    s.diary = s.diary.filter((e: { date: string; meal: string }) => !today(e) || (day !== "empty" && e.meal !== "dinner")).map((e: { date: string; grams: number }) => today(e) && day === "over" ? { ...e, grams: Math.round(e.grams * 2.09) } : e);
    localStorage.setItem("bloom:v1", JSON.stringify(s));
    localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify(day === "nogoals" ? { version: 1, goal: "track-only" } : { version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } }));
  }, { day, TODAY });
  await page.reload();
  const found = page.getByTestId("canvas-today");
  await expect(found).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
  return found;
}
const number = (text: string | null) => Number(text!.replace(/[^\d]/g, ""));
/** Added up in the picture, in calories: how much is colored out of the part that stands for the goal. */
const colored = (page: Page) => page.locator(".cvb-food").first().evaluate(el => [...el.children].reduce((sum, i) => sum + i.getBoundingClientRect().width, 0) / el.getBoundingClientRect().width);

for (const card of ["bar", "ring"] as const) {
  test(`${card}: changes the top card and nothing else on Today`, async ({ page }) => {
    await openCard(page, card);
    await expect(page.locator(".mike-bento-score")).toHaveCount(0);
    await expect(page.locator(".mike-meal")).toHaveCount(4);
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await openTab(page, "Trends");
    await expect(page.getByTestId("chart-bento")).toBeVisible();
    await expect(page.locator(".cv")).toHaveCount(0);
  });

  test(`${card}: the numbers agree with the meals below`, async ({ page }) => {
    const box = await openCard(page, card), meals = number(await page.locator(".mike-today-meals .mike-today-meta").first().textContent());
    const left = number(await box.locator("b").first().textContent());
    await expect(box.getByRole("img")).toHaveAccessibleName(`${meals.toLocaleString("en-US")} of ${(meals + left).toLocaleString("en-US")} calories eaten`);
    await expect(box).toContainText("calories left");
  });

  test(`${card}: vitamins and minerals open from the card`, async ({ page }) => {
    const box = await openCard(page, card), micros = box.getByRole("button", { name: /of 28\s+vitamins and minerals/ });
    await micros.click();
    await expect(page.getByRole("dialog").or(page.locator(".sheet, .mike-sheet")).first()).toBeVisible();
  });

  test(`${card}: over, nothing logged, no goals and a finished day say so`, async ({ page }) => {
    test.slow(); // four full loads
    const over = await openCard(page, card, "over");
    await expect(over).toContainText("calories over");
    await expect(over).toContainText(/Protein\s*\d+ g over/);
    const empty = await openCard(page, card, "empty");
    await expect(empty).toContainText("calories left");
    await expect(empty.locator("[data-macro=protein]")).toHaveCount(0);
    const free = await openCard(page, card, "nogoals");
    await expect(free).toContainText(card === "bar" ? "calories eaten" : "Eaten, no goals set");
    await expect(free).not.toContainText(/left|over|Goal/);
    const past = await openCard(page, card);
    await page.getByRole("button", { name: /December 21|Dec 21|Mon.*21/ }).first().click();
    await expect(past).toContainText(/calories (under|over)/);
    await expect(past).not.toContainText("left");
  });

  test(`${card}: a narrow phone, large text and Reduce Motion`, async ({ page }) => {
    test.slow();
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(String(e)));
    for (const day of ["usual", "over", "empty"] as const) {
      const box = await openCard(page, card, day, { reduced: true });
      await page.setViewportSize({ width: 320, height: 640 });
      for (const size of ["100%", "130%"]) {
        await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
        expect(await box.evaluate(el => Math.max(...[...el.querySelectorAll("*")].filter(e => !e.closest(".cv-said, svg")).map(e => e.getBoundingClientRect().right)) - el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
      }
      await expect(box).not.toContainText(/NaN|undefined|null|Infinity/);
      expect(await page.evaluate(() => document.getAnimations().filter(a => (a.effect as KeyframeEffect | null)?.target?.closest(".cv")).length)).toBe(0);
    }
    expect(errors).toEqual([]);
  });
}

test("bar: the empty part is what is left, and food past the goal comes out behind Mike", async ({ page }) => {
  const box = await openCard(page, "bar"), [eaten, goal] = (await box.getByRole("img").getAttribute("aria-label"))!.split(" of ").map(number);
  await expect.poll(() => colored(page)).toBeCloseTo(eaten! / goal!, 2);
  await openCard(page, "bar", "over");
  await expect.poll(() => colored(page)).toBeCloseTo(1, 2);
  const [mike, past] = [await page.locator(".cvb-mike").boundingBox(), await page.locator(".cvb-past").boundingBox()];
  expect(past!.x).toBeGreaterThan(mike!.x + mike!.width);
});

test("bar: a tap swaps left for eaten and the card remembers", async ({ page }) => {
  const box = await openCard(page, "bar"), swap = box.getByRole("button", { name: /calories left/ });
  await expect(box).toContainText(/Protein\s*\d+ g left/);
  // Anywhere on the card, not only the words.
  const bar = (await box.locator(".cvb-bar").boundingBox())!;
  await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await expect(swap).toHaveCount(0);
  await expect(box).toContainText("calories eaten");
  await expect(box).not.toContainText("g left");
  await page.reload();
  await expect(page.getByTestId("canvas-today")).toContainText("calories eaten");
});
