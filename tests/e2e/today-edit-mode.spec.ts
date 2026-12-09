import { expect, test, type Page } from "@playwright/test";

/* Today's in-place edit mode (owner 2026-12-08: "like the iPhone home screen"):
 * Edit Today makes the sections wiggle in place, "−" removes one, "+" adds it
 * back, dragging moves one, ✓ finishes, and the layout survives a reload.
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

const frameOrder = (page: Page) =>
  page.locator("[data-edit-frame]").evaluateAll((els) => els.map((el) => el.getAttribute("data-edit-frame")));

test("edit Today in place: remove, add back, drag to reorder, done, and it persists", async ({ page }) => {
  await seed(page);
  await page.getByTestId("today-edit-layout").click();
  await expect(page.getByTestId("today-edit-bar")).toBeVisible();
  await expect(page.getByTestId("today-edit-layout")).toHaveCount(0);
  expect(await frameOrder(page)).toEqual(["week", "score", "body", "calories", "meals", "summary"]);
  // Meals is where food is logged: it can move but has no "−".
  await expect(page.getByTestId("today-edit-remove-meals")).toHaveCount(0);
  await page.waitForTimeout(400);
  await shot(page, "20-edit-mode");

  // − removes Sleep & weight.
  await page.getByTestId("today-edit-remove-body").click();
  await expect(page.getByTestId("today-edit-frame-body")).toHaveCount(0);

  // + lists hidden sections; add Glucose back.
  await page.getByTestId("today-edit-add").click();
  await expect(page.getByTestId("today-edit-add-menu")).toBeVisible();
  await expect(page.getByTestId("today-edit-add-body")).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, "21-add-menu");
  await page.getByTestId("today-edit-add-glucose").click();
  await expect(page.getByTestId("today-edit-frame-glucose")).toBeVisible();
  // Adding scrolls the new section into view; let that settle before measuring.
  await page.waitForTimeout(700);

  // Drag Calories (mouse: press and move) above the score.
  const calories = page.getByTestId("today-edit-frame-calories");
  const score = page.getByTestId("today-edit-frame-score");
  // Both cards on screen, as a person would have them before dragging.
  await score.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(150);
  const from = (await calories.boundingBox())!;
  const to = (await score.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + 20, { steps: 4 });
  // Land the dragged card's centre just above the score card's centre.
  const delta = (to.y + to.height / 2) - (from.y + from.height / 2) - 20;
  await page.mouse.move(from.x + from.width / 2, from.y + 40 + delta, { steps: 12 });
  await shot(page, "22-dragging");
  await page.mouse.up();
  await expect.poll(() => frameOrder(page)).toEqual(["week", "calories", "score", "glucose", "meals", "summary"]);

  // ✓ finishes; Today shows the new layout, and it survives a reload.
  await page.getByTestId("today-edit-done").click();
  await expect(page.getByTestId("today-edit-bar")).toHaveCount(0);
  await expect(page.getByTestId("today-glucose")).toBeVisible();
  await expect(page.getByTestId("score-page-body")).toHaveCount(0);
  await page.reload();
  const tops = await Promise.all(["calories-macros", "diary-nutrient-preview"].map(async (id) => (await page.getByTestId(id).boundingBox())!.y));
  expect(tops[0]).toBeLessThan(tops[1]);
  await page.evaluate(() => document.querySelector(".scroll-viewport")?.scrollTo(0, 0));
  await shot(page, "23-after-edit");
});

test("keyboard: move buttons reorder, Escape finishes", async ({ page }) => {
  await seed(page);
  await page.getByTestId("today-edit-layout").click();
  await page.getByRole("button", { name: "Move Day summary up" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => frameOrder(page)).toEqual(["week", "score", "body", "calories", "summary", "meals"]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("today-edit-bar")).toHaveCount(0);
});

// Owner report on build 123 (2026-12-08): "the top bar gets bugged whenever I
// move items around". Leaving edit mode remounted the calorie card and the pin
// effect kept measuring the detached one, so the summary bar latched on.
test("the pinned summary never latches on at the top after leaving edit mode", async ({ page }) => {
  await seed(page);
  const pin = page.getByTestId("pinned-summary");
  const scrollTo = (top: number) =>
    page.evaluate((y) => { document.querySelector<HTMLElement>(".scroll-viewport")!.scrollTop = y; }, top);

  await expect(page.getByTestId("today-edit-layout")).toBeVisible();
  await scrollTo(0);
  await expect(pin).not.toHaveClass(/is-visible/);

  await page.getByTestId("today-edit-layout").click();
  await expect(page.getByTestId("today-edit-bar")).toBeVisible();
  await page.getByRole("button", { name: "Move Day summary up" }).focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("today-edit-done").click();
  await expect(page.getByTestId("today-edit-bar")).toHaveCount(0);

  await scrollTo(3);
  await expect(pin).not.toHaveClass(/is-visible/);
  await scrollTo(0);
  await expect(pin).not.toHaveClass(/is-visible/);

  // It still pins once the card really leaves the top edge.
  await page.evaluate(() => {
    const spacer = document.createElement("div");
    spacer.style.cssText = "height:2000px;flex:none";
    document.querySelector(".page-content")!.appendChild(spacer);
  });
  await scrollTo(900);
  await expect(pin).toHaveClass(/is-visible/);
  await scrollTo(0);
  await expect(pin).not.toHaveClass(/is-visible/);
});
