#!/usr/bin/env node
/* M2 screenshot set for Mike on the web.
 *
 *  Regenerates test-results/web-m2/ with the same file names as the M1 set:
 *    desktop  <page>-<1440|1024|768>-<light|dark>.png   (1440x900, 1024x900, 768x1024)
 *    trendchart element shots, phone 402x874 shots, axe + overflow JSON side files.
 *
 *  Starts nothing itself. Run the dev server first, then this script:
 *    npx vite --port 5271 --strictPort &
 *    node scripts/web-m2-screens.mjs
 *    kill %1
 *  Guest data only: the diary is seeded into localStorage and every request to
 *  Supabase REST/Auth is aborted and counted (the count must be 0).
 *  Reduced motion is on for every shot so the output is deterministic. */

import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.SHOTS_PORT ?? 5271);
const BASE = `http://localhost:${PORT}`;
const OUT = path.resolve("test-results/web-m2");
fs.mkdirSync(OUT, { recursive: true });

const DESKTOP_WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 900 },
  { width: 768, height: 1024 },
];
const PHONE = { width: 402, height: 874 };
const THEMES = ["light", "dark"];

const DESKTOP_PAGES = [
  { name: "today", path: "/", ready: '[data-testid="today-meals"]' },
  { name: "add", path: "/add", ready: "role=dialog" },
  { name: "nutrient", path: "/trends/iron", ready: '[data-testid="nutrient-detail"], [data-testid="desktop-trend-detail"]' },
  { name: "trends", path: "/trends", ready: '[data-testid="desktop-trends"], .mike-nutrients-title' },
  { name: "mike", path: "/mike", ready: "main" },
  { name: "you", path: "/you", ready: "main" },
];

let supabaseRequests = 0;
let externalAborted = 0;
const supabaseSamples = [];
const failures = [];

/* ---------- guest seed ---------- */

function seedPayload() {
  const pad = (n) => String(n).padStart(2, "0");
  const key = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const entry = (id, date, foodId, name, grams, meal, addedAt) => ({ id, date, foodId, name, grams, meal, addedAt });
  const today = key(0);
  const diary = [
    entry("m2-oats-0", today, "usda-173904", "Rolled oats, dry", 60, "breakfast", 1),
    entry("m2-banana-0", today, "usda-173944", "Banana", 120, "breakfast", 2),
    entry("m2-chicken-0", today, "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
    entry("m2-apple-0", today, "usda-171688", "Apple, with skin", 100, "snacks", 4),
    entry("m2-rice-0", today, "usda-169704", "Brown rice, cooked", 150, "dinner", 5),
  ];
  // Fourteen prior days, varied portions so the trend line is not flat.
  for (let back = 1; back <= 14; back += 1) {
    const d = key(-back);
    diary.push(
      entry(`m2-oats-${back}`, d, "usda-173904", "Rolled oats, dry", 50 + (back % 4) * 10, "breakfast", 10 + back),
      entry(`m2-chicken-${back}`, d, "usda-171477", "Chicken breast, roasted", 70 + (back % 3) * 15, "lunch", 40 + back),
      entry(`m2-apple-${back}`, d, "usda-171688", "Apple, with skin", 100 + (back % 2) * 40, "snacks", 70 + back),
    );
    if (back % 2 === 0) diary.push(entry(`m2-rice-${back}`, d, "usda-169704", "Brown rice, cooked", 120 + (back % 3) * 20, "dinner", 100 + back));
  }
  const weights = [
    [0, 71.7], [2, 71.9], [4, 72.0], [6, 72.3], [8, 72.1], [10, 72.5], [12, 72.6], [13, 72.8],
  ];
  const weightLog = weights.map(([back, kg], i) => {
    const d = new Date();
    d.setDate(d.getDate() - back);
    d.setHours(7, 30, 0, 0);
    return { id: `m2-weight-${i}`, date: key(-back), kg, recordedAt: d.toISOString() };
  });
  return {
    store: {
      version: 1,
      diary,
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    },
    weightLog,
  };
}

/* ---------- browser helpers ---------- */

async function newPage(browser, { width, height, scheme, appearance }) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
  });
  // Supabase is never reached from a guest run. Count any attempt and abort it.
  await context.route("**/rest/v1/**", (route) => {
    supabaseRequests += 1;
    if (supabaseSamples.length < 20) supabaseSamples.push(route.request().url());
    return route.abort();
  });
  await context.route("**/auth/v1/**", (route) => {
    supabaseRequests += 1;
    if (supabaseSamples.length < 20) supabaseSamples.push(route.request().url());
    return route.abort();
  });
  // No other outside network either: keeps the set reproducible.
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(BASE) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    externalAborted += 1;
    return route.abort();
  });
  const { store, weightLog } = seedPayload();
  await context.addInitScript(
    ({ store, weightLog, appearance }) => {
      if (window.localStorage.getItem("bloom:v1") == null) {
        window.localStorage.setItem("bloom:v1", JSON.stringify(store));
        window.localStorage.setItem("bloom:weight-log:v1", JSON.stringify(weightLog));
      }
      if (appearance) window.localStorage.setItem("mike:web-appearance", appearance);
      // A returning user has answered the Trends guide once, so its sheet does not cover the charts.
      if (window.localStorage.getItem("mike:nutrients-tutorial-seen:v1") == null) {
        window.localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
        window.localStorage.setItem("mike:nutrients-familiarity:v1", JSON.stringify({ macros: "basics", micros: "basics" }));
      }
    },
    { store, weightLog, appearance: appearance ?? null },
  );
  const page = await context.newPage();
  return { context, page };
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The 3D score ring animates in on mount; reduced motion still leaves a short settle.
  await page.waitForTimeout(1200);
}

