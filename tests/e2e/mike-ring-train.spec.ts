import { expect, test, type Browser, type Page } from "@playwright/test";
import { openMike, openTab, type SeedOptions } from "./trainTrendsSeed";

/* Train in the Ring language. Preview only (src/lib/canvasPreview.ts). Each way in must open exactly what it opens in the shipped app. */

async function openTrain(page: Page, options: SeedOptions = {}, canvas = "ring") {
  await page.addInitScript(canvas => { sessionStorage.setItem("mike:canvas-preview", canvas); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, canvas);
  await openMike(page, { reduced: true, ...options });
  await openTab(page, "Train");
  if (canvas !== "off") await expect(page.getByTestId("canvas-train")).toBeVisible();
  return page.getByTestId("canvas-train");
}
const shippedTrain = async (browser: Browser, baseURL: string | undefined, options: SeedOptions = {}) => {
  const page = await (await browser.newContext({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })).newPage();
  await openTrain(page, options, "off");
  return page;
};
/** The words on the page or full screen that is open, without the running clock. */
const words = (page: Page, open: string) => page.locator(open).first().evaluate(e => e.textContent!.replace(/\d+:\d\d/g, ""));
const same = async (a: Page, b: Page, open: string) => {
  for (const p of [a, b]) await expect(p.locator(open).first()).toBeVisible();
  await expect.poll(async () => await words(a, open) === await words(b, open), open).toBe(true);
};
const number = (text: string | null) => Number(text!.replace(/[^\d]/g, ""));

test("weekly stats, history, plans and settings open the shipped pages", async ({ page, browser, baseURL }) => {
  test.slow();
  await openTrain(page);
  const shipped = await shippedTrain(browser, baseURL);
  for (const [here, there, open] of [
    ["Weekly stats", /^Weekly stats/, ".tr-stats"], [/^All workouts/, "Workout history", ".tr-history"],
    ["Plans & programs", "Plans & programs", ".tr-plans-page"], ["Train settings", "Train settings", ".tr-tset-page"],
  ] as const) {
    await page.getByRole("button", { name: here }).click();
    await shipped.getByRole("button", { name: there }).click();
    await same(page, shipped, open);
    // The bar belongs to Train itself, not to the pages over it.
    await expect(page.getByTestId("train-week")).toHaveCount(0);
    await expect(page.locator(".app-header")).toBeHidden();
    for (const p of [page, shipped]) { await p.locator(`${open} button`).first().click(); await expect(p.locator(open)).toHaveCount(0); }
    await expect(page.getByTestId("train-week")).toBeVisible();
  }
  await shipped.context().close();
});

for (const [name, open] of [["Type a workout", ".tr-full"]] as const) test(`${name} opens the shipped screen`, async ({ page, browser, baseURL }) => {
  test.slow();
  await openTrain(page);
  const shipped = await shippedTrain(browser, baseURL);
  for (const p of [page, shipped]) await p.getByRole("button", { name, exact: true }).click();
  await same(page, shipped, open);
  await shipped.context().close();
});

test("Coach chat stays hidden", async ({ page }) => {
  await openTrain(page);
  await expect(page.getByTestId("train-week")).toBeVisible();
  await expect(page.getByRole("button", { name: "Coach", exact: true })).toHaveCount(0);
});

test("the ring, the numbers and the muscles are one week, and the bar changes it", async ({ page }) => {
  test.slow();
  const train = await openTrain(page), bar = page.getByTestId("train-week"), next = page.getByRole("button", { name: "Next week" });
  await expect(bar).toHaveAccessibleName("This week, Dec 21 – 27");
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(bar).toHaveAccessibleName("Last week, Dec 14 – 20");
  const days = await page.evaluate(() => [...new Set((JSON.parse(localStorage.getItem("mike:coach:v1")!).sessions as { date: string }[]).map(s => s.date).filter(d => d >= "2026-12-14" && d <= "2026-12-20"))].map(d => (new Date(d + "T12:00").getDay() + 6) % 7).sort());
  expect(await train.locator(".cvg-seven circle").evaluateAll(all => all.flatMap((c, i) => c.hasAttribute("data-on") ? [i] : []))).toEqual(days);
  await expect(train.locator(".cvg-seven b")).toHaveText(String(days.length));
  await expect(train.getByRole("img", { name: /lifts, on Monday/ })).toBeVisible();
  await expect(page.getByTestId("train-body-card")).toContainText("Dec 14 – 20");
  // Three columns, each with one edge.
  for (const cell of ["b", "small"]) expect(new Set(await train.locator(`.cvg-week .cvg-grid ${cell}`).evaluateAll(all => all.map(e => Math.round(e.getBoundingClientRect().right)))).size).toBe(1);
  const volume = number(await train.locator(".cvg-week .cvg-grid b").first().textContent());
  // A tap anywhere on the card, and the page is about the week shown.
  const ring = (await train.locator(".cvg-seven").boundingBox())!;
  await page.mouse.click(ring.x + 60, ring.y + 60);
  await expect(page.locator(".tr-stats")).toContainText("Dec 14 – 20");
  expect(number(await page.locator(".tr-stats").getByText(/^[\d,]+ kg$/).first().textContent())).toBe(volume);
  await page.locator(".tr-stats button").first().click();
  // The workout to start is about today, whatever week is shown.
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
});

/** A program picked in Plans, instead of the one everyone starts with. */
const pickPlan = async (page: Page, planId: string) => {
  await page.evaluate(planId => { const key = "mike:coach:v1"; localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), planId, day: 0 })); }, planId);
  await page.reload();
  await openTab(page, "Train");
};

