import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every(
          (a) =>
            a.effect?.getTiming().iterations === Infinity ||
            a.playState === "finished" ||
            a.playState === "idle",
        ),
    undefined,
    { timeout: 5000 },
  );
  await page.waitForTimeout(250);
}

async function seedNewUser(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    window.localStorage.clear();
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      }),
    );
    window.localStorage.setItem("mike:post-onboarding-help-guide:v1", "seen");
    window.localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  });
  await page.reload();
  await settle(page);
}

async function openOatsPortion(page: Page) {
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
  const searchInput = page.getByRole("searchbox", { name: "Search foods" });
  await expect(searchInput).toBeVisible();
  await searchInput.fill("Oats");

  const firstResult = page.getByRole("button", { name: /kcal per 100 g/i }).first();
  await expect(firstResult).toBeVisible();
  await firstResult.click();

  await expect(page.getByTestId("portion")).toBeVisible();
}

async function assertZeroAxeViolations(page: Page, surfaceName: string) {
  await settle(page);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(results.violations, `Axe violations on ${surfaceName}`).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
});

test("PortionScreen -> measuring sheet -> Help anchor + axe 0 violations on all 3 surfaces", async ({ page }) => {
  await seedNewUser(page);
  await assertZeroAxeViolations(page, "Today (new user)");

  // Open MeasureGuideSheet from the PortionScreen (the checklist that used to link here was removed from Today)
  await openOatsPortion(page);
  await page.getByTestId("portion-how-to-measure").click();
  const sheet = page.getByTestId("measure-guide-sheet");
  await expect(sheet).toBeVisible();

  // The sheet shows only the cups & spoons guide; the food scale lives in Ask Mike.
  await expect(page.getByTestId("measure-sheet-ask-mike")).toBeVisible();
  await expect(page.getByTestId("measure-sheet-panel-measuring-tools")).toBeVisible();
  await expect(sheet.locator(".mike-guide-sheet__step")).toHaveCount(4);

  const sheetVideo = page.getByTestId("measure-sheet-video");
  await expect(sheetVideo).toHaveAttribute("href", /^https:\/\/www\.youtube\.com\/watch\?v=rFQAUwMsnNk/);

  await assertZeroAxeViolations(page, "MeasureGuideSheet");

  // Navigate to Full guide in Help
  await page.getByTestId("measure-sheet-open-help").click();
  const helpScreen = page.getByTestId("help-faq-screen");
  await expect(helpScreen).toBeVisible();

  // The food-scale guide now lives in Ask Mike; Help keeps a section that links to it.
  const toolsSection = page.locator("#help-measuring-tools");
  await expect(page.getByTestId("food-scale-ask-mike")).toBeVisible();
  await expect(page.getByTestId("help-ask-mike-scale")).toBeVisible();
  await expect(toolsSection).toBeVisible();
  await expect(page.getByTestId("measuring-tools-guide")).toHaveAttribute("id", "help-measuring-tools");

  await expect(page.getByTestId("guide-video-measuring-tools")).toHaveAttribute(
    "href",
    /^https:\/\/www\.youtube\.com\/watch\?v=rFQAUwMsnNk/,
  );

  // Verify #help-measuring-tools is scrolled into the visible viewport
  await expect(toolsSection).toBeInViewport();
  await expect
    .poll(async () =>
      toolsSection.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.top < window.innerHeight * 0.5;
      }),
    )
    .toBe(true);

  await assertZeroAxeViolations(page, "Help & FAQ measuring guides");

  const stored = await page.evaluate(() => {
    const raw = window.localStorage.getItem("mike:getting-started:v1");
    return raw ? JSON.parse(raw) : null;
  });
  expect(stored?.measuringGuideOpened).toBe(true);
});

test("PortionScreen How to measure opens the cups & spoons sheet for a cup serving", async ({ page }) => {
  await seedNewUser(page);

  await openOatsPortion(page);

  // Default weight unit (g): the sheet still shows the cups & spoons guide (the food scale lives in Ask Mike).
  await page.getByTestId("portion-how-to-measure").click();
  await expect(page.getByTestId("measure-guide-sheet")).toBeVisible();
  await expect(page.getByTestId("measure-sheet-panel-measuring-tools")).toBeVisible();
  await page.getByTestId("measure-sheet-done").click();
  await expect(page.getByTestId("measure-guide-sheet")).toHaveCount(0);

  // Switch Serving Size picker to cup (US cup) -> same cups & spoons guide
  const unitSelect = page.getByTestId("portion-unit-select");
  const tagName = await unitSelect.evaluate((el) => el.tagName.toLowerCase());
  if (tagName === "select") {
    await unitSelect.selectOption({ label: "cup (US cup)" });
  } else {
    await unitSelect.click();
    await page.getByRole("option", { name: /cup \(US cup\)/i }).or(page.getByText("cup (US cup)")).first().click();
  }

  await page.getByTestId("portion-how-to-measure").click();
  await expect(page.getByTestId("measure-guide-sheet")).toBeVisible();
  await expect(page.getByTestId("measure-sheet-panel-measuring-tools")).toBeVisible();
});

test("PortionScreen (g unit) measuring sheet: Ask Mike hands off to Mike, and a guest gets the sign-up card", async ({ page }) => {
  await seedNewUser(page);
  await openOatsPortion(page);

  // Default weight unit (g): the cups & spoons sheet offers the food-scale guide through Ask Mike.
  await page.getByTestId("portion-how-to-measure").click();
  await expect(page.getByTestId("measure-guide-sheet")).toBeVisible();
  await expect(page.getByTestId("measure-sheet-panel-measuring-tools")).toBeVisible();
  await page.getByTestId("measure-sheet-ask-mike").click();

  // The hand-off closes the guide and lands on the Mike tab. A guest cannot write to Mike, so the
  // sign-up card answers instead of posting the food-scale question (MikeNotesPage: guests get no prompt).
  // The signed-in path, where the question is posted, is covered in tests/mike-notes-ui.test.tsx.
  await expect(page.getByTestId("measure-guide-sheet")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("mike-guest-signup")).toBeVisible();
});
