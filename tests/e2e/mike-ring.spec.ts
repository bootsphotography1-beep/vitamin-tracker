import { expect, test, type Page } from "@playwright/test";
import { openMike, openTab, TODAY } from "./trainTrendsSeed";

/* Ring, the design Fin picked: what is behind "Score & vitamins", and Trends in the same style. Preview only (src/lib/canvasPreview.ts).
 * The Today card itself is held in mike-today-eaten.spec.ts, the shipped app in mike-canvas-dashboards.spec.ts. */

const number = (text: string | null) => Number(text!.replace(/[^\d]/g, ""));
async function openRing(page: Page, options: Parameters<typeof openMike>[1] = {}, day: "usual" | "empty" | "nogoals" = "usual") {
  await page.addInitScript(() => { sessionStorage.setItem("mike:canvas-preview", "ring"); });
  await openMike(page, { reduced: true, ...options });
  await page.evaluate(({ day, TODAY }) => {
    const s = JSON.parse(localStorage.getItem("bloom:v1")!);
    s.diary = s.diary.filter((e: { date: string; meal: string }) => day !== "empty" && (e.date !== TODAY || e.meal !== "dinner"));
    localStorage.setItem("bloom:v1", JSON.stringify(s));
    localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify(day === "nogoals" ? { version: 1, goal: "track-only" } : { version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } }));
  }, { day, TODAY });
  await page.reload();
  await expect(page.getByTestId("canvas-today")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
}
async function openTrends(page: Page, ...rest: [Parameters<typeof openMike>[1]?, ("usual" | "empty" | "nogoals")?]) {
  await openRing(page, ...rest);
  await openTab(page, "Trends");
  const trends = page.getByTestId("canvas-trends");
  await expect(trends).toBeVisible();
  return trends;
}
const kcal = async (page: Page) => number(await page.locator(".cvg-ring b").first().textContent());
/** Taps the middle of a bar. */
const tapBar = async (page: Page, i: number, of: number) => { const box = (await page.locator(".cvg-bars").boundingBox())!; await page.mouse.click(box.x + box.width * (i + .5) / of, box.y + box.height / 2); };

test("one tap from Today: the score, all three groups and every nutrient", async ({ page }) => {
  await openRing(page);
  const card = page.getByTestId("canvas-today"), more = card.getByRole("button");
  await expect(more).toHaveCount(1);
  await expect(more).toHaveText("Score & vitamins");
  // No face, no leaves: one ring and nothing else drawn on it.
  await expect(card.locator("svg path")).toHaveCount(1); // the button's arrow
  // The columns line up: amounts end at one edge, goals at another.
  for (const cell of ["b", "small"]) expect(new Set(await card.locator(`.cvg-grid ${cell}`).evaluateAll(all => all.map(e => Math.round(e.getBoundingClientRect().right)))).size).toBe(1);
  const rows = await card.locator(".cvg-grid b").evaluateAll(all => all.map(e => e.getBoundingClientRect().y));
  expect(rows[1]! - rows[0]!).toBeCloseTo(rows[2]! - rows[1]!, 1);
  await more.click();
  const score = page.getByTestId("canvas-score");
  await expect(score).toContainText("Today");
  await expect(score.getByRole("img")).toHaveAccessibleName(/^Score \d+ of 100$/);
  for (const [name, total] of [["Vitamins", 14], ["Minerals", 12], ["Electrolytes", 2]] as const) {
    const group = score.getByRole("listitem").filter({ hasText: name });
    await expect(group).toContainText(new RegExp(`\\d+ of ${total}`));
    await expect(group.locator("u")).toHaveCount(total);
    await expect(group.locator("u[data-on]")).toHaveCount(number(await group.locator("b").textContent()));
  }
  // Under it, the page that ships: each vitamin, mineral and electrolyte by name.
  for (const name of ["Vitamin A", "Vitamin D", "Iron", "Potassium", "Sodium"]) await expect(page.getByTestId("micros-detail-page").getByText(name, { exact: true }).first()).toBeAttached();
});

test("without the preview the Micros page has nothing new on it", async ({ page }) => {
  await openMike(page);
  await openTab(page, "Trends");
  await page.getByTestId("chart-bento").getByRole("button", { name: /micros/i }).first().click();
  await expect(page.getByTestId("canvas-score")).toHaveCount(0);
});

