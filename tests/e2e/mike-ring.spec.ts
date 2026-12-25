import { expect, test, type Page } from "@playwright/test";
import { addGlucose } from "./glucoseSeed";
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

test("the comparison layout still opens the original Micros page", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mike:canvas-preview", "off"));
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

/** What an open card says, without the day and score Ring adds above it. */
const said = (page: Page, id: string) => page.getByTestId(`${id}-expanded`).evaluate(el => { const copy = el.cloneNode(true) as HTMLElement; copy.querySelectorAll(".tt-grid--ghost, .cvg-when").forEach(x => x.remove()); return copy.textContent; });
const TILES = [
  ["charts-card-macros", "See macros over time", "macros-detail-page"], ["charts-card-micros", "See every nutrient", "micros-detail-page"], ["charts-card-weight", "See weight history", "weight-detail-page"],
  ["charts-card-sleep", "See sleep details", "sleep-analysis-screen"], ["charts-card-glucose", "See glucose details", "glucose-detail-page"],
] as const;

test("Trends: each tile opens the same full card as the shipped app, and the page behind it", async ({ page, browser, baseURL }) => {
  test.slow();
  const shipped = await (await browser.newContext({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })).newPage();
  for (const [p, canvas] of [[shipped, "off"], [page, "ring"]] as const) {
    await p.addInitScript(canvas => { sessionStorage.setItem("mike:canvas-preview", canvas); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, canvas);
    await openMike(p, { reduced: true });
    await addGlucose(p);
    await p.reload();
    await expect(p.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
    await openTab(p, "Trends");
  }
  await expect(page.getByTestId("canvas-trends")).toBeVisible();
  // Every row is called by the words on it, and its words stay clear of its small chart.
  const rows = await page.locator(".cvg-trends .cvg-line").evaluateAll(all => all.map(row => { const words = document.createRange(); words.selectNodeContents(row.firstElementChild!); const parts = [...row.querySelectorAll("span, b")].map(p => p.innerHTML.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
    return { name: row.getAttribute("aria-label"), words: parts.join(" "), gap: row.querySelector(".cvg-spark")!.getBoundingClientRect().left - words.getBoundingClientRect().right }; }));
  expect(rows).toHaveLength(4);
  for (const row of rows) { expect(row.name).toBe(row.words); expect(row.gap, row.words).toBeGreaterThanOrEqual(0); }
  for (const [id, link, detail] of TILES) {
    for (const p of [shipped, page]) { await p.getByTestId(id).click(); await expect(p.getByTestId(`${id}-expanded`)).toBeVisible(); }
    await expect.poll(async () => await said(page, id) === await said(shipped, id), id).toBe(true);
    if (id === "charts-card-micros") await expect(page.getByTestId(`${id}-expanded`)).toContainText(/Score \d+ of 100/);
    await page.getByRole("button", { name: link }).click();
    await expect(page.getByTestId(detail)).toBeVisible();
    // Back to the open card, then to the row it grew from.
    await page.getByRole("button", { name: "Back" }).last().click();
    await expect(page.getByTestId(detail)).toHaveCount(0);
    for (const p of [shipped, page]) { await p.getByTestId(`${id}-expanded`).getByRole("button", { name: "Close" }).click(); await expect(p.getByTestId(`${id}-expanded`)).toHaveCount(0); }
    await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId(id)).toBeFocused();
  }
  // The eight weeks of training, on the shipped page itself, are behind Lifted.
  const chart = (p: Page) => p.getByTestId("trends-training-overlay");
  await page.getByTestId("trends-lifted").click();
  await expect(chart(page)).toBeVisible();
  await chart(shipped).scrollIntoViewIfNeeded();
  for (const tab of ["Sleep", "Protein", "Calories", "Weight"]) {
    for (const p of [shipped, page]) await chart(p).getByRole("radio", { name: tab }).or(chart(p).getByRole("tab", { name: tab })).or(chart(p).getByRole("button", { name: tab, exact: true })).first().click();
    await expect.poll(async () => await chart(page).textContent() === await chart(shipped).textContent(), tab).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(chart(page)).toHaveCount(0);
  await shipped.context().close();
});

test("Trends: the small squares, Log weight and a tile without Apple Health", async ({ page }) => {
  test.slow();
  await openTrends(page, { health: false });
  await page.getByRole("button", { name: "Log weight" }).click();
  await expect(page.getByTestId("weight-log-screen")).toBeVisible();
  await page.getByTestId("weight-log-back").click();
  await expect(page.getByTestId("weight-log-screen")).toHaveCount(0);
  for (const id of ["trends-lifts", "trends-consistency", "trends-muscle-focus"]) {
    await page.getByTestId(id).click();
    await expect(page.getByTestId(`${id}-expanded`)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId(`${id}-expanded`)).toHaveCount(0);
  }
  await page.getByTestId("charts-card-sleep").click();
  await expect(page.getByTestId("charts-card-sleep-expanded").getByRole("button", { name: "Connect Apple Health" })).toBeVisible();
});

test("Trends: a card grows out of its row and lands on it again", async ({ page }) => {
  await openTrends(page, { reduced: false });
  await page.waitForTimeout(400);
  const row = page.getByTestId("charts-card-weight"), at = (await row.boundingBox())!;
  await row.click();
  await expect(row).toBeHidden();
  // Closing mid-way, too: the row is back before the card has gone.
  await page.getByTestId("charts-card-weight-expanded").getByRole("button", { name: "Close" }).click();
  await expect(row).toBeVisible();
  await expect(page.getByTestId("charts-card-weight-overlay")).toHaveCount(0);
  expect(await row.boundingBox()).toEqual(at);
});

test("Today: the whole card opens what the shipped card opens, and the rest of the page still answers", async ({ page }) => {
  test.slow();
  await openRing(page);
  // On the ring itself, far from the button that answers for the card.
  const ring = (await page.locator(".cvg-ring").first().boundingBox())!;
  await page.mouse.click(ring.x + 60, ring.y + 60);
  await expect(page.getByTestId("micros-detail-page")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).last().click();
  await expect(page.getByTestId("micros-detail-page")).toHaveCount(0);
  await page.locator(".ms-dock .nav-item, nav.bottom-nav .nav-item").first().click();
  await expect(page.getByTestId("canvas-today")).toBeVisible();
  await page.getByRole("button", { name: /^Oatmeal, cooked with water, logged/ }).click();
  await expect(page.getByRole("dialog").last()).toContainText("Oatmeal");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("canvas-today")).toBeVisible();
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
