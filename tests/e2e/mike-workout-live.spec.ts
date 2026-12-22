import { expect, test, type Page } from "@playwright/test";

/* The running rest and notes at phone size. SHOTS_DIR saves screenshots. */

const row = (id: string, rest = 90) => ({ id, weight: "60", reps: "8", kind: "working", rest });
const lift = (id: string, exerciseId: string) => ({
  id, rows: [1, 2, 3].map(n => row(`${id}-${n}`)),
  slot: { id: `slot-${id}`, exerciseId, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" },
});

async function openLogger(page: Page, { width = 390, height = 844, dark = false, locale = "en" } = {}) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.addInitScript(({ lifts, locale }) => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("mike:language:v1", locale);
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
      settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
        equipment: ["barbell"], excludedExercises: [], restTimerSound: true },
      draft: { id: "draft-1", name: "Push day", unit: "kg", start: Date.now() - 754_000, lifts },
    }));
  }, { lifts: [lift("a", "barbell-bench-press"), lift("b", "barbell-back-squat")], locale });
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.locator(".tr-bubble-main").click();
  await expect(page.locator(".tr-logger")).toHaveAttribute("data-open", "true");
  await page.waitForTimeout(600);
}
const draft = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).draft);
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};
const fits = (page: Page, selector: string) => page.locator(selector).evaluate(el => {
  const box = el.getBoundingClientRect();
  return box.left >= 0 && box.right <= window.innerWidth + .5 && el.scrollWidth <= el.clientWidth + 1;
});