/** `ready` is one selector; a comma list means any of its parts is enough. */
async function waitReady(page, ready) {
  await page.locator(ready).first().waitFor({ state: "visible", timeout: 15_000 });
  await waitForSplash(page);
}

/** The cold-start "Mike is opening" splash covers the app for a moment after load. */
async function waitForSplash(page) {
  await page.locator('[data-testid="cold-start-splash"]').waitFor({ state: "detached", timeout: 20_000 }).catch(() => {});
}

async function axeSerious(page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
}

async function measure(page) {
  return page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
    excess: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
  }));
}

function writeJson(name, data) {
  fs.writeFileSync(path.join(OUT, name), `${JSON.stringify(data, null, 2)}\n`);
}

async function step(label, fn) {
  try {
    return await fn();
  } catch (err) {
    failures.push({ label, error: String(err && err.message ? err.message.split("\n")[0] : err) });
    console.error(`FAILED ${label}: ${failures.at(-1).error}`);
    return null;
  }
}

/* ---------- desktop set ---------- */

async function desktopRun(browser) {
  const overflowByRun = {};
  for (const { width, height } of DESKTOP_WIDTHS) {
    for (const theme of THEMES) {
      const runKey = `${width}-${theme}`;
      const pages = {};
      for (const spec of DESKTOP_PAGES) {
        await step(`desktop ${spec.name} ${runKey}`, async () => {
          const { context, page } = await newPage(browser, { width, height, scheme: theme, appearance: theme });
          try {
            await page.goto(BASE + spec.path, { waitUntil: "load" });
            await waitReady(page, spec.ready);
            await settle(page);
            await page.screenshot({ path: path.join(OUT, `${spec.name}-${runKey}.png`) });
            const m = await measure(page);
            const axe = await axeSerious(page);
            pages[spec.name] = { ...m, axe };
          } finally {
            await context.close();
          }
        });
      }
      // Trend chart element: the compact energy chart card on the Trends list.
      await step(`trendchart ${runKey}`, async () => {
        const { context, page } = await newPage(browser, { width, height, scheme: theme, appearance: theme });
        try {
          await page.goto(`${BASE}/trends`, { waitUntil: "load" });
          const card = page.locator(".desktop-trends-chart-card").first();
          await card.waitFor({ state: "visible", timeout: 15_000 });
          await settle(page);
          await card.screenshot({ path: path.join(OUT, `trendchart-${runKey}.png`) });
        } finally {
          await context.close();
        }
      });
      overflowByRun[runKey] = { captures: Object.keys(pages).length, pages };
    }
  }
  for (const [runKey, data] of Object.entries(overflowByRun)) {
    writeJson(`overflow-${runKey}.json`, data);
  }
}

/* ---------- phone set ---------- */

