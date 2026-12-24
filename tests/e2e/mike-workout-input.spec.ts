import { expect, test, type CDPSession, type Page } from "@playwright/test";

/* Logging a set with real touches: a finger stays down for a moment, so what is under it when it lifts matters. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const row = (id: string, rest = 90) => ({ id, weight: "60", reps: "8", kind: "working", rest });
const lift = (id: string, exerciseId: string) => ({
  id, rows: [1, 2, 3].map(n => row(`${id}-${n}`)),
  slot: { id: `slot-${id}`, exerciseId, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" },
});

async function openLogger(page: Page) {
  await page.addInitScript(({ lifts }) => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
      settings: { enabled: true, unit: "lb", increments: { barbellUpper: 5, barbellLower: 5, dumbbell: 5, machine: 5 },
        equipment: ["barbell"], excludedExercises: [], restTimerSound: true },
      draft: { id: "draft-1", name: "Push day", unit: "lb", start: Date.now() - 754_000, lifts },
    }));
  }, { lifts: [lift("a", "barbell-bench-press"), lift("b", "barbell-back-squat"), lift("c", "barbell-bench-press")] });
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.locator(".tr-bubble-main").tap();
  await expect(page.locator(".tr-logger")).toHaveAttribute("data-open", "true");
  await page.waitForTimeout(600);
  return page.context().newCDPSession(page);
}
const draft = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).draft);
const setOf = async (page: Page, id: string) => (await draft(page)).lifts.flatMap((l: { rows: { id: string }[] }) => l.rows).find((r: { id: string }) => r.id === id);
const pad = (page: Page) => page.getByTestId("workout-keypad");
const list = (page: Page) => page.locator(".tr-logger .tr-scroll");
const top = (page: Page) => list(page).evaluate(el => el.scrollTop);

type Point = { x: number; y: number };
const touch = (cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", at?: Point) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });

/** A tap as a finger makes it: down, a tenth of a second, up. */
async function press(page: Page, cdp: CDPSession, id: string, part = .5) {
  const box = (await page.getByTestId(id).boundingBox())!;
  await touch(cdp, "touchStart", { x: box.x + box.width / 2, y: box.y + box.height * part });
  await page.waitForTimeout(100);
  await touch(cdp, "touchEnd");
}
async function drag(page: Page, cdp: CDPSession, from: Point, by: Point, steps = 12) {
  await touch(cdp, "touchStart", from);
  for (let i = 1; i <= steps; i++) {
    await touch(cdp, "touchMove", { x: from.x + by.x * i / steps, y: from.y + by.y * i / steps });
    await page.waitForTimeout(16);
  }
  await touch(cdp, "touchEnd");
}
const field = (page: Page, id: string, kind: "decimal" | "integer") => page.locator(`#${id} [data-set-keypad=${kind}]`);
async function openPad(page: Page, id: string, kind: "decimal" | "integer" = "decimal") {
  await field(page, id, kind).tap();
  await expect(pad(page)).toHaveAttribute("data-open", "true");
  await page.waitForTimeout(450);
}

for (const part of [.1, .35, .6, .9]) test(`Done never presses what is behind the pad (${part * 100}% down the key)`, async ({ page }) => {
  const cdp = await openLogger(page);
  await page.locator("#a-1 .tr-check-btn").tap();
  await expect(page.getByTestId("workout-rest-bar")).toHaveAttribute("data-state", "open");
  await openPad(page, "a-1");
  const before = (await draft(page)).timer;
  const key = (await page.getByTestId("keypad-done").boundingBox())!;
  await press(page, cdp, "keypad-done", part);
  // A quick second tap in the same place is ignored too.
  await page.touchscreen.tap(key.x + key.width / 2, key.y + key.height * part);
  await page.waitForTimeout(700);
  await expect(pad(page)).toHaveAttribute("data-open", "false");
  expect((await draft(page)).timer).toEqual(before);
  await expect(page.locator(".tr-sheet")).toHaveCount(0);
});

test("Done logs the set it was typed in and starts its rest", async ({ page }) => {
  const cdp = await openLogger(page);
  await openPad(page, "a-1");
  for (const key of ["8", "0"]) await press(page, cdp, `keypad-key-${key}`);
  await press(page, cdp, "keypad-done");
  await expect(page.locator("#a-1")).toHaveAttribute("data-done", "true");
  expect((await draft(page)).timer.id).toBe("a-1");
  expect(await setOf(page, "a-1")).toMatchObject({ weight: "80", reps: "8", done: expect.any(String) });
});

test("starting a rest from its sheet logs the set", async ({ page }) => {
  await openLogger(page);
  await page.locator("#a-2 .tr-rest-chip").tap();
  await page.getByRole("button", { name: "Start rest" }).tap();
  await expect(page.locator("#a-2")).toHaveAttribute("data-done", "true");
  expect((await draft(page)).timer.id).toBe("a-2");
});

