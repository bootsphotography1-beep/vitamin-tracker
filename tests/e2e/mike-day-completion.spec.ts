import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

async function openDiary(page: Page, energy?: number | null) {
  await page.addInitScript(({ energy }) => {
    if (localStorage.getItem("bloom:v1")) return;
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "dinner-1", date, foodId: energy === undefined ? "usda-173944" : "private-dinner",
        grams: 118, meal: "dinner", name: energy === undefined ? "Banana" : "Dinner label", addedAt: 1,
      }],
      customFoods: energy === undefined ? [] : [{
        id: "private-dinner", name: "Dinner label", servingGrams: 118, servingLabel: "1 portion",
        perServing: { energy }, createdAt: 1,
      }],
      preferences: { diet: "none", exclusions: [] },
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }));
  }, { energy });
  await page.goto("/");
}

test("Dinner completion has real stats, traps focus, and persists without replay", async ({ page }) => {
  await openDiary(page);
  const prompt = page.getByRole("region", { name: "Done for the day?" });
  await expect(prompt).toBeVisible();
  const complete = prompt.getByRole("button", { name: "Mark day complete" });
  expect((await complete.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await expect(complete.locator(".mike-aura--button")).toHaveCount(1);
  await complete.click();

  const reward = page.getByRole("dialog", { name: "Day complete!" });
  await expect(reward).toBeVisible();
  expect(await reward.evaluate((node) => node.parentElement === document.body)).toBe(true);
  await expect(reward.getByRole("heading")).toBeFocused();
  await expect(reward.getByText("105 kcal")).toBeVisible();
  await expect(reward.getByText("Dinner", { exact: true })).toBeVisible();
  await expect(reward.getByText("Days in a row")).toBeVisible();
  await expect(reward.locator(".day-reward-date")).toBeVisible();
  await expect(reward.locator(".day-reward-badge")).toHaveCount(0);
  await expect(reward.locator(".mike-gem-art")).toHaveCount(9);
  await expect(reward.locator(".mike-gems-node")).toHaveCount(3);
  await expect(reward.getByRole("progressbar", { name: "Meal slots logged" })).toHaveAttribute("aria-valuetext", "1 of 4 meal slots");
  await expect(reward.locator(".mike-gems-count-value")).toHaveText("1");

  const done = reward.getByRole("button", { name: "Back to Diary" });
  await page.keyboard.press("Tab");
  await expect(done).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(done).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(reward).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reopen day" })).toBeFocused();
  await expect(page.locator(".app-header .mike-mascot")).toHaveAttribute("data-mike-mood", "thumbs-up");

  await page.reload();
  await expect(page.getByRole("region", { name: "Day complete" })).toBeVisible();
  await expect(reward).toHaveCount(0);
  await page.getByRole("button", { name: "Reopen day" }).click();
  await expect(prompt).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).completedDays)).toBeUndefined();
});

for (const [energy, expected] of [[null, "—"], [0, "0 kcal"]] as const) {
  test(`reduced-motion reward keeps reported energy ${expected}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 568 });
    await openDiary(page, energy);
    await page.evaluate(() => document.documentElement.setAttribute("data-mike-large-text", "true"));
    await page.getByRole("button", { name: "Mark day complete" }).click();
    const reward = page.getByRole("dialog", { name: "Day complete!" });
    await expect(reward.getByText(expected, { exact: true })).toBeVisible();
    await expect(reward.locator(".mike-fleck").first()).toHaveCSS("opacity", "0");
    await expect(reward.locator(".mike-stage-pose")).toHaveCSS("animation-name", "none");
    await expect(reward.locator(".mike-gem").first()).toHaveCSS("animation-name", "none");
    await expect(reward.locator(".mike-gems-track-fill")).toHaveCSS("animation-name", "none");
    await expect(reward.locator(".mike-gems-count-value")).toHaveText("1");
    const done = reward.getByRole("button", { name: "Back to Diary" });
    expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await done.click();
    await expect(page.getByRole("button", { name: "Reopen day" })).toBeFocused();
  });
}

test("removing the last Dinner entry clears completion and the prompt", async ({ page }) => {
  await openDiary(page);
  await page.getByRole("button", { name: "Mark day complete" }).click();
  await page.getByRole("button", { name: "Back to Diary" }).click();
  await page.getByRole("button", { name: "Banana 118 g" }).click();
  await page.getByRole("button", { name: "Remove entry", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove entry", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Diary" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Done for the day|Day complete/ })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).completedDays)).toBeUndefined();
});
