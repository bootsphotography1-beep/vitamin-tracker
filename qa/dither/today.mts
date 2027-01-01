/** npm exec vite build -- --mode today-preview --outDir .today-dist
 *  node qa/dither/today.mts <proofDir> [A,B,C,empty,loading]
 *  Serve the built files entirely in Playwright. All other requests fail closed. */
import { chromium, devices, expect, webkit, type Page } from "@playwright/test";
import { mkdirSync, existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { openMike, TODAY } from "../../tests/e2e/trainTrendsSeed.ts";

const [out = "test-results/today", list = "A,B,C,empty,loading"] = process.argv.slice(2);
const dist = resolve(".today-dist"), origin = "http://localhost";
mkdirSync(out, { recursive: true });
const browser = process.env.WEBKIT ? await webkit.launch() : await chromium.launch({ channel: "chrome" });
const profile = { version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } };
const food = [
  ["breakfast", "usda-173905", "Oatmeal", 260], ["breakfast", "usda-173944", "Banana", 118],
  ["lunch", "usda-171477", "Chicken breast", 180], ["lunch", "usda-169704", "Brown rice", 240],
  ["lunch", "usda-171705", "Avocado", 90], ["snacks", "usda-170567", "Almonds", 32],
];
const diary = food.map(([meal, foodId, name, grams], i) => ({ id: "today-" + i, date: TODAY, meal, foodId, name, grams, addedAt: i + 1 }));
async function capture(name: string, dark: boolean) {
  const id = name + (dark ? "-dark" : "-light");
  const empty = name === "empty" || name === "loading";
  const choice = empty ? "A" : name;
  const context = await browser.newContext({ ...devices["iPhone 13"], baseURL: origin, deviceScaleFactor: 3, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12_000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + decodeURIComponent(url.pathname));
    return url.origin === origin && path.startsWith(dist + sep) && existsSync(path) ? route.fulfill({ path }) : route.abort();
  });
  await page.addInitScript(q => history.replaceState(null, "", q), "?today=" + choice + (name === "loading" ? "&wait" : ""));
  try {
    await openMike(page, { dark, health: false, empty: true, reduced: true, storage: {
      "bloom:nutrition-profile:v1": profile,
      "mike:get-started-dismissed:v1": "true",
      "bloom:v1": { version: 1, diary: empty ? [] : diary, firstMeal: { onboarding: {
        step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } },
    } });
    const card = page.locator(".td-card");
    await card.waitFor({ timeout: 25_000 });
    await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 25_000 });
    await page.locator(empty ? name === "empty" ? ".td-empty" : ".td-loading" : ".halo-row").first().waitFor();
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].filter(i => i.clientWidth && i.y < innerHeight).map(i => i.decode().catch(() => {}))); });
    await page.waitForTimeout(450);
    const shot = (tag: string) => page.screenshot({ path: out + "/" + tag + ".png" });
    await shot(id);
    console.log(id, (await card.innerText()).replaceAll("\n", " "), await page.evaluate(() => document.querySelector<HTMLElement>(".td-empty")?.dataset.picture ?? ""));
    await expect(card.locator(".td-bar")).toHaveCount(3);
    await expect(card.locator("canvas").first()).toHaveCSS("pointer-events", "none");
    await expect(page.locator(".mike-meal-add").first()).toHaveCSS("width", "44px");
    await expect(card.locator(".td-horizon")).toHaveCount(choice === "B" ? 1 : 0);
    await expect(card.locator(".td-reveal")).toHaveCount(choice === "C" ? 1 : 0);
    if (name === "empty") {
      await page.locator(".td-empty button").click();
      await expect(page.locator("#food-search")).toBeVisible();
    } else if (!empty) {
      await widths(page);
      if (choice === "C" && !process.env.WEBKIT) await motion(page, id);
      await card.getByRole("button").click();
      await expect(page.getByTestId("canvas-score")).toBeVisible();
    }
    expect(errors).toEqual([]);
  } catch (error) {
    console.error(id, errors, error);
    await page.screenshot({ path: out + "/failed-" + id + ".png" });
    process.exitCode = 1;
  } finally { await context.close(); }
}
async function motion(page: Page, id: string) {
  const ink = () => page.locator(".td-reveal canvas").evaluate((node: HTMLCanvasElement) => {
    const data = node.getContext("2d")!.getImageData(0, 0, node.width, node.height).data;
    return data.filter((v, i) => i % 4 === 3 && v > 0).length;
  });
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(page.locator(".td-empty")).toBeVisible();
  expect(await ink()).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 650);
  await page.getByRole("button", { name: "Next day", exact: true }).evaluate((b: HTMLButtonElement) => b.click());
  await expect(page.locator(".halo-row").first()).toBeVisible();
  await expect(page.locator(".td-empty")).toHaveCount(0);
  await page.clock.runFor(224);
  const mid = await ink();
  expect(mid).toBeGreaterThan(0);
  await page.screenshot({ path: out + "/" + id + "-reveal.png" });
  await page.clock.runFor(650);
  expect(await ink()).toBe(0);
  console.log(id, "pixel band at rest / mid / finished", 0, mid, 0);
  await page.clock.resume();
  await page.emulateMedia({ reducedMotion: "reduce" });
}
async function widths(page: Page) {
  for (const width of [320, 375, 430, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    expect(await page.locator(".td-card, .td-facts li, .halo-row").evaluateAll(nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))).toEqual([]);
  }
}
try {
  for (const name of list.split(",")) await Promise.all([false, true].map(dark => capture(name, dark)));
} finally { await browser.close(); }