test("a running rest takes 15 seconds off or on from the bar and the sheet", async ({ page }) => {
  await openLogger(page);
  await page.locator(".tr-check-btn").first().click();
  const bar = page.getByTestId("workout-rest-bar");
  await expect(bar).toHaveAttribute("data-state", "open");
  const first = (await draft(page)).timer.endAt;
  await page.waitForTimeout(300);
  await shot(page, "rest-bar");
  expect(await fits(page, ".tr-glassbar")).toBeTruthy();
  for (const step of await bar.locator(".tr-rest-step").all()) {
    const box = (await step.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await bar.getByRole("button", { name: "Add 15 seconds" }).click();
  expect((await draft(page)).timer.endAt).toBe(first + 15_000);

  await bar.getByRole("button", { name: "Rest countdown" }).click();
  const sheet = page.locator(".tr-sheet");
  await expect(sheet.getByRole("button", { name: "Skip rest" })).toBeVisible();
  await page.waitForTimeout(600);
  await shot(page, "rest-sheet");
  await expect(sheet).not.toContainText("Typed lengths only");
  await sheet.getByRole("button", { name: "Take off 15 seconds" }).click();
  expect((await draft(page)).timer.endAt).toBe(first);
  // Five more taps run out the clock: the sheet says so, then closes by itself.
  for (let i = 0; i < 5; i++) await sheet.getByRole("button", { name: "Take off 15 seconds" }).click();
  await sheet.getByRole("button", { name: "Take off 15 seconds" }).click();
  await expect(sheet.getByRole("heading", { name: "Rest is up" })).toBeVisible();
  await page.waitForTimeout(260);
  await shot(page, "rest-ended");
  await expect(sheet).toHaveCount(0, { timeout: 4000 });
  await expect(bar).toHaveCount(0);
  expect((await draft(page)).timer).toBeUndefined();
});

test("the rest bar and its buttons ease on the S-curve", async ({ page }) => {
  await openLogger(page);
  await page.locator(".tr-check-btn").first().click();
  const curve = "cubic-bezier(0.65, 0, 0.35, 1)";
  for (const selector of [".tr-glassbar", ".tr-glassbar .tr-rest-fold", ".tr-glassbar .tr-rest-step"]) {
    const easing = await page.locator(selector).first().evaluate(el => getComputedStyle(el).transitionTimingFunction);
    expect(easing.replaceAll(curve, "S").split(", ").every(part => part === "S"), selector).toBeTruthy();
  }
});

test("workout notes save while typing and survive a reload", async ({ page }) => {
  await openLogger(page);
  await page.getByRole("button", { name: "Workout notes" }).click();
  await page.waitForTimeout(600);
  await page.getByRole("textbox", { name: "Workout notes" }).fill("Slept badly, kept it light");
  await shot(page, "notes-sheet");
  await page.reload();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.locator(".tr-bubble-main").click();
  await page.waitForTimeout(600);
  await expect(page.locator(".tr-workout-note")).toHaveText("Slept badly, kept it light");
  await shot(page, "notes-logger");
});

for (const [locale, width, dark] of [["de", 320, false], ["fr", 375, true], ["hi", 320, true], ["ja", 375, false]] as const) {
  test(`the logger row, bar and rest sheet fit ${width}px in ${locale}`, async ({ page }) => {
    await openLogger(page, { width, height: 667, dark, locale });
    await page.locator(".tr-check-btn").first().click();
    await page.waitForTimeout(400);
    await shot(page, `logger-${locale}`);
    expect(await fits(page, ".tr-logger-tools")).toBeTruthy();
    await expect(page.locator(".tr-unitswitch")).toHaveCount(0);
    expect(await fits(page, ".tr-glassbar")).toBeTruthy();
    await page.locator(".tr-glassbar-rest").click();
    await page.waitForTimeout(700);
    await shot(page, `sheet-${locale}`);
    expect(await fits(page, ".tr-rest-actions")).toBeTruthy();
  });
}

for (const [locale, width, dark] of [["en", 390, false], ["de", 320, true], ["ja", 375, false]] as const) {
  test(`onboarding asks lbs or kg at ${width}px in ${locale} and workouts use it`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    await page.addInitScript(locale => {
      if (localStorage.getItem("seeded")) return;
      localStorage.setItem("seeded", "1");
      localStorage.setItem("mike:language:v1", locale);
      localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify({ version: 1, age: 30, sex: "male" }));
    }, locale);
    await page.goto("/");
    await page.getByTestId("fm-get-started").click();
    await page.getByTestId("ns-about-continue").click();
    const card = page.getByTestId("ns-weight-card");
    await expect(page.getByTestId("ns-weight-value")).toHaveText("140 lb");
    await page.waitForTimeout(900);
    await shot(page, `onboarding-lbs-${locale}`);
    for (const option of await card.locator("[data-unit]").all()) {
      expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await card.locator('[data-unit="kg"]').click();
    await expect(page.getByTestId("ns-weight-value")).toHaveText("63.5 kg");
    await expect(page.getByTestId("ns-height-value")).toHaveText("5′ 6″");
    expect(await card.locator(".tr-unitswitch-thumb").evaluate(el => getComputedStyle(el).transitionTimingFunction)).toBe("cubic-bezier(0.65, 0, 0.35, 1)");
    await page.waitForTimeout(400);
    await shot(page, `onboarding-kg-${locale}`);
    expect(await fits(page, ".tv3-body-head")).toBeTruthy();
    await page.getByTestId("ns-height-continue").click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).settings.unit)).toBe("kg");
  });
}

