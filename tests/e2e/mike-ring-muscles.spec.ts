import { expect, test, type Page } from "@playwright/test";
import { openMike, openTab, type SeedOptions } from "./trainTrendsSeed";

/* The muscle map page in the Ring language. Preview only (src/lib/canvasPreview.ts). It has to say everything the shipped page says, and more. */

async function openMuscles(page: Page, options: SeedOptions = {}, before?: (page: Page) => Promise<void>, canvas = "ring") {
  await page.addInitScript(canvas => { sessionStorage.setItem("mike:canvas-preview", canvas); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, canvas);
  await openMike(page, { reduced: true, ...options });
  await openTab(page, "Train");
  await before?.(page);
  await page.getByRole("button", { name: "Muscle map", exact: true }).click();
  await expect(page.locator(canvas === "off" ? ".tr-muscles-page .tr-mmap-muscle[data-muscle]" : "[data-testid=canvas-muscles] .tr-mmap-muscle[data-muscle]").first()).toBeVisible();
  return page.getByTestId("canvas-muscles");
}
const chest = (page: Page) => page.locator('.tr-muscles-page [data-muscle="chest"][role=button]').first();
const levels = (page: Page) => page.locator(".tr-muscles-page .tr-mmap-muscle[data-muscle]").evaluateAll(all => all.map(e => `${e.getAttribute("data-muscle")}:${e.getAttribute("data-level")}`));
const view = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).click();

test("the figures and the picked muscle say what the shipped page says, in every view", async ({ page, browser, baseURL }) => {
  test.slow();
  const map = await openMuscles(page);
  const shipped = await (await browser.newContext({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })).newPage();
  await openMuscles(shipped, {}, undefined, "off");
  for (const [here, there] of [["Workout", "Workout"], ["Week", "Weekly"], ["Month", "Monthly"]] as const) {
    await view(page, here);
    await shipped.getByTestId("train-muscle-map-scope").getByText(there, { exact: true }).click();
    await expect.poll(async () => (await levels(page)).join() === (await levels(shipped)).join(), here).toBe(true);
  }
  await chest(page).click();
  await chest(shipped).click();
  // Percent and sets this week and this month.
  const said = await shipped.locator(".tr-inspector-period").evaluateAll(all => all.map(e => [e.querySelector("b")!.textContent, e.querySelector("small")!.textContent]));
  expect(await map.locator(".cvg-one .cvg-grid li").evaluateAll(all => all.map(e => [e.querySelector("b")!.textContent, e.querySelector("small")!.textContent]))).toEqual(said);
  await shipped.context().close();
});

test("a tap on Muscles opens the week Train is on, with its percent of muscles worked", async ({ page }) => {
  const map = await openMuscles(page, {}, async p => { await p.getByRole("button", { name: "Previous week" }).click(); await p.getByRole("button", { name: "Previous week" }).click(); });
  await expect(map.locator(".cvg-step")).toContainText("2 weeks ago Dec 7 – 13");
  const chart = map.getByRole("slider"), worked = Number(await map.getByTestId("muscles-all").locator("li").nth(2).locator("b").textContent());
  await expect(chart).toHaveAttribute("aria-valuetext", `2 weeks ago, Dec 7 – 13: ${worked} of 14 muscles, ${Math.round(worked / 14 * 100)}%`);
  await expect(chart.locator("[data-on] b")).toHaveText(`${Math.round(worked / 14 * 100)}%`);
  expect(new Set(await page.locator(".tr-muscles-page [data-muscle]").evaluateAll(all => all.filter(e => e.getAttribute("data-level") !== "0").map(e => e.getAttribute("data-muscle")))).size).toBe(worked);
  // Every percent on the wheel and in the table is a part of the same whole.
  const sum = async (what: string) => (await map.locator(what).allTextContents()).reduce((n, t) => n + parseInt(t), 0);
  for (const what of [".cvg-wheel b", ".cvg-table b"]) expect(Math.abs(await sum(what) - 100), what).toBeLessThanOrEqual(6);
  await page.locator(".tr-hist-back").click();
  await expect(page.getByTestId("train-week")).toHaveAccessibleName("2 weeks ago, Dec 7 – 13");
});