test("the button says Start workout, and starts the shipped empty one", async ({ page, browser, baseURL }) => {
  test.slow();
  const train = await openTrain(page), card = page.getByTestId("train-start-card");
  await expect(card.getByRole("heading")).toHaveText("Today’s workout");
  await expect(card).toContainText("Starts blank. Add exercises as you go.");
  await expect(train).not.toContainText(/Day A|Full body|exercises?\b.*min/);
  // The big button does it, so it is not offered twice.
  await expect(card.getByRole("button")).toHaveText(["Start workout", "Type a workout", "Plans & programs"]);
  const shipped = await shippedTrain(browser, baseURL);
  await card.getByRole("button", { name: "Start workout", exact: true }).click();
  await shipped.getByRole("button", { name: "Empty workout", exact: true }).click();
  await same(page, shipped, ".tr-logger");
  await shipped.context().close();
});

test("a program somebody picked keeps its day, under the same button", async ({ page, browser, baseURL }) => {
  test.slow();
  await openTrain(page);
  await pickPlan(page, "upper-lower");
  const shipped = await shippedTrain(browser, baseURL);
  await pickPlan(shipped, "upper-lower");
  const card = page.getByTestId("train-start-card");
  await expect(card.getByRole("heading")).not.toHaveText("Today’s workout");
  await expect(card.getByRole("button", { name: /^\d+ exercises$/ })).toBeVisible();
  await expect(card.getByRole("button", { name: "Empty workout" })).toBeVisible();
  await card.getByRole("button", { name: "Start workout", exact: true }).click();
  await shipped.locator(".tr-start").getByRole("button", { name: /^Start / }).click();
  await same(page, shipped, ".tr-logger");
  await shipped.context().close();
});

test("the month unfolds from the bar: a row picks its week, All workouts opens history", async ({ page }) => {
  await openTrain(page);
  const bar = page.getByTestId("train-week"), month = page.locator(".cvg-month");
  await bar.click();
  await expect(page.locator(".dc-month")).toContainText("December20 workouts");
  await expect(month.getByRole("button", { pressed: true })).toHaveAccessibleName(/^Dec 21 – 27, 1 lifting day/);
  await expect(month.getByRole("button", { name: /^Dec 28/ })).toBeDisabled();
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.locator(".dc-month")).toContainText("November");
  await month.getByRole("button", { name: /^Nov 9 – 15/ }).click();
  await expect(bar).toHaveAccessibleName("6 weeks ago, Nov 9 – 15");
  await expect(bar).toHaveAttribute("aria-expanded", "false");
  await bar.click();
  await expect(page.locator(".dc-month")).toContainText("November");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveAttribute("aria-expanded", "false");
  await expect(bar).toBeFocused();
  await bar.click();
  await month.getByRole("button", { name: "All workouts" }).click();
  await expect(page.locator(".tr-history")).toBeVisible();
});

test("the exercises unfold in columns and each opens its own page", async ({ page }) => {
  test.slow();
  const train = await openTrain(page), fold = page.locator(".cvg-fold"), rows = train.locator(".cvg-lifts > button");
  await pickPlan(page, "upper-lower");
  const many = Number((await fold.textContent())!.match(/\d+/)![0]);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(train.locator("#cvg-lifts")).toHaveAttribute("inert", "");
  for (let i = 0; i < many; i++) {
    await fold.click();
    const name = (await rows.nth(i).locator("span").first().textContent())!;
    await rows.nth(i).click();
    await expect(page.locator(".tr-page").first()).toContainText(name);
    await page.locator(".tr-page button").first().click();
    await expect(fold).toBeVisible();
  }
});