test("Trends: the average day is the average of the days under it, without today", async ({ page }) => {
  test.slow();
  const trends = await openTrends(page), average = await kcal(page);
  await expect(trends).toContainText("6 days logged");
  const each: number[] = [];
  for (let i = 0; i < 7; i++) { await tapBar(page, i, 7); await expect(page.locator(".cvg-axis [data-on]")).toHaveCount(1); each.push(await kcal(page)); }
  expect(Math.abs(each.slice(0, 6).reduce((a, b) => a + b, 0) / 6 - average)).toBeLessThanOrEqual(1);
  expect(each[6]).toBe(number((await page.locator(".cvg-ring").first().getAttribute("aria-label"))!.split(" of ")[0]!));
  await page.getByRole("button", { name: "Show average" }).click();
  expect(await kcal(page)).toBe(average);
  // Bars and goal line share one scale.
  const [bar, line] = await page.evaluate(() => { const box = document.querySelector(".cvg-bars")!.getBoundingClientRect(); return [document.querySelector(".cvg-bars i")!.getBoundingClientRect().height, box.bottom - document.querySelector(".cvg-bars em")!.getBoundingClientRect().bottom + 1]; });
  expect(bar! / line!).toBeCloseTo(each[0]! / 2000, 1);
});

test("Trends: 30 days and 12 weeks, arrow keys, and the date bar", async ({ page }) => {
  const trends = await openTrends(page);
  await expect(page.locator(".dc")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await page.getByRole("radio", { name: "30 days" }).click();
  await expect(page.locator(".cvg-bars > span")).toHaveCount(30);
  await page.getByRole("radio", { name: "12 weeks" }).click();
  await expect(page.locator(".cvg-bars > span")).toHaveCount(12);
  const slider = trends.getByRole("slider");
  await slider.focus();
  await page.keyboard.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", /^Week of .+ calories$/);
  await expect(trends).toContainText("Week of");
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByTestId("today-date")).toContainText("Yesterday");
  await expect(trends).toContainText("Average day");
});

test("Trends: every page behind the shipped cards is still one tap away", async ({ page }) => {
  test.slow();
  const trends = await openTrends(page);
  for (const [name, id] of [[/^Macros/, "macros-detail-page"], ["Score & vitamins", "micros-detail-page"], [/^Weight/, "weight-detail-page"]] as const) {
    await trends.getByRole("button", { name }).click();
    await expect(page.getByTestId(id)).toBeVisible();
    await page.getByRole("button", { name: "Back" }).last().click();
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
  await trends.getByRole("button", { name: /^Sleep/ }).click();
  await expect(page.getByTestId("sleep-analysis-screen")).toBeVisible();
  await page.getByTestId("sa-back").click();
  await trends.getByRole("button", { name: "Log weight" }).click();
  await expect(page.getByTestId("weight-log-screen")).toBeVisible();
  await page.getByTestId("weight-log-back").click();
  await expect(page.getByTestId("weight-log-screen")).toHaveCount(0);
  for (const tile of ["trends-lifts", "trends-consistency"]) await expect(page.getByTestId(tile)).toBeAttached();
});

for (const day of ["empty", "nogoals"] as const) test(`Trends: ${day === "empty" ? "nothing logged and no Apple Health" : "no goals"}, small phone, large text`, async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(String(e)));
  const trends = await openTrends(page, day === "empty" ? { health: false } : {}, day);
  if (day === "empty") { await expect(trends).toContainText("Nothing logged"); await expect(trends).toContainText("Connect Apple Health"); }
  else { await expect(trends).toContainText(/calories\s*a day/); await expect(page.locator(".cvg-bars em")).toHaveCount(0); }
  await expect(trends).not.toContainText(/NaN|undefined|null|Infinity/);
  for (const [width, size] of [[375, "100%"], [320, "100%"], [320, "130%"]] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
    expect(await trends.locator(".cv-card").evaluateAll(all => Math.max(...all.map(c => Math.max(...[...c.querySelectorAll("*")].filter(e => !e.closest("svg")).map(e => e.getBoundingClientRect().right)) - c.getBoundingClientRect().right))), `${width} ${size}`).toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});
