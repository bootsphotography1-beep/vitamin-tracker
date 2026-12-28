import { expect, test, type Page } from "@playwright/test";

/* The running rest and notes at phone size. SHOTS_DIR saves screenshots. */

const row = (id: string, rest = 90) => ({ id, weight: "60", reps: "8", kind: "working", rest });
const lift = (id: string, exerciseId: string) => ({
  id, rows: [1, 2, 3].map(n => row(`${id}-${n}`)),
  slot: { id: `slot-${id}`, exerciseId, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" },
});

async function openLogger(page: Page, { width = 390, height = 844, dark = false, locale = "en", rowUnit = undefined as string | undefined } = {}) {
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
  }, { lifts: [lift("a", "barbell-bench-press"), lift("b", "barbell-back-squat")]
    .map(l => ({ ...l, rows: l.rows.map(r => ({ ...r, unit: rowUnit })) })), locale });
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

test("a running rest stays bottom right, where it takes 15 seconds off or on and skips", async ({ page }) => {
  await openLogger(page);
  await page.locator(".tr-check-btn").first().click();
  const bar = page.getByTestId("workout-rest-bar");
  await expect(bar).toHaveAttribute("data-state", "open");
  const first = (await draft(page)).timer.endAt;
  await page.waitForTimeout(300);
  await shot(page, "rest-bar");
  expect(await fits(page, ".tr-glassbar")).toBeTruthy();
  const corner = (await bar.boundingBox())!;
  expect(390 - corner.x - corner.width).toBeLessThan(20);
  expect(844 - corner.y - corner.height).toBeLessThan(20);
  const buttons = await bar.locator("button").all();
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await bar.getByRole("button", { name: "Add 15 seconds" }).click();
  expect((await draft(page)).timer.endAt).toBe(first + 15_000);
  await bar.getByRole("button", { name: "Take off 15 seconds" }).click();
  expect((await draft(page)).timer.endAt).toBe(first);

  // Setting the length leaves the running rest where it is, and as it is.
  const card = page.locator(".tr-rest-pick");
  await page.locator(".tr-lift-rest").first().click();
  await page.waitForTimeout(400);
  await expect(card.locator(".tr-wheel")).toBeVisible();
  await expect(card.getByRole("button", { name: "Skip rest" })).toHaveCount(0);
  expect(await bar.boundingBox()).toEqual(corner);
  const box = (await card.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(corner.y);
  await shot(page, "rest-both");
  await card.getByText("1:45", { exact: true }).click();
  await expect.poll(async () => (await draft(page)).lifts[0].rows[0].rest).toBe(105);
  expect((await draft(page)).timer.endAt).toBe(first);
  await card.getByRole("button", { name: "Done" }).click();
  await expect(card).toHaveCount(0);

  await bar.getByRole("button", { name: "Skip rest" }).click();
  await expect(bar).toHaveCount(0);
  expect((await draft(page)).timer).toBeUndefined();

  // Running out the clock says so, then the timer leaves by itself.
  await page.locator(".tr-check-btn").nth(1).click();
  await expect(bar).toHaveAttribute("data-state", "open");
  for (let i = 0; i < 7; i++) await bar.getByRole("button", { name: "Take off 15 seconds" }).click();
  await expect(bar.getByText("Rest is up")).toBeVisible();
  await page.waitForTimeout(260);
  await shot(page, "rest-ended");
  await expect(bar).toHaveCount(0, { timeout: 4000 });
  expect((await draft(page)).timer).toBeUndefined();
});

test("the rest countdown on the minimized workout opens the workout", async ({ page }) => {
  await openLogger(page);
  await page.locator(".tr-check-btn").first().click();
  await page.getByRole("button", { name: "Minimize", exact: true }).click();
  await page.locator(".tr-bubble-rest").click();
  await expect(page.locator(".tr-logger")).toHaveAttribute("data-open", "true");
  await expect(page.locator(".tr-rest-pick")).toHaveCount(0);
  await expect(page.getByTestId("workout-rest-bar")).toBeVisible();
});

test("the rest wheel hangs from the exercise's Rest timer, turns, and takes a typed length", async ({ page }) => {
  await openLogger(page);
  const button = page.locator(".tr-lift-rest").first(), card = page.locator(".tr-rest-pick"), list = card.locator(".tr-wheel > div");
  const rests = async () => (await draft(page)).lifts[0].rows.map((r: { rest: number }) => r.rest);
  const heads = page.locator(".tr-title").first(), before = await heads.boundingBox();
  await button.click();
  await page.waitForTimeout(400);
  const from = (await button.boundingBox())!, box = (await card.boundingBox())!;
  expect(Math.abs(box.y - from.y - from.height)).toBeLessThan(6);
  expect(box.height).toBeLessThan(844 / 4);
  expect(box.width).toBeLessThan(240);
  expect(await heads.boundingBox()).toEqual(before);
  await expect(card.locator("[data-on]")).toHaveText("1:30");
  await list.hover();
  await page.mouse.wheel(0, 88);
  await expect(card.locator("[data-on]")).toHaveText("2:00");
  await expect.poll(rests).toEqual([120, 120, 120]);
  await card.getByText("2:15", { exact: true }).click();
  await expect.poll(rests).toEqual([135, 135, 135]);
  await card.locator(".tr-rest-input").click();
  await page.keyboard.type("220");
  await page.keyboard.press("Enter");
  await expect(card).toHaveCount(0);
  expect(await rests()).toEqual([140, 140, 140]);
  // Opening it again never rounds the odd length.
  await button.click();
  await page.waitForTimeout(500);
  await expect(card.locator("[data-on]")).toHaveText("2:20");
  expect(await rests()).toEqual([140, 140, 140]);
  await card.getByRole("button", { name: "Done" }).click();
  await expect(card).toHaveCount(0);
  expect((await draft(page)).timer).toBeUndefined();
  // Low on the screen, the card opens above its button.
  const second = (await page.locator(".tr-lift-rest").nth(1).boundingBox())!;
  await page.setViewportSize({ width: 390, height: Math.round(second.y + second.height + 100) });
  await page.locator(".tr-lift-rest").nth(1).click();
  await page.waitForTimeout(400);
  const low = (await page.locator(".tr-lift-rest").nth(1).boundingBox())!, up = (await card.boundingBox())!;
  expect(Math.abs(up.y + up.height - low.y)).toBeLessThan(6);
});

test("the rest bar and its buttons ease on the S-curve", async ({ page }) => {
  await openLogger(page);
  await page.locator(".tr-check-btn").first().click();
  const curve = "cubic-bezier(0.65, 0, 0.35, 1)";
  for (const selector of [".tr-glassbar", ".tr-glassbar .tr-rest-fold", ".tr-glassbar .tr-rest-step", ".tr-glassbar .tr-rest-skip"]) {
    const easing = await page.locator(selector).first().evaluate(el => getComputedStyle(el).transitionTimingFunction);
    expect(easing.replaceAll(curve, "S").split(", ").every(part => part === "S"), selector).toBeTruthy();
  }
});

test("notes belong to an exercise, save while typing and survive a reload", async ({ page }) => {
  await openLogger(page);
  await expect(page.getByRole("button", { name: "Workout notes" })).toHaveCount(0);
  await page.locator(".tr-logger").getByRole("button", { name: "Notes", exact: true }).first().click();
  await expect(page.locator(".tr-sheet")).toHaveCount(0);
  const note = page.locator('.tr-logger textarea[name="note"]');
  await expect(note).toBeFocused();
  await page.keyboard.type("Elbows in, slow down");
  await page.waitForTimeout(300);
  const line = (await note.boundingBox())!.height;
  await page.keyboard.type(", pause on the chest and keep the shoulder blades together all the way up");
  await page.waitForTimeout(300);
  expect((await note.boundingBox())!.height).toBe(line + 2 * 22);
  await shot(page, "notes-typing");
  await page.reload();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.locator(".tr-bubble-main").click();
  await page.waitForTimeout(600);
  await expect(page.locator('.tr-logger textarea[name="note"]')).toHaveValue(/^Elbows in, slow down, pause/);
  await shot(page, "notes-logger");
});

for (const [locale, width, dark] of [["de", 320, false], ["fr", 375, true], ["hi", 320, true], ["ja", 375, false]] as const) {
  test(`the logger row, bar and rest picker fit ${width}px in ${locale}`, async ({ page }) => {
    await openLogger(page, { width, height: 667, dark, locale });
    await page.locator(".tr-check-btn").first().click();
    await page.waitForTimeout(400);
    await shot(page, `logger-${locale}`);
    await page.locator(".tr-lift-rest").nth(1).scrollIntoViewIfNeeded();
    await page.locator(".tr-lift-rest").nth(1).click();
    await page.waitForTimeout(400);
    await shot(page, `wheel-${locale}`);
    for (const part of [".tr-rest-pick", ".tr-rest-more", ".tr-rest-every", ".tr-rest-go"]) expect(await fits(page, part), part).toBeTruthy();
    await page.keyboard.press("Escape");
    await expect(page.locator(".tr-rest-pick")).toHaveCount(0);
    await page.locator(".tr-logger .tr-scroll").evaluate(el => { el.scrollTop = 0; });
    for (const part of [".tr-header", ".tr-stats", ".tr-lift-tools >> nth=0", "#a-1", ".tr-set.tr-label >> nth=0"])
      expect(await fits(page, part), part).toBeTruthy();
    // Every label of the header strip and the table reads in full.
    const cut = await page.locator(".tr-stats dt, .tr-stats dd, .tr-set.tr-label > span, .tr-lift-tools button").evaluateAll(els =>
      els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent));
    expect(cut).toEqual([]);
    await expect(page.locator(".tr-unitswitch")).toHaveCount(0);
    expect(await fits(page, ".tr-glassbar")).toBeTruthy();
    for (const part of [".tr-glassbar-rest", ".tr-rest-skip button", ".tr-rest-step >> nth=0", ".tr-rest-step >> nth=1"]) expect(await fits(page, part), part).toBeTruthy();
  });
}