test("the arrows and the bars pick the period, and the other views follow it", async ({ page }) => {
  const map = await openMuscles(page), step = map.locator(".cvg-step"), chart = map.getByRole("slider"), next = map.getByRole("button", { name: /^Next/ });
  await expect(next).toBeDisabled();
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.boundingBox())!;
  await page.mouse.click(box.x + box.width / 12, box.y + 60);
  await expect(step).toContainText("5 weeks ago Nov 16 – 22");
  await chart.press("ArrowRight");
  await expect(step).toContainText("4 weeks ago Nov 23 – 29");
  await view(page, "Month");
  await expect(step).toContainText("November");
  await map.getByRole("button", { name: "Previous month" }).click();
  await expect(step).toContainText("October");
  await view(page, "Workout");
  await expect(step).toContainText(/(Push|Pull|Leg) day \w+, Oct (2\d|3\d)/);
  await expect(next).toBeEnabled();
  // Further back than the six bars: the next six.
  await view(page, "Week");
  for (let i = 0; i < 6; i++) await map.getByRole("button", { name: "Previous week" }).click();
  await expect(chart.locator("[data-on]")).toHaveCount(1);
  await expect(chart.locator(":scope > span")).toHaveCount(6);
});

test("one muscle: its percent each week, its exercises, and back to all", async ({ page }) => {
  test.slow();
  const map = await openMuscles(page);
  await map.getByRole("button", { name: "Previous week" }).click();
  await chest(page).click();
  await expect(map.getByTestId("muscles-history").getByRole("heading")).toHaveText("Chest each week");
  await expect(map.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Last week, Dec 14 – 20: \d+% of the sets$/);
  const row = map.locator('.cvg-table [aria-pressed="true"]');
  await expect(row).toContainText("Chest");
  await expect(row.locator("b")).toHaveText((await map.locator(".cvg-one .cvg-grid b").first().textContent())!);
  const exercise = map.locator(".cvg-by button").first(), name = (await exercise.locator("span").first().textContent())!;
  await exercise.click();
  await expect(page.locator(".tr-page").first()).toContainText(name);
  await page.locator(".tr-page button").first().click();
  // Back where it was: the same week and muscle.
  await expect(map.locator(".cvg-step")).toContainText("Last week");
  await expect(map.getByTestId("muscles-one").getByRole("heading")).toHaveText("Chest");
  // From the table, too, and Show all lets go.
  await map.locator(".cvg-table button", { hasText: "Biceps" }).click();
  await expect(map.getByTestId("muscles-one").getByRole("heading")).toHaveText("Biceps");
  await expect(map.getByTestId("muscles-map")).toBeInViewport();
  await map.getByRole("button", { name: "Show all" }).click();
  await expect(map.getByTestId("muscles-all")).toBeVisible();
  await expect(map.getByTestId("muscles-history").getByRole("heading")).toHaveText("Muscles worked each week");
});

test("nothing logged, small phones and large text", async ({ page }) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(String(e)));
  const map = await openMuscles(page, { empty: true });
  await expect(map).toContainText("No workouts logged this week yet.");
  await view(page, "Workout");
  await expect(map).toContainText("Finish a workout and the muscles it worked light up here.");
  await expect(map.getByRole("button", { name: "Previous workout" })).toBeDisabled();
  await chest(page).click();
  await expect(map).not.toContainText(/NaN|undefined|null|Infinity/);
  const other = await page.context().browser()!.newContext({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, baseURL: new URL(page.url()).origin }), full = await other.newPage();
  full.on("pageerror", e => errors.push(String(e)));
  const filled = await openMuscles(full);
  for (const [width, size] of [[390, "100%"], [375, "100%"], [320, "100%"], [320, "130%"]] as const) for (const scope of ["Workout", "Week", "Month"]) {
    await full.setViewportSize({ width, height: 700 });
    await full.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
    await view(full, scope);
    expect(await filled.locator(".cv-card").evaluateAll(all => Math.max(...all.map(c => Math.max(...[...c.querySelectorAll("*")].filter(e => !e.closest("svg")).map(e => e.getBoundingClientRect().right)) - c.getBoundingClientRect().right))), `${width} ${size} ${scope}`).toBeLessThanOrEqual(0);
  }
  await expect(filled).not.toContainText(/NaN|undefined|null|Infinity/);
  expect(errors).toEqual([]);
  await other.close();
});

test("without the preview it is the shipped page", async ({ page }) => {
  await openMuscles(page, {}, undefined, "off");
  await expect(page.getByTestId("train-muscle-map")).toBeVisible();
  await expect(page.getByTestId("canvas-muscles")).toHaveCount(0);
});