test("a workout already running: resume it, or throw it away and get it back", async ({ page }) => {
  test.slow();
  const train = await openTrain(page, { lifts: [{ exerciseId: "barbell-bench-press", sets: 4 }, { exerciseId: "incline-dumbbell-press" }] });
  await expect(page.getByTestId("train-start-card")).toContainText("Push day0 of 7 sets");
  await expect(page.getByRole("button", { name: "Empty workout" })).toHaveCount(0);
  await page.getByRole("button", { name: "Resume workout", exact: true }).click();
  await expect(page.locator(".tr-logger")).toContainText("Push day");
  await page.reload();
  await openTab(page, "Train");
  await page.getByRole("button", { name: "Discard workout" }).click();
  await expect(train).toContainText("Start workout");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".tr-logger")).toContainText("Push day");
});

test("All workouts keeps a long emoji subtitle clear of the monthly count", async ({ page }) => {
  test.slow();
  const name = "Morning workout ☀️ Long strength and conditioning session 🏋️";
  const sessions = Array.from({ length: 102 }, (_, i) => ({
    id: `dec-${i}`, name, date: "2026-12-19", startedAt: "2026-12-19T09:00:00Z",
    endedAt: "2026-12-19T10:00:00Z", exercises: [],
  }));
  await openTrain(page, { health: false, storage: { "mike:coach:v1": {
    v: 1, sessions, settings: { enabled: true, unit: "kg", equipment: [], excludedExercises: [] },
  } } });
  const row = page.getByTestId("train-history-card");
  await expect(row).toContainText(name);
  await expect(row.locator("b")).toHaveText("102 in Dec");
  for (const width of [375, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await row.evaluate(button => {
      const subtitle = button.querySelector("span > small")!;
      const count = button.querySelector("b")!;
      const chevron = button.querySelector("svg")!.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return {
        height: box.height,
        gap: count.getBoundingClientRect().left - subtitle.getBoundingClientRect().right,
        clipped: subtitle.scrollWidth > subtitle.clientWidth && getComputedStyle(subtitle).overflowX === "hidden",
        ellipsis: getComputedStyle(subtitle).textOverflow,
        countFits: getComputedStyle(count).whiteSpace === "nowrap" && count.scrollWidth <= count.clientWidth &&
          count.getBoundingClientRect().right <= chevron.left,
        chevronFits: chevron.right <= box.right,
      };
    });
    expect.soft(layout, `${width}px`).toMatchObject({
      gap: 8, clipped: true, ellipsis: "ellipsis", countFits: true, chevronFits: true,
    });
    expect(layout.height).toBeGreaterThanOrEqual(60);
  }
  await row.click();
  await expect(page.locator(".tr-history").first()).toBeVisible();
});

test("brand new, small phones and large text", async ({ page }) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(String(e)));
  const train = await openTrain(page, { empty: true });
  await expect(train.locator(".cvg-seven circle[data-on]")).toHaveCount(0);
  await expect(train).toContainText("Finish a workout to see it here");
  await expect(page.getByText("Bring your past workouts")).toBeVisible();
  await pickPlan(page, "upper-lower");
  await page.locator(".cvg-fold").click();
  // Nothing done yet, so no empty column for it.
  await expect(train.locator(".cvg-lifts > p span")).toHaveText(["Exercise", "Sets × reps"]);
  for (const [width, size] of [[390, "100%"], [375, "100%"], [320, "100%"], [320, "130%"]] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
    expect(await train.locator(".cv-card").evaluateAll(all => Math.max(...all.map(c => Math.max(...[...c.querySelectorAll("*")].filter(e => !e.closest("svg")).map(e => e.getBoundingClientRect().right)) - c.getBoundingClientRect().right))), `${width} ${size}`).toBeLessThanOrEqual(0);
    if (size === "100%") expect(await page.locator(".dc-title").evaluate(e => e.scrollWidth <= e.clientWidth), `title at ${width}`).toBe(true);
  }
  await expect(train).not.toContainText(/NaN|undefined|null|Infinity/);
  expect(errors).toEqual([]);
});

test("without the preview Train is the shipped screen", async ({ page }) => {
  await openTrain(page, {}, "off");
  await expect(page.locator(".tr-start")).toBeVisible();
  await expect(page.getByTestId("train-history-card")).toContainText("December");
  await expect(page.locator(".app-header")).toBeHidden();
  await expect(page.locator(".dc")).toHaveCount(0);
});