test.describe("reordering", () => {
  test.use({ hasTouch: true });
  test("holding a title folds the lifts into bars under the finger, and the drop opens them", async ({ page }) => {
    await openLogger(page);
    const list = page.locator(".tr-logger .tr-scroll");
    const order = async () => (await draft(page)).lifts.map((l: { id: string }) => l.id).join();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, y?: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: y === undefined ? [] : [{ x: 150, y }] });
    const title = page.locator(".tr-title").nth(1);
    const box = (await title.boundingBox())!, y = box.y + box.height / 2;
    // Held and let go in place: nothing moves.
    await touch("touchStart", y);
    await page.waitForTimeout(700);
    await expect(list).toHaveAttribute("data-folded", "true");
    for (const bar of await page.locator(".tr-lift-head").all()) expect((await bar.boundingBox())!.height).toBeLessThan(52);
    const held = (await title.boundingBox())!;
    expect(Math.abs(held.y + held.height / 2 - y)).toBeLessThan(3);
    await shot(page, "reorder-held");
    await touch("touchEnd");
    await page.waitForTimeout(400);
    await expect(list).not.toHaveAttribute("data-folded");
    expect(await order()).toBe("a,b");
    expect(Math.abs((await title.boundingBox())!.y - box.y)).toBeLessThan(3);
    // Dragged up past the first bar.
    await touch("touchStart", y);
    await page.waitForTimeout(700);
    for (let i = 1; i <= 10; i++) await touch("touchMove", y - i * 7);
    await page.waitForTimeout(300);
    await touch("touchEnd");
    await page.waitForTimeout(400);
    expect(await order()).toBe("b,a");
    await expect(page.locator("#a-1")).toBeVisible();
  });
});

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

  test("the column names the unit, and a set in the other unit carries its own without touching the number", async ({ page }) => {
    await openLogger(page, { rowUnit: "lb" });
    await expect(page.locator(".tr-set.tr-label").first()).toContainText("kg");
    const gap = await weight(page).evaluate(el => {
      const unit = el.closest("label")!.querySelector("span")!.getBoundingClientRect();
      return unit.left - el.getBoundingClientRect().right;
    });
    expect(gap).toBeGreaterThanOrEqual(3);
    // A new number is in the workout's own unit, which the column already names.
    await weight(page).tap();
    for (const key of ["2", "5", "3", "0"]) await page.getByTestId(`keypad-key-${key}`).tap();
    await expect(page.locator("#a-1 label span")).toHaveCount(0);
  });

  test("a tap outside puts the pad away, and buttons still work on that tap", async ({ page }) => {
    await openLogger(page);
    await weight(page).tap();
    await expect(pad(page)).toHaveAttribute("data-open", "true");
    await page.locator(".tr-set.tr-label").first().tap();
    await expect(weight(page)).not.toBeFocused();

    // The whole cell is the field, not just its digits.
    await weight(page).tap();
    await page.locator("#a-1 label").tap({ position: { x: 5, y: 20 } });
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