test.describe("number pad", () => {
  test.use({ hasTouch: true });
  const weight = (page: Page, set = 1) => page.getByRole("textbox", { name: `Bench press weight ${set}` });
  /** What the iOS shell does when the pad rises: the native signal, then a shorter visible band. */
  const keyboard = async (page: Page, visible: boolean) => {
    await page.evaluate(visible => {
      (window as unknown as { __mikeKeyboardVisible: boolean }).__mikeKeyboardVisible = visible;
      window.dispatchEvent(new CustomEvent("mike:keyboard", { detail: { visible } }));
    }, visible);
    await page.setViewportSize({ width: 390, height: visible ? 540 : 844 });
  };
  const bar = (page: Page) => page.getByTestId("workout-keypad-bar");

  for (const dark of [true, false]) {
    test(`Next and Done sit on the pad and the field has one rounded ring (${dark ? "dark" : "light"})`, async ({ page }) => {
      await openLogger(page, { dark });
      await expect(bar(page)).toHaveAttribute("data-open", "false");
      await weight(page).tap();
      await keyboard(page, true);
      await expect(bar(page)).toHaveAttribute("data-open", "true");
      await page.waitForTimeout(400);
      await shot(page, `keypad-${dark ? "dark" : "light"}`);
      const box = (await bar(page).boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(540);
      expect(box.width).toBe(390);
      for (const button of await bar(page).getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await bar(page).evaluate(el => getComputedStyle(el).transitionTimingFunction)).toBe("cubic-bezier(0.65, 0, 0.35, 1)".concat(", cubic-bezier(0.65, 0, 0.35, 1)"));
      const ring = await weight(page).evaluate(el => ({
        inner: getComputedStyle(el).boxShadow, outline: getComputedStyle(el).outlineStyle,
        cell: `${getComputedStyle(el.closest("label")!).outlineWidth} ${getComputedStyle(el.closest("label")!).outlineStyle}`,
        color: getComputedStyle(el.closest("label")!).outlineColor, radius: getComputedStyle(el.closest("label")!).borderRadius,
      }));
      expect(ring.inner).toBe("none");
      expect(ring.outline).toBe("none");
      expect(ring.cell).toMatch(/^1(\.\d+)?px solid$/);
      expect(ring.color).not.toBe("rgba(0, 0, 0, 0)");
      expect(parseFloat(ring.radius)).toBeGreaterThanOrEqual(9);

      await bar(page).getByRole("button", { name: "Next" }).tap();
      await expect(page.getByRole("textbox", { name: "Bench press reps 1" })).toBeFocused();
      await page.waitForTimeout(300);
      await shot(page, `keypad-reps-${dark ? "dark" : "light"}`);
      await bar(page).getByRole("button", { name: "Next" }).tap();
      await expect(weight(page, 2)).toBeFocused();
      await bar(page).getByRole("button", { name: "Done" }).tap();
      await expect(weight(page, 2)).not.toBeFocused();
      await expect(bar(page)).toHaveAttribute("data-open", "false");
    });
  }

  test("a tap outside or a scroll of the list puts the pad away, and buttons still work on that tap", async ({ page }) => {
    await openLogger(page);
    await weight(page).tap();
    await expect(bar(page)).toHaveAttribute("data-open", "true");
    await page.locator(".tr-set.tr-label").first().tap();
    await expect(weight(page)).not.toBeFocused();

    // The label's unit is part of the field, not outside it.
    await weight(page).tap();
    await page.locator(".tr-set label span").first().tap();
    await expect(weight(page)).toBeFocused();

    const client = await page.context().newCDPSession(page);
    const box = (await page.locator(".tr-set.tr-label").first().boundingBox())!;
    const point = (y: number) => [{ x: box.x + 20, y }];
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(box.y + 200) });
    for (const y of [190, 170, 140, 100]) await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(box.y + y) });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(weight(page)).not.toBeFocused();

    await weight(page).tap();
    await expect(bar(page)).toHaveAttribute("data-open", "true");
    await page.locator(".tr-check-btn").first().tap();
    await expect(page.getByTestId("workout-rest-bar")).toHaveAttribute("data-state", "open");
    await expect(weight(page)).not.toBeFocused();
    await expect(bar(page)).toHaveAttribute("data-open", "false");

    // With a rest running, the timer rides above Next and Done.
    await weight(page, 2).tap();
    await expect(bar(page)).toHaveAttribute("data-open", "true");
    await page.waitForTimeout(400);
    await shot(page, "keypad-rest");
    const timer = (await page.getByTestId("workout-rest-bar").boundingBox())!;
    expect(timer.y + timer.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y);
  });

  test("the last field stays visible above the bar", async ({ page }) => {
    await openLogger(page);
    const last = page.locator(".tr-set input").last();
    await last.tap();
    await keyboard(page, true);
    await expect(bar(page)).toHaveAttribute("data-open", "true");
    await page.waitForTimeout(600);
    const field = (await last.boundingBox())!;
    expect(field.y + field.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y);
    await expect(bar(page).getByRole("button", { name: "Next" })).toBeDisabled();
  });
});
