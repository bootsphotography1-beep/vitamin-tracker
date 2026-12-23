import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/* Build 184: with a small iOS text size, focusing a set field magnified the whole page and left it
   panned, with the left edge cut off. WebKit zooms to a focused field whose rendered font is under
   16px. Chrome has no such rule, so `focusZoom` applies it: the page scale goes to 16 / font size,
   panned to the field. The text size comes from the script the iPhone shell really injects. */

const shell = readFileSync("native/ios/App/App/SceneDelegate.swift", "utf8");
const accessibilityScript = shell.split("private func installAccessibilitySettings")[1]!.split('"""')[1]!;
/** UIFontMetrics follows the body line height: 19pt at the smallest text size, 22pt at the default. */
const SMALLEST = 100 * 19 / 22;

test.use({ hasTouch: true, isMobile: true, viewport: { width: 440, height: 956 } });

async function openLogger(page: Page, { dark = false, textPercent = SMALLEST } = {}) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.addInitScript(({ textPercent }) => {
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { mikeAccessibility: {
      postMessage: () => Promise.resolve({ textPercent, largeText: textPercent > 125, voiceOver: false }),
    } } };
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    const lift = (id: string, exerciseId: string) => ({
      id, rows: [1, 2, 3].map(n => ({ id: `${id}-${n}`, weight: "", reps: "", kind: "working", rest: 30 })),
      slot: { id: `slot-${id}`, exerciseId, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 30, targetRir: 2, progression: "double" },
    });
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
      settings: { enabled: true, unit: "lb", increments: { barbellUpper: 5, barbellLower: 10, dumbbell: 5, machine: 10 },
        equipment: ["barbell"], excludedExercises: [], restTimerSound: true },
      draft: { id: "draft-1", name: "Back + Bicep", unit: "lb", start: Date.now() - 86_000,
        lifts: [lift("a", "lat-pulldown"), lift("b", "barbell-back-squat")] },
    }));
  }, { textPercent });
  await page.addInitScript(accessibilityScript);
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.locator(".tr-bubble-main").tap();
  await expect(page.locator(".tr-logger")).toHaveAttribute("data-open", "true");
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--mike-text-adjust"))).toBe(`${textPercent}%`);
}

/** The font size a field renders at; the computed value already includes the text size. */
const renderedSize = (el: Element) => parseFloat(getComputedStyle(el).fontSize);

/** What WebKit does after focus. A field at 16px or more leaves the page alone. */
async function focusZoom(page: Page) {
  const size = await page.locator(":focus").evaluate(renderedSize);
  if (size >= 16) return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 16 / size });
  await page.locator(":focus").evaluate(el => el.scrollIntoView({ block: "nearest", inline: "end" }));
}

/** Everything named in the bug sits inside the visible part of the page, with nothing scrolled sideways. */
async function expectInside(page: Page, step: string) {
  const report = await page.evaluate(() => {
    const vv = window.visualViewport!;
    const outside: string[] = [];
    const parts = document.querySelectorAll([".tr-header", ".tr-order-open", ".tr-logger .tr-lift", ".tr-logger .tr-lift-head > *",
      ".tr-logger .tr-set > *", ".tr-logger .tr-load", ".tr-keypad", ".tr-keypad button"].join(","));
    for (const el of parts) {
      const box = el.getBoundingClientRect();
      if (box.left < vv.offsetLeft - .5 || box.right > vv.offsetLeft + vv.width + .5)
        outside.push(`${el.className || el.tagName} ${box.left}..${box.right}`);
    }
    const sideways = [document.scrollingElement!, ...document.querySelectorAll(".tr-logger, .tr-logger .tr-scroll")]
      .filter(el => el.scrollLeft !== 0 || el.scrollWidth > el.clientWidth).map(el => el.className || el.tagName);
    return { count: parts.length, scale: Math.round(vv.scale * 1000) / 1000, left: vv.offsetLeft, outside, sideways };
  });
  expect(report.count, step).toBeGreaterThan(40);
  expect(report, step).toEqual({ count: report.count, scale: 1, left: 0, outside: [], sideways: [] });
}

for (const dark of [true, false]) for (const width of [375, 440]) {
  test(`weight and reps keep the sheet and number pad in place at ${width}px (${dark ? "dark" : "light"})`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 956 });
    await openLogger(page, { dark });
    await expectInside(page, "at rest");
    for (const name of ["Lat pulldown weight 1", "Lat pulldown reps 1", "Back squat weight 2", "Back squat reps 3"]) {
      await page.getByRole("textbox", { name }).tap();
      await expect(page.getByTestId("workout-keypad")).toHaveAttribute("data-open", "true");
      await focusZoom(page);
      await page.waitForTimeout(500);
      await expectInside(page, name);
      if (process.env.SHOTS_DIR && name.includes("Lat pulldown reps"))
        await page.screenshot({ path: `${process.env.SHOTS_DIR}/focus-${width}-${dark ? "dark" : "light"}.png` });
    }
    await page.locator(".tr-logger .tr-scroll").evaluate(el => { el.scrollTop = 0; el.scrollLeft = 50; });
    await expectInside(page, "after scrolling");
  });
}

test("a larger text size still enlarges the fields", async ({ page }) => {
  await openLogger(page, { textPercent: 150 });
  const size = await page.locator(".tr-set input").first().evaluate(renderedSize);
  expect(size).toBeCloseTo(24, 1);
});
