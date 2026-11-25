import { expect, test, type Page } from "@playwright/test";

async function seedReturningDiary(page: Page, largeText: boolean) {
  await page.clock.setFixedTime(new Date(2026, 10, 24, 12));
  await page.addInitScript((large) => {
    if (large) {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.setAttribute("data-mike-large-text", "");
        document.documentElement.style.setProperty("--mike-text-adjust", "180%");
      }, { once: true });
    }
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "routes-dinner", date: "2026-11-24", meal: "dinner", foodId: "usda-171790",
        name: "Beef, ground, 95% lean meat / 5% fat, raw", grams: 100, addedAt: 1,
      }],
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }));
  }, largeText);
  await page.goto("/");
}

async function confirmScreen(page: Page, heading: string | RegExp) {
  await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
  const overflow = await page.locator(".scroll-viewport").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow, String(heading)).toBeLessThanOrEqual(1);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`returning routes retain usable surfaces in ${colorScheme}`, async ({ page }) => {
    const large = colorScheme === "dark";
    await page.setViewportSize(large ? { width: 320, height: 568 } : { width: 402, height: 874 });
    await page.emulateMedia({ colorScheme, reducedMotion: large ? "reduce" : "no-preference" });
    await seedReturningDiary(page, large);
    const dock = page.getByRole("navigation", { name: "Main" });
    const navigate = (name: string) => dock.getByRole("button", { name, exact: true }).click();

    await confirmScreen(page, "Diary");
    const beef = page.getByRole("button", { name: /Beef, ground, 95% lean meat/ });
    await expect(beef).toHaveAccessibleDescription(/kcal USDA · SR Legacy/);

    await navigate("Nutrients");
    const tutorial = page.getByTestId("nutrients-tutorial");
    await expect(tutorial).toBeVisible();
    await tutorial.getByRole("button", { name: "Skip", exact: true }).click();
    await confirmScreen(page, "Daily nutrients");
    await page.locator('[data-nutrient="fiber"]').click();
    await confirmScreen(page, /Fiber/);
    await page.getByRole("button", { name: "‹ Daily nutrients" }).click();
    await confirmScreen(page, "Daily nutrients");

    await navigate("Eat better");
    await confirmScreen(page, "A little more balance");
    await page.getByRole("button", { name: "Vitamin guide" }).click();
    await confirmScreen(page, "Vitamin guide");
    await navigate("Eat better");
    await page.getByRole("button", { name: /See today's plan/ }).click();
    await confirmScreen(page, "Your day, gently planned");
    await page.getByRole("button", { name: "Food and supplement timing" }).click();
    await confirmScreen(page, "Food, supplements & rest");

    await navigate("You");
    await confirmScreen(page, "You");
    await page.getByTestId("open-reference-settings").click();
    await confirmScreen(page, "Nutrient references");
    await page.getByTestId("reference-settings").getByRole("button", { name: "Back", exact: true }).first().click();
    await page.getByRole("button", { name: "Set your rhythm" }).click();
    await confirmScreen(page, "Your meal rhythm");
    await page.getByRole("button", { name: "Meal reminders", exact: true }).click();
    await confirmScreen(page, "Meal reminders");

    await navigate("You");
    await page.getByRole("button", { name: "Open account" }).click();
    await confirmScreen(page, "Account & sync");
    await page.getByRole("button", { name: "Sign up / Sign in" }).click();
    await confirmScreen(page, "Sign up");
    await expect(page.getByLabel("Email address")).toBeVisible();

    await navigate("Diary");
    await page.getByTestId("quick-log-open").click();
    await confirmScreen(page, "Quick log");
    await navigate("Add food");
    await confirmScreen(page, "Add food");
    await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
    await expect(page.locator("dialog.barcode-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.barcode-dialog")).toHaveCount(0);

    await page.getByTestId("search-photo-estimate").click();
    const estimator = page.getByTestId("food-photo-estimator");
    await expect(estimator).toBeVisible();
    await estimator.getByRole("button", { name: "Close", exact: true }).click();
    await expect(estimator).toHaveCount(0);

    await page.getByRole("button", { name: "Create a custom food" }).click();
    await confirmScreen(page, "Sign up to create custom foods");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await navigate("Add food");
    await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
    await page.getByText("Banana", { exact: true }).first().click();
    await confirmScreen(page, "Banana");
    await expect(page.getByTestId("phone-route-footer").getByRole("button", { name: /^Add to/ })).toBeVisible();
  });
}

test("a slow secondary route keeps the previous page visible until the new screen is ready", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await seedReturningDiary(page, false);
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Eat better" }).click();
  await confirmScreen(page, "A little more balance");

  let release: () => void = () => {};
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const chunk = /\/src\/components\/EducationScreen\.tsx(?:\?|$)/;
  await page.route(chunk, async (route) => {
    await blocked;
    await route.continue();
  });

  try {
    await Promise.all([
      page.waitForRequest(chunk),
      page.getByRole("button", { name: "Vitamin guide" }).click(),
    ]);
    await confirmScreen(page, "A little more balance");
  } finally {
    release();
  }
  await confirmScreen(page, "Vitamin guide");
});

test("compact Cal AI manual search keeps the first match above the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await seedReturningDiary(page, false);
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Add food" }).click();
  await page.getByTestId("search-photo-estimate").click();
  await page.getByTestId("estimator-manual-toggle").click();
  await page.getByTestId("estimator-food-search").fill("banana");

  const keyboardTop = 411;
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: height, configurable: true });
    viewport.dispatchEvent(new Event("resize"));
  }, keyboardTop);

  await expect(page.locator("html")).toHaveClass(/kb-open/);
  const banana = page.getByTestId("estimator-result-usda-173944");
  await expect(banana).toBeVisible();
  const result = (await banana.boundingBox())!;
  expect(result.y + result.height).toBeLessThanOrEqual(keyboardTop);
  await banana.click();
  await expect(page.getByTestId("estimator-summary")).toBeVisible();
});

test("AXL dark FoodPhotoEstimator scrolls and reveals manual food search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "true");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Add food", exact: true }).click();
  await page.getByTestId("search-photo-estimate").click();
  const estimator = page.getByTestId("food-photo-estimator");
  await expect(estimator).toBeVisible();
  const scroll = estimator.locator(".estimator-scroll");
  const metrics = await scroll.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  expect(metrics.scrollHeight).toBeGreaterThanOrEqual(metrics.clientHeight);
  const manual = estimator.getByTestId("estimator-manual-toggle");
  await expect(manual).toBeVisible();
  await manual.click();
  await expect(page.getByTestId("estimator-food-search")).toBeVisible();
  await expect(page.getByText("Identify food")).toBeVisible();
});
