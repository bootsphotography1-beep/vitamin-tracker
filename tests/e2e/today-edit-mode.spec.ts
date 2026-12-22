import { expect, test, type Page } from "@playwright/test";

/* Today's widget grid (Mike Pass 2): Edit shows a minus on every widget
 * including Meals, the dock swaps for an Add widget / Done bar, minus removes
 * (Undo puts it back), the Add widget sheet adds one, holding and dragging
 * reorders, and the layout survives a reload.
 * Set SHOTS_DIR to also save screenshots for design review. */

test.use({ timezoneId: "America/Denver" });
const NOW = new Date("2026-12-09T02:00:00.000Z");
const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function seed(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{ id: "r1", date: "2026-12-08", foodId: "usda-173904", grams: 80, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 }],
      customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
}

const widgetOrder = (page: Page) =>
  page.locator("[data-widget]").evaluateAll((els) => els.map((el) => el.getAttribute("data-widget")));

test("edit Today: remove, undo, add from the sheet, drag to reorder, done, and it persists", async ({ page }) => {
  await seed(page);
  await page.getByTestId("today-edit-toggle").click();
  await expect(page.getByTestId("today-edit-bar")).toBeVisible();
  expect(await widgetOrder(page)).toEqual(["week", "summary", "meals", "hydration", "streak", "workout", "daySummary"]);
  await expect(page.getByTestId("widget-remove-meals")).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "20-edit-mode");

  await page.getByTestId("widget-remove-streak").click();
  await expect(page.getByTestId("widget-streak")).toHaveCount(0);
  await expect(page.getByTestId("undo-toast")).toContainText("Streak removed");
  await page.getByTestId("undo-toast-action").click();
  await expect(page.getByTestId("widget-streak")).toBeVisible();

  await page.getByTestId("today-edit-add").click();
  await expect(page.getByTestId("add-widget-sheet")).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "21-add-sheet");
  await page.getByTestId("add-widget-add-calories").click();
  await expect(page.getByTestId("add-widget-confirm")).toContainText("Calories added to Today");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("widget-calories")).toBeVisible();
  await page.waitForTimeout(500);

  // Hold Calories, then drag it onto Streak.
  const calories = page.getByTestId("widget-calories");
  const streak = page.getByTestId("widget-streak");
  await streak.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(200);
  const from = (await calories.boundingBox())!;
  const to = (await streak.boundingBox())!;
  const ax = from.x + from.width / 2, ay = from.y + from.height / 2;
  const bx = to.x + to.width / 2, by = to.y + to.height / 2;
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.waitForTimeout(260);
  for (let i = 1; i <= 14; i += 1) {
    await page.mouse.move(ax + ((bx - ax) * i) / 14, ay + ((by - ay) * i) / 14);
    await page.waitForTimeout(30);
  }
  await shot(page, "22-dragging");
  await page.mouse.up();
  await expect.poll(() => widgetOrder(page)).toEqual(["week", "summary", "meals", "hydration", "calories", "streak", "workout", "daySummary"]);

  await page.getByTestId("today-edit-done").click();
  await expect(page.getByTestId("today-edit-bar")).toHaveCount(0);
  await page.reload();
  await expect.poll(() => widgetOrder(page)).toEqual(["week", "summary", "meals", "hydration", "calories", "streak", "workout", "daySummary"]);
  await shot(page, "23-after-edit");
});

test("keyboard: move buttons reorder, Escape finishes", async ({ page }) => {
  await seed(page);
  await page.getByTestId("today-edit-toggle").click();
  await page.getByRole("button", { name: "Move Day summary earlier" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => widgetOrder(page)).toEqual(["week", "summary", "meals", "hydration", "streak", "daySummary", "workout"]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("today-edit-bar")).toHaveCount(0);
});
