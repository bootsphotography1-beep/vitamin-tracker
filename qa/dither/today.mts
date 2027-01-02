/** npm run build, then build a second time with --outDir <loadingBuildDir> and
 *  VITE_SUPABASE_URL=https://sync-test.invalid VITE_SUPABASE_ANON_KEY=sb_publishable_local_fixture.
 *  node qa/dither/today.mts <proofDir> <loadingBuildDir> (set WEBKIT=1 for WebKit).
 *  All requests are fulfilled locally in Playwright or blocked. */
import { chromium, devices, expect, webkit, type Page } from "@playwright/test";
import { mkdirSync, existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { openMike, TODAY } from "../../tests/e2e/trainTrendsSeed.ts";

const [out = "test-results/today", loadingBuild = "dist"] = process.argv.slice(2);
const origin = "http://localhost";
mkdirSync(out, { recursive: true });
const browser = process.env.WEBKIT ? await webkit.launch() : await chromium.launch({ channel: "chrome" });
const profile = { version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } };
const food = [
  ["breakfast", "usda-173905", "Oatmeal", 260], ["breakfast", "usda-173944", "Banana", 118],
  ["lunch", "usda-171477", "Chicken breast", 180], ["lunch", "usda-169704", "Brown rice", 240],
  ["lunch", "usda-171705", "Avocado", 90], ["snacks", "usda-170567", "Almonds", 32],
];
const diary = food.map(([meal, foodId, name, grams], i) => ({ id: "today-" + i, date: TODAY, meal, foodId, name, grams, addedAt: i + 1 }));
async function capture(name: "logged" | "empty" | "loading", dark: boolean) {
  const id = name + (dark ? "-dark" : "-light");
  const loading = name === "loading";
  const dist = resolve(loading ? loadingBuild : "dist");
  let release!: () => void;
  const reply = new Promise<void>(done => { release = done; });
  const context = await browser.newContext({ ...devices["iPhone 13"], baseURL: origin, deviceScaleFactor: 3, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12_000);
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (loading && url.origin === "https://sync-test.invalid") {
      const rest = url.pathname.startsWith("/rest/v1/");
      if (rest) await reply;
      return route.fulfill({ json: rest ? [] : {} });
    }
    const path = resolve(dist, url.pathname === "/" ? "index.html" : "." + decodeURIComponent(url.pathname));
    return url.origin === origin && path.startsWith(dist + sep) && existsSync(path) ? route.fulfill({ path }) : route.abort();
  });
  try {
    await openMike(page, { dark, health: false, empty: true, reduced: name !== "logged", storage: {
      ...(!loading ? { "bloom:nutrition-profile:v1": profile } : {}),
      "mike:get-started-dismissed:v1": "true",
      ...(loading ? { "mike:auth-session:v1": {
        accessToken: "remote-test-token", refreshToken: "remote-test-refresh", expiresAt: Date.now() + 86_400_000,
        user: { id: "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d", email: "person@example.invalid" },
      } } : {}),
      "bloom:v1": { version: 1, diary: name === "logged" ? diary : [], firstMeal: { onboarding: {
        step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } },
    } });
    const card = page.locator(".td-card");
    await card.waitFor({ timeout: 25_000 });
    await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 25_000 });
    await page.locator(loading ? ".td-loading" : name === "empty" ? ".td-empty" : ".halo-row").first().waitFor();
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].filter(i => i.clientWidth && i.y < innerHeight).map(i => i.decode().catch(() => {}))); });
    await page.waitForTimeout(700);
    const shot = (tag: string) => page.screenshot({ path: out + "/" + tag + ".png" });
    await shot(id);
    console.log(id, (await card.innerText()).replaceAll("\n", " "), await page.evaluate(() => document.querySelector<HTMLElement>(".td-empty")?.dataset.picture ?? ""));
    await expect(card.locator(".td-bar")).toHaveCount(3);
    await expect(card.locator("canvas").first()).toHaveCSS("pointer-events", "none");
    await expect(page.locator(".mike-meal-add").first()).toHaveCSS("width", "44px");
    await expect(card.locator("canvas")).toHaveCount(4);
    await expect(card.getByRole("button")).toHaveCSS("min-height", "44px");
    await expect(card.locator(".td-figure canvas, button canvas")).toHaveCount(0);
    if (loading) {
      await expect(page.locator(".td-loading .dth-row")).toHaveCount(4);
      await expect(page.locator(".td-empty")).toHaveCount(0);
      release();
      await expect(page.locator(".td-empty")).toBeVisible();
      await expect(page.locator(".td-loading")).toHaveCount(0);
    } else if (name === "empty") {
      await expect(page.locator(".td-empty img:visible")).toHaveCount(1);
      await page.locator(".td-empty button").click();
      await expect(page.locator("#food-search")).toBeVisible();
    } else {
      const ring = page.locator(".halo-ring").first();
      await expect(ring.locator(":scope > svg")).not.toHaveCSS("mask-image", "none");
      await expect(ring.locator("img")).toHaveCSS("mask-image", "none");
      await widths(page);
      await changeDate(page, id);
      await card.getByRole("button").click();
      await expect(page.getByTestId("canvas-score")).toBeVisible();
    }
    expect(errors).toEqual([]);
  } catch (error) {
    console.error(id, errors, error);
    await page.screenshot({ path: out + "/failed-" + id + ".png" });
    process.exitCode = 1;
  } finally { release(); await context.close(); }
}
async function changeDate(page: Page, id: string) {
  const clip = () => page.locator(".td-bar .dth-fill").first().evaluate(node => getComputedStyle(node).clipPath);
  const logged = await clip();
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(page.locator(".td-empty")).toBeVisible();
  await page.waitForTimeout(650);
  const empty = await clip();
  expect(empty).not.toBe(logged);
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 650);
  await page.getByRole("button", { name: "Next day", exact: true }).evaluate((b: HTMLButtonElement) => b.click());
  await expect(page.locator(".halo-row").first()).toBeVisible();
  await expect(page.locator(".td-empty")).toHaveCount(0);
  await page.clock.runFor(224);
  const mid = await clip();
  expect(mid).not.toBe(empty);
  expect(mid).not.toBe(logged);
  await page.clock.runFor(650);
  expect(await clip()).toBe(logged);
  console.log(id, "macro clip at empty / mid / finished", empty, mid, logged);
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
  for (const name of ["logged", "empty", "loading"] as const) await Promise.all([false, true].map(dark => capture(name, dark)));
} finally { await browser.close(); }
