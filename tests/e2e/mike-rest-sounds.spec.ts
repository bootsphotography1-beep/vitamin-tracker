import { expect, test, type Page } from "@playwright/test";

/* Train settings › Rest timer sound: ten sounds to hear and pick from, kept, and rung when a rest ends. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const NAMES = ["Classic bell", "Soft chime", "Double tap", "Crisp ping", "Warm gong", "Bright marimba", "Airy ding", "Digital beep", "Glass tone", "Deep pulse"];

async function open(page: Page, extra: object = {}, dark = false) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.addInitScript(extra => {
    // Every sound the page starts, by length: the ten files differ.
    const played: number[] = [];
    (window as unknown as { played: number[] }).played = played;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: []) { played.push(this.buffer!.duration); return start.apply(this, args); };
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
      settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
        equipment: ["barbell"], excludedExercises: [], restTimerSound: true },
      ...extra,
    }));
  }, extra);
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
}

const played = (page: Page) => page.evaluate(() => (window as unknown as { played: number[] }).played);
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).settings.restTimerTone);

async function settings(page: Page) {
  await page.getByRole("button", { name: "Train", exact: true }).first().tap();
  await page.getByRole("button", { name: "Train settings" }).first().tap();
  await expect(page.getByRole("switch", { name: "Rest timer sound" })).toBeVisible();
  await page.waitForTimeout(500);
}

for (const dark of [false, true]) test(`every sound can be heard and picked (${dark ? "dark" : "light"})`, async ({ page }) => {
  await open(page, {}, dark);
  await settings(page);
  const toggle = page.locator(".tr-tone-toggle");
  await expect(toggle).toContainText("Classic bell");

  // The list grows into place on the S-curve: partly open on the way, never all at once.
  const heights = await toggle.evaluate(async el => {
    const seen: number[] = [];
    (el as HTMLElement).click();
    const from = performance.now();
    while (performance.now() - from < 450) {
      await new Promise(requestAnimationFrame);
      seen.push(document.querySelector("[aria-label='Rest timer sound'][role=radiogroup]")?.closest(".mike-inline-reveal")?.getBoundingClientRect().height ?? 0);
    }
    return seen;
  });
  const full = heights.at(-1)!;
  expect(full).toBeGreaterThan(400);
  expect(heights.filter(h => h > full * 0.05 && h < full * 0.95).length).toBeGreaterThan(3);
  expect(await page.locator(".tr-tones .mike-inline-reveal").last().evaluate(el => getComputedStyle(el).transitionTimingFunction)).toContain("cubic-bezier(0.65, 0, 0.35, 1)");

  const group = page.getByRole("radiogroup", { name: "Rest timer sound" });
  await expect(group.getByRole("radio")).toHaveText(NAMES);
  for (const [i, name] of NAMES.entries()) {
    await group.getByRole("radio", { name }).tap();
    await expect(group.getByRole("radio", { name })).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => (await played(page)).length, name).toBe(i + 1);
  }
  await expect(group.locator("[aria-checked=true]")).toHaveCount(1);
  expect(await saved(page)).toBe("deep-pulse");
  expect((await group.getByRole("radio").first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS_DIR) {
    await toggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/tones-${dark ? "dark" : "light"}.png` });
  }

  await page.reload();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await settings(page);
  await expect(page.locator(".tr-tone-toggle")).toContainText("Deep pulse");

  // With the sound off there is nothing to pick.
  await page.getByRole("switch", { name: "Rest timer sound" }).tap();
  await expect(page.locator(".tr-tone-toggle")).toHaveCount(0);
});

test("a rest ends with the sound that was picked", async ({ page }) => {
  const now = Date.now();
  await open(page, {
    settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
      equipment: ["barbell"], excludedExercises: [], restTimerSound: true, restTimerTone: "warm-gong" },
    draft: { id: "draft-1", name: "Push day", unit: "kg", start: now - 754_000, lifts: [{ id: "a",
      rows: [1, 2].map(n => ({ id: `a-${n}`, weight: "60", reps: "8", kind: "working", rest: 90 })),
      slot: { id: "slot-a", exerciseId: "barbell-bench-press", role: "main", sets: 2, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" } }] },
  });
  await page.locator(".tr-bubble-main").tap();
  await expect(page.locator(".tr-logger")).toHaveAttribute("data-open", "true");
  await page.waitForTimeout(600);
  await page.locator("#a-1 .tr-check-btn").tap();
  const take = page.getByTestId("workout-rest-bar").getByRole("button", { name: "Take off 15 seconds" });
  for (let i = 0; i < 6; i++) await take.tap();
  // The gong is the only one of the ten longer than two seconds.
  await expect.poll(async () => (await played(page)).filter(length => length > 2).length).toBe(1);
});
