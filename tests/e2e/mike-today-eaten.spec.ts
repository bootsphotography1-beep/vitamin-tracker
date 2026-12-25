import { expect, test, type Page } from "@playwright/test";
import { openMike, openTab, TODAY } from "./trainTrendsSeed";

/* The four top cards for Today that show what you have had (Bar, Ring, Rider, Lanes), under the date capsule, on real data.
 * Preview only (src/lib/canvasPreview.ts); mike-canvas-dashboards.spec.ts holds the shipped app to what it was. */

const CARDS = ["bar", "ring", "rider", "lanes"] as const;
type Card = (typeof CARDS)[number];
type Day = "usual" | "goal" | "over" | "empty" | "nogoals";
/** Opens Today with a card picked, then swaps in the day: dinner not logged yet, a third more food, twice the food, nothing, or no goals. */
async function openCard(page: Page, card: Card, day: Day = "usual", options: Parameters<typeof openMike>[1] = {}) {
  await page.addInitScript(card => sessionStorage.setItem("mike:canvas-preview", card), card);
  if (!page.url().startsWith("http")) await openMike(page, options);
  return swapDay(page, day);
}
async function swapDay(page: Page, day: Day) {
  await page.evaluate(({ day, TODAY }) => {
    if (!sessionStorage.getItem("first")) sessionStorage.setItem("first", localStorage.getItem("bloom:v1")!);
    const s = JSON.parse(sessionStorage.getItem("first")!), today = (e: { date: string }) => e.date === TODAY, times = day === "over" ? 2.09 : day === "goal" ? 1.34 : 1;
    s.diary = s.diary.filter((e: { date: string; meal: string }) => !today(e) || (day !== "empty" && e.meal !== "dinner")).map((e: { date: string; grams: number }) => today(e) ? { ...e, grams: Math.round(e.grams * times) } : e);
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
const mealsTotal = async (page: Page) => number(await page.locator(".mike-today-meals .mike-today-meta").first().textContent());

for (const card of CARDS) {
  test(`${card}: says what was eaten, agrees with the meals and changes nothing else`, async ({ page }) => {
    const box = await openCard(page, card), meals = await mealsTotal(page);
    expect(number(await box.locator("b").first().textContent())).toBe(meals);
    // Ring says it in the ring: "1,498 calories of 2,000".
    await expect(box).toContainText(card === "ring" ? /calories\s*of 2,\d{3}/ : "calories eaten");
    await expect(box).toContainText(/Protein\s*\d+(\/| of )\d+ g/);
    await expect(box).not.toContainText(/left|remaining|to go/i);
    if (card !== "lanes") await expect(box.getByRole("img")).toHaveAccessibleName(new RegExp(`^${meals.toLocaleString("en-US")} of 2,\\d{3} calories eaten`));
    await expect(page.locator(".mike-meal")).toHaveCount(4);
    await expect(page.locator(".mike-bento-score")).toHaveCount(0);
    await expect(page.locator(".tw-cell[data-widget=week]")).toBeHidden();
    await box.getByRole("button", { name: card === "ring" ? "Score & vitamins" : /of\s?28|\/28/ }).click();
    await expect(page.getByRole("dialog").or(page.locator(".sheet, .mike-sheet")).first()).toBeVisible();
  });

  test(`${card}: a bare morning, the goal, far over and no goals each read differently`, async ({ page }) => {
    test.slow(); // five days, five full loads
    const box = await openCard(page, card, "empty"), words = card === "bar" || card === "rider";
    await expect(box).toContainText(words ? "Nothing eaten yet" : card === "ring" ? /0\s*calories\s*of 2,/ : /0\s*calories eaten/);
    await expect(box.locator("[data-macro]")).toHaveCount(0);
    await expect(box).toContainText(/Protein\s*0(\/| of )\d+ g/);
    await swapDay(page, "usual");
    await expect(box).not.toContainText(/reached|\bmet\b|past/i);
    await swapDay(page, "goal");
    await expect(box).toContainText({ bar: "Reached: Goal 2,", ring: "goal met", rider: "Goal met", lanes: "reached" }[card]);
    await swapDay(page, "over");
    await expect(box).toContainText({ bar: "Reached: Goal 2,", ring: "past goal", rider: /Goal 2,\d{3} met/, lanes: "past 2," }[card]);
    await expect(box).toContainText(card === "ring" ? "calories" : "calories eaten");
    await swapDay(page, "nogoals");
    await expect(box).toContainText(/Protein\s*\d+ g/);
    await expect(box).not.toContainText(/2,000|Goal|reached|NaN|null/);
  });

  test(`${card}: a narrow phone, large text and Reduce Motion`, async ({ page }) => {
    test.slow();
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(String(e)));
    let box = await openCard(page, card, "usual", { reduced: true });
    for (const day of ["usual", "goal", "over", "empty"] as const) {
      if (day !== "usual") box = await swapDay(page, day);
      for (const [width, size] of [[375, "100%"], [320, "100%"], [320, "130%"]] as const) {
        await page.setViewportSize({ width, height: 700 });
        await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
        expect(await box.evaluate(el => Math.max(...[...el.querySelectorAll("*")].filter(e => !e.closest(".cv-said, svg")).map(e => e.getBoundingClientRect().right)) - el.getBoundingClientRect().right), `${day} ${width} ${size}`).toBeLessThanOrEqual(0);
      }
      await expect(box).not.toContainText(/NaN|undefined|null|Infinity/);
      expect(await page.evaluate(() => document.getAnimations().filter(a => (a.effect as KeyframeEffect | null)?.target?.closest(".cv")).length)).toBe(0);
    }
    expect(errors).toEqual([]);
  });
}

test("the pictures are true to the number", async ({ page }) => {
  test.slow();
  const share = (await openCard(page, "bar", "usual", { reduced: true }), await mealsTotal(page) / number(await page.locator(".cve-goal").textContent()));
  const width = (selector: string) => page.locator(selector).first().evaluate(e => e.getBoundingClientRect().width);
  const [food, road] = [await width(".cve-food"), await width(".cve-way > .cve-road")];
  expect(food / (food + road)).toBeCloseTo(share, 2);
  await swapDay(page, "over");
  const [mike, past] = [await page.locator(".cve-mike").boundingBox(), await page.locator(".cve-past").boundingBox()];
  expect(past!.x).toBeGreaterThan(mike!.x + mike!.width - 1);

  const show = async (card: Card) => { await page.addInitScript(card => sessionStorage.setItem("mike:canvas-preview", card), card); await swapDay(page, "usual"); };
  await show("rider");
  const trail = (await page.locator(".cve-food").boundingBox())!, pole = (await page.locator(".cve-pole").boundingBox())!;
  expect(trail.width / (pole.x - trail.x)).toBeCloseTo(share, 2);
  await show("ring");
  expect(await page.locator(".cvg-arc").evaluateAll(all => { const last = all.at(-1) as SVGCircleElement, round = 2 * Math.PI * last.r.baseVal.value, s = getComputedStyle(last); return (parseFloat(s.strokeDasharray) - parseFloat(s.strokeDashoffset)) / round; })).toBeCloseTo(share, 1);
  await show("lanes");
  const said = (await page.locator(".cve-amount").first().textContent())!.split(" of ").map(number);
  expect(await page.locator(".cve-lane > i").first().evaluate(e => e.getBoundingClientRect().width / e.parentElement!.getBoundingClientRect().width)).toBeCloseTo(said[0]! / said[1]!, 2);
});

test("the date capsule steps days, unfolds the week, opens Edit and leaves the other tabs alone", async ({ page }) => {
  const box = await openCard(page, "bar"), today = await box.locator("b").first().textContent(), date = page.getByTestId("today-date");
  await expect(date).toContainText("Today");
  // The old title and Edit are gone; one of each is left.
  await expect(page.locator(".mike-today-head")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(date).toContainText("Yesterday");
  await expect(box.locator("b").first()).not.toHaveText(today!);
  await date.click();
  await expect(date).toHaveAttribute("aria-expanded", "true");
  await page.locator(`.dc-day[data-date="${TODAY}"]`).click();
  await expect(date).toContainText("Today");
  await expect(date).toHaveAttribute("aria-expanded", "false");
  await expect(box.locator("b").first()).toHaveText(today!);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await openTab(page, "Trends");
  await expect(page.getByTestId("chart-bento")).toBeVisible();
  await expect(page.locator(".dc:not(.dc--leaving)")).toHaveCount(0);
});