async function phoneRun(browser) {
  const phonePages = {};
  for (const theme of THEMES) {
    const runKey = `402-${theme}`;
    const results = {};
    const run = async (name, fn) => step(`phone ${name} ${runKey}`, async () => {
      const { context, page } = await newPage(browser, { width: PHONE.width, height: PHONE.height, scheme: theme, appearance: null });
      try {
        await page.goto(BASE + "/", { waitUntil: "load" });
        await page.locator('[data-testid="today-screen"]').first().waitFor({ state: "visible", timeout: 15_000 });
        await waitForSplash(page);
        await fn(page);
        await settle(page);
        const m = await measure(page);
        const axe = await axeSerious(page);
        results[name] = { ...m, axe };
        return page;
      } finally {
        await context.close();
      }
    });

    // Today.
    await run("today", async (page) => {
      await page.screenshot({ path: path.join(OUT, `phone-today-${runKey}.png`) });
    });

    // Add food (the "+" beside the nav pill opens the Log sheet).
    await run("add", async (page) => {
      await page.getByRole("button", { name: "Add food", exact: true }).first().click();
      // The phone Log sheet has no dialog role; its search field is the stable marker.
      await page.getByText("Search foods, brands, recipes").first().waitFor({ state: "visible", timeout: 15_000 });
      await settle(page);
      await page.screenshot({ path: path.join(OUT, `phone-add-${runKey}.png`) });
    });

    // Trends list.
    await run("trends", async (page) => {
      await page.getByRole("button", { name: "Trends", exact: true }).first().click();
      await page.locator('[data-testid="stats-mode-tabs"]').first().waitFor({ state: "visible", timeout: 15_000 });
      await settle(page);
      await page.screenshot({ path: path.join(OUT, `phone-trends-${runKey}.png`) });
    });

    // Trend chart on the phone Trends "Charts" tab.
    await run("trendchart", async (page) => {
      await page.getByRole("button", { name: "Trends", exact: true }).first().click();
      // The trend charts live on the Trends "Charts" tab.
      // A tab button the pointer cannot reach in the phone frame: activate it directly.
      await page.locator('[data-testid="stats-tab-charts"]').first().evaluate((el) => el.click());
      const chart = page.locator(".mike-trend:visible").first();
      await chart.waitFor({ state: "visible", timeout: 15_000 });
      await settle(page);
      await chart.screenshot({ path: path.join(OUT, `phone-trendchart-${runKey}.png`) });
    });

    // Sleep and weight section on Today.
    await run("weight", async (page) => {
      const section = page.locator('[aria-label="Sleep and weight"]').first();
      await section.waitFor({ state: "attached", timeout: 15_000 });
      await section.scrollIntoViewIfNeeded();
      await settle(page);
      await page.screenshot({ path: path.join(OUT, `phone-weight-${runKey}.png`) });
    });

    // Weight tile chart on Today.
    await run("weight-trendchart", async (page) => {
      const chart = page.locator(".mike-weight-tile-chart").first();
      await chart.waitFor({ state: "attached", timeout: 15_000 });
      await chart.scrollIntoViewIfNeeded();
      await settle(page);
      await chart.screenshot({ path: path.join(OUT, `phone-weight-trendchart-${runKey}.png`) });
    });

    for (const name of ["today", "add", "trends", "weight"]) {
      if (results[name]) {
        writeJson(`axe-phone-${name}-${runKey}.json`, results[name]);
      }
    }
    phonePages[theme] = results;
  }
  for (const theme of THEMES) {
    const pages = phonePages[theme] ?? {};
    // Overflow side file keeps the four phone pages in one file per theme.
    const overflow = {};
    for (const name of ["today", "trends", "weight", "add"]) {
      if (pages[name]) overflow[name] = { document: pages[name].document, viewport: pages[name].viewport, excess: pages[name].excess, axe: pages[name].axe };
    }
    writeJson(`overflow-phone-402-${theme}.json`, { captures: Object.keys(overflow).length, pages: overflow });
  }
}

/* ---------- main ---------- */

const browser = await chromium.launch();
try {
  await desktopRun(browser);
  await phoneRun(browser);
} finally {
  await browser.close();
}

const summary = {
  supabaseRequests,
  supabaseSamples,
  externalAborted,
  failures,
};
console.log(JSON.stringify(summary, null, 2));
if (failures.length > 0) process.exitCode = 1;