test("decimals keep the pad up", async ({ page }) => {
  const cdp = await openLogger(page);
  await openPad(page, "a-1");
  for (const key of ["1", "3", "5", "dot", "5"]) await press(page, cdp, `keypad-key-${key}`);
  await expect(field(page, "a-1", "decimal")).toBeFocused();
  await expect(field(page, "a-1", "decimal")).toHaveValue("135.5");
  await expect(pad(page)).toHaveAttribute("data-open", "true");
  await field(page, "a-2", "decimal").tap();
  for (const key of ["dot", "5"]) await press(page, cdp, `keypad-key-${key}`);
  await expect(field(page, "a-2", "decimal")).toHaveValue("0.5");
  // The key that has nothing left to do keeps the pad up as well.
  await press(page, cdp, "keypad-key-dot");
  await expect(field(page, "a-2", "decimal")).toBeFocused();
  await press(page, cdp, "keypad-done");
  expect(await setOf(page, "a-1")).toMatchObject({ weight: "135.5" });
  expect(await setOf(page, "a-2")).toMatchObject({ weight: "0.5", done: expect.any(String) });
});

test("Next onto the last field keeps the pad up", async ({ page }) => {
  const cdp = await openLogger(page);
  await openPad(page, "c-3");
  await press(page, cdp, "keypad-next");
  await page.waitForTimeout(300);
  await expect(field(page, "c-3", "integer")).toBeFocused();
  await expect(pad(page)).toHaveAttribute("data-open", "true");
});

test("a logged set is edited in place", async ({ page }) => {
  const cdp = await openLogger(page);
  await page.locator("#a-1 .tr-check-btn").tap();
  await expect(page.locator("#a-1")).toHaveAttribute("data-done", "true");
  const before = await draft(page);
  await openPad(page, "a-1");
  for (const key of ["6", "2", "dot", "5"]) await press(page, cdp, `keypad-key-${key}`);
  await press(page, cdp, "keypad-next");
  await press(page, cdp, "keypad-key-9");
  await expect(page.locator("#a-1")).toHaveAttribute("data-done", "true");
  await press(page, cdp, "keypad-done");
  await page.waitForTimeout(400);
  expect(await setOf(page, "a-1")).toMatchObject({ weight: "62.5", reps: "9", done: before.lifts[0].rows[0].done });
  expect((await draft(page)).timer).toEqual(before.timer);
  // Emptied and left, it keeps the number it was logged with.
  await openPad(page, "a-1", "integer");
  await press(page, cdp, "keypad-key-backspace");
  await expect(field(page, "a-1", "integer")).toHaveValue("");
  await press(page, cdp, "keypad-done");
  await expect(field(page, "a-1", "integer")).toHaveValue("9");
  expect((await setOf(page, "a-1")).done).toBe(before.lifts[0].rows[0].done);
});

test.describe("the list scrolls under a finger", () => {
  test("straight after Done, while it is still settling", async ({ page }) => {
    const cdp = await openLogger(page);
    await list(page).evaluate(el => { el.scrollTop = el.scrollHeight; });
    await openPad(page, "c-3");
    await press(page, cdp, "keypad-done");
    const from = await top(page);
    await drag(page, cdp, { x: 60, y: 200 }, { x: 0, y: 240 });
    const moved = from - await top(page);
    expect(moved).toBeGreaterThan(200);
    // Nothing pulls it back afterwards.
    const after = await top(page);
    await page.waitForTimeout(600);
    expect(await top(page)).toBeLessThanOrEqual(after + 1);
  });

  for (const at of ["#a-1", "#a-1 .tr-check-btn", "#a-1 [data-set-keypad=decimal]", ".tr-glassbar-rest", ".tr-glassbar .tr-rest-step"]) test(`from ${at} with a logged set`, async ({ page }) => {
    const cdp = await openLogger(page);
    await page.locator("#a-1 .tr-check-btn").tap();
    await page.waitForTimeout(500);
    const timer = (await draft(page)).timer;
    const box = (await page.locator(at).first().boundingBox())!;
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await drag(page, cdp, start, { x: 0, y: -160 });
    expect(await top(page)).toBeGreaterThan(110);
    // The drag is not a tap: the timer and the set are as they were.
    await page.waitForTimeout(400);
    expect((await draft(page)).timer).toEqual(timer);
    await expect(page.locator(".tr-sheet")).toHaveCount(0);
    await expect(page.locator("#a-1")).toHaveAttribute("data-done", "true");
  });

  test("on a slanted drag that starts on a set", async ({ page }) => {
    const cdp = await openLogger(page);
    await page.locator("#a-1 .tr-check-btn").tap();
    await page.waitForTimeout(500);
    const box = (await page.locator("#b-2").boundingBox())!;
    await drag(page, cdp, { x: box.x + box.width * .6, y: box.y + box.height / 2 }, { x: -130, y: -150 });
    expect(await top(page)).toBeGreaterThan(90);
    await expect(page.locator(".tr-swipe[data-open]")).toHaveCount(0);
  });
});
