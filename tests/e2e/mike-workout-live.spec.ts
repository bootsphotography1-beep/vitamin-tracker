import { expect, test, type Page } from "@playwright/test";

/* The running rest and notes at phone size. SHOTS_DIR saves screenshots. */

const row = (id: string, rest = 90) => ({ id, weight: "60", reps: "8", kind: "working", rest });
const lift = (id: string, exerciseId: string) => ({
  id, rows: [1, 2, 3].map(n => row(`${id}-${n}`)),
  slot: { id: `slot-${id}`, exerciseId, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" },
});

async function openLogger(page: Page, { width = 390, height = 844, dark = false, locale = "en", history = false } = {}) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.addInitScript(({ lifts, locale, history }) => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("mike:language:v1", locale);
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, dismissed: [], resets: {}, plans: [],
      sessions: history ? [{
        id: "last", startedAt: "2026-01-01T10:00:00Z", endedAt: "2026-01-01T11:00:00Z", date: "2026-01-01",
        deletedAt: null, updatedAt: "2026-01-01T11:00:00Z", editVersion: 1, deload: false,
        exercises: [{ exerciseId: lifts[0].slot.exerciseId, sets: [
          { id: "past", kind: "working", load: { amount: 55, unit: "kg" }, reps: 8, completedAt: "2026-01-01T10:10:00Z" },
        ] }],
      }] : [],
      settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
        equipment: ["barbell"], excludedExercises: [], restTimerSound: true },
      draft: { id: "draft-1", name: "Push day", unit: "kg", start: Date.now() - 754_000, lifts },
    }));
  }, { lifts: [lift("a", "barbell-bench-press"), lift("b", "barbell-back-squat")], locale, history });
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

for (const dark of [false, true]) {
  test(`a PR turns gold once and survives recovery (${dark ? "dark" : "light"})`, async ({ page }) => {
    await openLogger(page, { history: true, dark, width: dark ? 375 : 390, locale: dark ? "de" : "en" });
    const first = page.locator("#a-1");
    const toast = page.locator(".tr-pr-toast");
    await first.locator(".tr-check-btn").click();
    await expect(first).toHaveAttribute("data-pr", "load");
    await expect(toast).toHaveAttribute("data-state", "open");
    await expect(toast).toContainText(dark ? "Neuer persönlicher Rekord!" : "New personal record!");
    await expect(toast).toHaveCSS("opacity", "1");
    expect((await toast.boundingBox())!.x).toBeGreaterThan(
      await page.locator(".tr-order-open").evaluate(el => el.getBoundingClientRect().right));
    expect(await fits(page, ".tr-pr-toast")).toBeTruthy();
    await shot(page, dark ? "record-dark" : "record-light");
    await expect(toast).toHaveCount(0);
    await page.locator("#a-2 .tr-check-btn").click();
    await expect(page.locator("#a-2")).not.toHaveAttribute("data-pr");
    await expect(toast).toHaveCount(0);
    await page.reload();
    await page.locator(".tr-bubble-main").click();
    await expect(first).toHaveAttribute("data-pr", "load");
    await expect(toast).toHaveCount(0);
    await first.locator(".tr-check-btn").click();
    await expect(first).not.toHaveAttribute("data-pr");
    await expect(toast).toHaveCount(0);
  });
}

test("hold a card to reorder, scroll freely before pickup, and cancel without a write", async ({ page }) => {
  await openLogger(page);
  const card = page.locator('[data-lift-id="a"]');
  const title = card.locator(".tr-title");
  const touch = (type: string, y: number) => title.evaluate((el, { type, y }) => {
    const finger = { clientX: 110, clientY: y, identifier: 1 };
    return el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      touches: type === "touchend" || type === "touchcancel" ? [] : [finger], changedTouches: [finger],
    }));
  }, { type, y });
  await touch("touchstart", 170);
  expect(await touch("touchmove", 140)).toBe(true);
  await page.waitForTimeout(400);
  await expect(card).not.toHaveAttribute("data-lifted");
  await touch("touchend", 140);
  for (const end of ["touchcancel", "touchend"]) {
    await touch("touchstart", 170);
    await expect(card).toHaveAttribute("data-lifted", "true");
    expect(await touch("touchmove", 470)).toBe(false);
    await page.waitForTimeout(300);
    await shot(page, "pickup");
    expect((await draft(page)).lifts[0].id).toBe("a");
    await touch(end, 470);
    await expect(card).not.toHaveAttribute("data-lifted");
    await expect.poll(async () => (await draft(page)).lifts[0].id).toBe(end === "touchcancel" ? "a" : "b");
  }
  await page.reload();
  await page.locator(".tr-bubble-main").click();
  await expect(page.locator("[data-lift-id]").first()).toHaveAttribute("data-lift-id", "b");
});

