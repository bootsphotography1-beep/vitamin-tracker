import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const CHICKEN = "usda-171477";

async function todayKey(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });
}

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

async function navigateToToday(page: Page) {
  const todayTab = page.getByRole("button", { name: "Today", exact: true });
  if ((await todayTab.count()) > 0 && (await todayTab.first().isVisible())) {
    await todayTab.first().click();
    await settle(page);
    return;
  }
  const closeBtn = page.getByRole("button", { name: "Close" });
  while ((await page.getByTestId("getting-started-checklist").count()) === 0 && (await closeBtn.count()) > 0) {
    await closeBtn.first().click();
    if ((await todayTab.count()) > 0 && (await todayTab.first().isVisible())) {
      await todayTab.first().click();
      break;
    }
  }
  await settle(page);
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

test("checklist -> measuring sheet -> Help anchor + axe 0 violations on all 3 surfaces", async ({ page }) => {
  await seedNewUser(page);

  const checklist = page.getByTestId("getting-started-checklist");
  await expect(checklist).toBeVisible();
  await expect(page.getByTestId("getting-started-progress")).toHaveText("0 / 5");

  const stepIds = ["targets", "first-meal", "weigh-measure", "trends", "ask-mike"] as const;
  for (const id of stepIds) {
    const row = page.getByTestId(`getting-started-step-${id}`);
    await expect(row).toHaveAttribute("data-done", "false");
    await expect(row.locator("button")).toHaveCount(1);
    await expect(page.getByTestId(`getting-started-action-${id}`)).toBeVisible();
  }

  await assertZeroAxeViolations(page, "Today with GettingStartedChecklist");

  // Open MeasureGuideSheet from Step 3
  await page.getByTestId("getting-started-action-weigh-measure").click();
  const sheet = page.getByTestId("measure-guide-sheet");
  await expect(sheet).toBeVisible();

  const foodScaleTab = page.getByTestId("measure-sheet-tab-food-scale");
  await expect(foodScaleTab).toHaveAttribute("aria-selected", "true");
  await expect(sheet.locator(".mike-guide-sheet__step")).toHaveCount(4);

  const sheetVideo = page.getByTestId("measure-sheet-video");
  await expect(sheetVideo).toHaveAttribute("href", /^https:\/\/www\.youtube\.com\/watch\?v=/);

  await assertZeroAxeViolations(page, "MeasureGuideSheet");

  // Switch to Cups & spoons tab
  const toolsTab = page.getByTestId("measure-sheet-tab-measuring-tools");
  await toolsTab.click();
  await expect(toolsTab).toHaveAttribute("aria-selected", "true");
  await expect(sheet.locator("#measure-sheet-panel-measuring-tools")).toBeVisible();
  await expect(sheet.locator(".mike-guide-sheet__step")).toHaveCount(4);
  await expect(sheetVideo).toHaveAttribute("href", /rFQAUwMsnNk/);

  // Navigate to Full guide in Help
  await page.getByTestId("measure-sheet-open-help").click();
  const helpScreen = page.getByTestId("help-faq-screen");
  await expect(helpScreen).toBeVisible();

  const foodScaleSection = page.locator("#help-food-scale");
  const toolsSection = page.locator("#help-measuring-tools");
  await expect(foodScaleSection).toBeVisible();
  await expect(toolsSection).toBeVisible();
  await expect(page.getByTestId("food-scale-guide")).toHaveAttribute("id", "help-food-scale");
  await expect(page.getByTestId("measuring-tools-guide")).toHaveAttribute("id", "help-measuring-tools");

  await expect(page.getByTestId("guide-video-food-scale")).toHaveAttribute(
    "href",
    /^https:\/\/www\.youtube\.com\/watch\?v=/,
  );
  await expect(page.getByTestId("guide-video-measuring-tools")).toHaveAttribute(
    "href",
    /rFQAUwMsnNk/,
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

  // Navigate back to Today
  await page.getByTestId("help-faq-screen").getByRole("button", { name: "Close" }).click();
  await navigateToToday(page);

  await expect(page.getByTestId("getting-started-checklist")).toBeVisible();
  await expect(page.getByTestId("getting-started-step-weigh-measure")).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("getting-started-progress")).toHaveText("1 / 5");

  const stored = await page.evaluate(() => {
    const raw = window.localStorage.getItem("mike:getting-started:v1");
    return raw ? JSON.parse(raw) : null;
  });
  expect(stored?.measuringGuideOpened).toBe(true);
});

test("PortionScreen How to measure this opens unit-aware measuring sheet", async ({ page }) => {
  await seedNewUser(page);

  // Open Add food search from Today
  await page.getByTestId("getting-started-action-first-meal").click();
  const searchInput = page.getByRole("searchbox", { name: "Search foods" });
  await expect(searchInput).toBeVisible();
  await searchInput.fill("Oats");

  const firstResult = page.getByRole("button", { name: /kcal per 100 g/i }).first();
  await expect(firstResult).toBeVisible();
  await firstResult.click();

  await expect(page.getByTestId("portion")).toBeVisible();

  // Default weight unit (g) -> Food scale tab
  await page.getByTestId("portion-how-to-measure").click();
  await expect(page.getByTestId("measure-guide-sheet")).toBeVisible();
  await expect(page.getByTestId("measure-sheet-tab-food-scale")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("measure-sheet-done").click();
  await expect(page.getByTestId("measure-guide-sheet")).toHaveCount(0);

  // Switch Serving Size picker to cup (US cup) -> Cups & spoons tab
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
  await expect(page.getByTestId("measure-sheet-tab-measuring-tools")).toHaveAttribute("aria-selected", "true");
});

test("checklist real step triggers, dismissal, and auto-hide when all 5 done", async ({ page }) => {
  await seedNewUser(page);

  // Step 1 opens nutrition-profile-editor directly
  await page.getByTestId("getting-started-action-targets").click();
  await expect(page.getByTestId("nutrition-profile-editor")).toBeVisible();

  await navigateToToday(page);
  await expect(page.getByTestId("getting-started-checklist")).toBeVisible();

  // Step 4 opens Trends; returning to Today marks Step 4 done
  await page.getByTestId("getting-started-action-trends").click();
  await expect(page.getByRole("heading", { name: "Stats", level: 1 })).toBeVisible();
  await navigateToToday(page);
  await expect(page.getByTestId("getting-started-step-trends")).toHaveAttribute("data-done", "true");

  // Dismiss hides checklist and persists across reload
  await page.getByTestId("getting-started-dismiss").click();
  await expect(page.getByTestId("getting-started-checklist")).toHaveCount(0);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("getting-started-checklist")).toHaveCount(0);

  // Seed all 5 real completion states -> auto-hidden when 5/5 done
  const today = await todayKey(page);
  await page.evaluate(
    ({ today, chicken }) => {
      window.localStorage.setItem(
        "bloom:nutrition-profile:v1",
        JSON.stringify({
          version: 1,
          sex: "male",
          age: 40,
          heightCm: 180,
          weightKg: 80,
          activity: "moderate",
        }),
      );
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary: [
            { id: "seed-1", date: today, foodId: chicken, grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
          ],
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
      window.localStorage.setItem(
        "mike:getting-started:v1",
        JSON.stringify({
          measuringGuideOpened: true,
          trendsOpened: true,
          chatSent: true,
          dismissed: false,
        }),
      );
    },
    { today, chicken: CHICKEN },
  );
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("getting-started-checklist")).toHaveCount(0);
});
