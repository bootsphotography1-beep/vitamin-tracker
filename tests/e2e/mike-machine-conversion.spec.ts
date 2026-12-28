import { test, expect, type Page } from "@playwright/test";

async function openWorkout(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("mike:coach:v1")) return;
    const unit = "lb";
    const lifts = ["plate-loaded-chest-press", "lat-pulldown"].map((exerciseId, i) => ({
      id: "lift-" + i, rows: [1,2,3].map(n => ({ id: i + "-" + n, weight: i ? "100" : n === 3 ? "150" : "160",
        reps: "8", kind: "working", rest: 90, done: !i && n === 1 ? new Date().toISOString() : undefined })),
      slot: { id: "slot-" + i, exerciseId, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" },
    }));
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
      settings: { enabled: true, unit, increments: { barbellUpper: 5, barbellLower: 10, dumbbell: 5, machine: 10 },
        equipment: ["machine", "cable"], excludedExercises: [], restTimerSound: true },
      loadingByExercise: { "plate-loaded-chest-press": { unit, machinePresetId: "technogym-pure-strength-chest-press" } },
      draft: { id: "draft-1", name: "Upper body", unit, start: Date.now() - 754_000, lifts },
    }));
  });
  await page.goto("/");
  await resume(page);
}

async function resume(page: Page) {
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15000 });
  await page.locator(".tr-bubble-main").click();
  const logger = page.locator(".tr-logger");
  await expect(logger).toHaveAttribute("data-open", "true");
  await logger.evaluate(async el => { await Promise.allSettled(el.getAnimations().map(a => a.finished)); });
}
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!));
async function capture(page: Page, name: string) {
  await page.waitForTimeout(600);
  const sheet = page.locator(".tr-machine");
  expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + "/" + name + ".png" });
}

test.setTimeout(60_000);
test.use({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

for (const colorScheme of ["dark", "light"] as const) {
  test(colorScheme + " machine picker previews, cancels and applies only to the first unfinished set", async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openWorkout(page);
    const picker = page.getByRole("button", { name: /Machine for .*Technogym/ });
    await picker.click();
    const sheet = page.locator(".tr-machine");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[aria-current="true"]')).toContainText("Technogym");
    await expect(page.locator(".tr-sheet .mike-motion-sheet")).toHaveCSS("transition-timing-function", "cubic-bezier(0.65, 0, 0.35, 1)");
    await capture(page, "machine-picker-" + colorScheme);
    await sheet.getByRole("button", { name: /Hammer Strength/ }).click();
    await expect(sheet.locator("strong")).toHaveText("144 lbs");
    await capture(page, "weight-conversion-" + colorScheme);
    await sheet.getByRole("button", { name: "Feels heavier" }).click();
    await expect(sheet.locator("strong")).toHaveText("139 lbs");
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toHaveCount(0);
    expect((await saved(page)).loadingByExercise["plate-loaded-chest-press"].machineProfiles).toBeUndefined();
    await picker.click();
    await sheet.getByRole("searchbox").fill("hammer");
    await sheet.getByRole("button", { name: /Hammer Strength/ }).click();
    await sheet.getByRole("button", { name: "Gym and machine settings" }).click();
    await sheet.getByLabel("Gym name").fill("Midtown");
    await sheet.getByRole("button", { name: "Feels heavier" }).click();
    await sheet.getByRole("button", { name: "Apply converted weight" }).click();
    await expect(sheet).toHaveCount(0);
    const workout = await saved(page);
    expect(workout.draft.lifts[0].rows.map((r: { weight: string }) => r.weight)).toEqual(["160", "139", "150"]);
    expect(workout.draft.lifts[0].rows[0].done).toBeTruthy();
    expect(workout.draft.lifts[1].rows[0].weight).toBe("100");
    await page.reload();
    await resume(page);
    await page.getByRole("button", { name: /Machine for .*Hammer Strength/ }).click();
    await sheet.getByRole("button", { name: /Hammer Strength/ }).click();
    await expect(sheet).toContainText("5% heavier");
    await expect(sheet).toContainText("Midtown");
  });
}

test("a first-time cable comparison works on a narrow screen with reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openWorkout(page);
  await page.locator("button.tr-load").last().click();
  const sheet = page.locator(".tr-machine");
  await sheet.getByRole("button", { name: /Rogue.*Functional Trainer/ }).click();
  await sheet.getByRole("button", { name: "Compare machines" }).click();
  await sheet.getByRole("button", { name: /Rogue.*Monster Lat Pulldown/ }).click();
  await expect(sheet.locator("strong")).toHaveText("50 lbs");
  await sheet.getByLabel("Usual weight").fill("130");
  await expect(sheet.locator("strong")).toHaveText("60 lbs");
  await sheet.getByRole("button", { name: "Apply converted weight" }).click();
  await expect(page.locator("button.tr-load").last()).toContainText("Pin at 60 lbs");
});