test.describe("touch arbitration", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("native pan before hold, edge scroll after pickup, no accidental title tap", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Uses Chromium touch injection");
    await openLogger(page, { height: 640 });
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y = 0) =>
      client.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 120, y }] });
    const list = page.locator(".tr-logger .tr-scroll");
    const first = page.locator('[data-lift-id="a"]');
    const top = (await first.locator(".tr-title").boundingBox())!.y + 20;
    await touch("touchStart", top);
    await expect(first).toHaveAttribute("data-lifted", "true");
    await touch("touchMove", 400);
    expect(await list.evaluate(el => el.scrollTop)).toBe(0);
    await touch("touchMove", 625);
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await touch("touchEnd");
    await expect.poll(async () => (await draft(page)).lifts[0].id).toBe("b");
    await expect(page.locator(".tr-sheet")).toHaveCount(0);
    await list.evaluate(el => { el.scrollTop = 0; });
    await expect(page.locator('[data-lift-id="b"] .tr-title')).toBeInViewport();
    await touch("touchStart", top);
    await touch("touchMove", top - 55);
    await touch("touchMove", top - 90);
    await touch("touchEnd");
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  });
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

test("notes belong to an exercise, save while typing and survive a reload", async ({ page }) => {
  await openLogger(page);
  await expect(page.getByRole("button", { name: "Workout notes" })).toHaveCount(0);
  await page.locator(".tr-logger").getByRole("button", { name: "Notes", exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.locator('.tr-sheet textarea[name="note"]').fill("Elbows in, slow down");
  await shot(page, "notes-sheet");
  await page.reload();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.locator(".tr-bubble-main").click();
  await page.waitForTimeout(600);
  await expect(page.locator(".tr-logger")).toContainText("Elbows in, slow down");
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
  const pad = (page: Page) => page.getByTestId("workout-keypad");
  const curve = "cubic-bezier(0.65, 0, 0.35, 1)";

  for (const dark of [true, false]) {
    test(`types weight and reps without the system keyboard (${dark ? "dark" : "light"})`, async ({ page }) => {
      await openLogger(page, { dark });
      await expect(pad(page)).toHaveAttribute("data-open", "false");
      await expect(weight(page)).toHaveAttribute("inputmode", "none");
      await weight(page).tap();
      await expect(pad(page)).toHaveAttribute("data-open", "true");
      await page.waitForTimeout(500);
      await shot(page, `keypad-${dark ? "dark" : "light"}`);
      const box = (await pad(page).boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(844);
      expect(box.width).toBe(390);
      expect(box.height).toBeLessThanOrEqual(300);
      for (const button of await pad(page).locator("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const easing = await pad(page).evaluate(el => getComputedStyle(el).transitionTimingFunction);
      expect(easing.replaceAll(curve, "S").split(", ").every(part => part === "S")).toBeTruthy();

      for (const key of ["1", "0", "2", "dot", "5"]) await page.getByTestId(`keypad-key-${key}`).tap();
      await expect(weight(page)).toHaveValue("102.5");
      await page.getByTestId("keypad-key-backspace").tap();
      await expect(weight(page)).toHaveValue("102.");
      await page.getByTestId("keypad-next").tap();
      const reps = page.getByRole("textbox", { name: "Bench press reps 1" });
      await expect(reps).toBeFocused();
      await expect(page.getByTestId("keypad-key-dot")).toBeDisabled();
      await page.getByTestId("keypad-key-7").tap();
      await expect(reps).toHaveValue("7");
      await page.getByTestId("keypad-next").tap();
      await expect(weight(page, 2)).toBeFocused();
      await page.getByTestId("keypad-done").tap();
      await expect(weight(page, 2)).not.toBeFocused();
      await expect(pad(page)).toHaveAttribute("data-open", "false");
    });
  }

  test("the number and its unit never touch", async ({ page }) => {
    await openLogger(page);
    await weight(page).tap();
    for (const key of ["2", "5", "3", "0"]) await page.getByTestId(`keypad-key-${key}`).tap();
    const gap = await weight(page).evaluate(el => {
      const unit = el.closest("label")!.querySelector("span")!.getBoundingClientRect();
      return unit.left - el.getBoundingClientRect().right;
    });
    expect(gap).toBeGreaterThanOrEqual(3);
  });

  test("a tap outside puts the pad away, and buttons still work on that tap", async ({ page }) => {
    await openLogger(page);
    await weight(page).tap();
    await expect(pad(page)).toHaveAttribute("data-open", "true");
    await page.locator(".tr-set.tr-label").first().tap();
    await expect(weight(page)).not.toBeFocused();

    // The label's unit is part of the field, not outside it.
    await weight(page).tap();
    await page.locator(".tr-set label span").first().tap();
    await expect(weight(page)).toBeFocused();

    await page.locator(".tr-check-btn").first().tap();
    await expect(page.getByTestId("workout-rest-bar")).toHaveAttribute("data-state", "open");
    await expect(weight(page)).not.toBeFocused();
    await expect(pad(page)).toHaveAttribute("data-open", "false");

    // With a rest running, the timer rides above the pad.
    await weight(page, 2).tap();
    await expect(pad(page)).toHaveAttribute("data-open", "true");
    await page.waitForTimeout(500);
    await shot(page, "keypad-rest");
    const timer = (await page.getByTestId("workout-rest-bar").boundingBox())!;
    expect(timer.y + timer.height).toBeLessThanOrEqual((await pad(page).boundingBox())!.y + 1);
  });

  test("the list makes room, so the row being typed in clears the rest timer too", async ({ page }) => {
    await openLogger(page);
    await page.locator(".tr-check-btn").first().tap();
    await expect(page.getByTestId("workout-rest-bar")).toHaveAttribute("data-state", "open");
    const list = page.locator(".tr-logger .tr-scroll");
    const resting = await list.evaluate(el => getComputedStyle(el).paddingBottom);
    // The last set of the first lift: the plate line under it stays in view as well.
    await weight(page, 3).first().tap();
    await page.waitForTimeout(600);
    await shot(page, "keypad-row-above-rest");
    const barTop = (await page.getByTestId("workout-rest-bar").boundingBox())!.y;
    const row = (await weight(page, 3).first().boundingBox())!;
    const plates = (await page.locator(".tr-lift").first().locator(".tr-load").boundingBox())!;
    expect(row.y + row.height).toBeLessThan(barTop);
    expect(plates.y + plates.height).toBeLessThan(barTop);
    // A row that starts underneath the pad glides up above the timer.
    const below = page.getByRole("textbox", { name: "Back squat weight 2" });
    expect((await below.boundingBox())!.y).toBeGreaterThan(barTop);
    await below.focus();
    await page.waitForTimeout(600);
    await shot(page, "keypad-row-scrolled");
    const lifted = (await below.boundingBox())!;
    expect(lifted.y + lifted.height).toBeLessThan((await page.getByTestId("workout-rest-bar").boundingBox())!.y);
    await page.getByTestId("keypad-done").tap();
    await page.waitForTimeout(500);
    expect(await list.evaluate(el => getComputedStyle(el).paddingBottom)).toBe(resting);
  });

  test("the last field stays visible above the pad", async ({ page }) => {
    await openLogger(page);
    const last = page.locator(".tr-set input").last();
    await last.tap();
    await expect(pad(page)).toHaveAttribute("data-open", "true");
    await page.waitForTimeout(600);
    const field = (await last.boundingBox())!;
    expect(field.y + field.height).toBeLessThanOrEqual((await pad(page).boundingBox())!.y);
    await expect(page.getByTestId("keypad-next")).toBeDisabled();
  });
});
