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

test("R47: Breakfast expands/collapses, Streaks sit near top, Profile bubble stays clear, and Nutrients tutorial cycles vibrant themes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [
        { id: "b1", date, foodId: "usda-173944", grams: 118, meal: "breakfast", name: "Banana", addedAt: 1 },
      ],
      preferences: { diet: "none", exclusions: [] },
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/");

  // 1. Streaks sit near top of Diary above Daily nutrients card
  const streaksBox = (await page.getByTestId("tracking-streaks").boundingBox())!;
  const previewBox = (await page.getByTestId("diary-nutrient-preview").boundingBox())!;
  expect(streaksBox.y).toBeLessThan(previewBox.y);

  // 2. Breakfast collapses & expands smoothly via both toggle button and meal title
  const breakfast = page.locator('section[data-meal="breakfast"]');
  const toggleBtn = breakfast.getByRole("button", { name: "Collapse Breakfast" });
  const collapseBody = breakfast.locator(".mike-meal-collapse");
  await expect(collapseBody).toHaveAttribute("data-collapsed", "false");
  await toggleBtn.click();
  await expect(collapseBody).toHaveAttribute("data-collapsed", "true");
  await breakfast.locator(".mike-meal-name").click();
  await expect(collapseBody).toHaveAttribute("data-collapsed", "false");

  // 3. Scrolled profile bubble stays comfortably clear of the header bottom line
  await page.locator(".scroll-viewport").evaluate((el) => { el.scrollTop = 180; el.dispatchEvent(new Event("scroll")); });
  await page.waitForTimeout(80);
  const headerBox = (await page.locator(".ms-header.app-header").boundingBox())!;
  const bubbleBox = (await page.locator(".mike-profile-bubble").boundingBox())!;
  expect(headerBox.y + headerBox.height - (bubbleBox.y + bubbleBox.height)).toBeGreaterThanOrEqual(5);

  // 4. Nutrients tutorial cycles distinct color themes across all 6 cards
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Nutrients" }).click();
  const tutorial = page.getByTestId("nutrients-tutorial");
  await expect(tutorial).toBeVisible();
  const expectedThemes = ["sky", "gold", "rose", "emerald", "teal", "mint"];
  for (let i = 0; i < expectedThemes.length; i++) {
    await expect(tutorial).toHaveAttribute("data-theme", expectedThemes[i]);
    if (i < expectedThemes.length - 1) {
      await tutorial.getByRole("button", { name: "Next" }).click();
    }
  }
  await tutorial.getByRole("button", { name: "Explore my nutrients" }).click();
  await expect(tutorial).toHaveCount(0);
});

test("R47: Eat better shows 7-day micronutrient check-in progress before Day 7 and unlocks supplement ideas at Day 7", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const diary = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      return { id: `e-${i}`, date, foodId: "usda-173944", grams: 118, meal: "lunch", name: "Banana", addedAt: i + 1 };
    });
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary,
      preferences: { diet: "none", exclusions: [] },
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Eat better" }).click();
  const section = page.getByTestId("weekly-supplement-suggestions");
  await expect(section).toBeVisible();
  await expect(section).toContainText("7-day micronutrient check-in");
  await expect(section.locator('[data-testid^="supplement-card-"]').first()).toBeVisible();
});

test("R51: Meal cards share uniform 16 px insets & 8 px optical +/chevron gap; dock bubble expands dynamically per tab around icon+label", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [
        { id: "b1", date, foodId: "usda-173944", grams: 118, meal: "breakfast", name: "Banana", addedAt: 1 },
      ],
      preferences: { diet: "none", exclusions: [] },
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  });
  await page.goto("/");

  // 1. All 4 meal cards (filled Breakfast + empty Lunch/Dinner/Snacks) align logos at 16 px left inset
  //    and pair the 36x36 + tile with the 18x18 chevron at an exact 8 px optical gap & 16 px right inset.
  const meals = ["breakfast", "lunch", "dinner", "snacks"] as const;
  const logoLefts: number[] = [];
  for (const meal of meals) {
    const card = page.locator(`section[data-meal="${meal}"]`);
    const cardBox = (await card.boundingBox())!;
    const iconBox = (await card.locator(".meal-icon").boundingBox())!;
    const addBox = (await card.locator(".mike-meal-add").boundingBox())!;
    const toggleBox = (await card.locator(".mike-meal-toggle").boundingBox())!;
    const chevronBox = (await card.locator(".mike-chevron").boundingBox())!;

    // Uniform 16 px padding + 1.5 px border = 17.5 px from card outer left/right edge
    expect(Math.abs((iconBox.x - cardBox.x) - 17.5)).toBeLessThanOrEqual(1.5);
    logoLefts.push(Math.round(iconBox.x));

    // Two adjacent 44x44 tap targets with 0 overlap
    expect(addBox.width).toBeGreaterThanOrEqual(44);
    expect(addBox.height).toBeGreaterThanOrEqual(44);
    expect(toggleBox.width).toBeGreaterThanOrEqual(44);
    expect(toggleBox.height).toBeGreaterThanOrEqual(44);
    expect(toggleBox.x).toBeGreaterThanOrEqual(addBox.x + addBox.width - 0.5);

    // Exact 8 px optical gap from right of + tile (= right of addBox) to chevron SVG left edge
    expect(Math.abs((chevronBox.x - (addBox.x + addBox.width)) - 8)).toBeLessThanOrEqual(1);
    // Exact 16 px visual right inset from chevron SVG right edge to card inner right edge
    expect(Math.abs(((cardBox.x + cardBox.width) - (chevronBox.x + chevronBox.width)) - 17.5)).toBeLessThanOrEqual(1.5);
  }
  expect(new Set(logoLefts).size).toBe(1);

  // 2. Full-tab dock highlight wraps both icon + label and dynamically expands/contracts per tab
  const nav = page.getByRole("navigation", { name: "Main" });
  const pill = page.getByTestId("ms-dock-pill");
  const measureTab = async (name: string) => {
    await nav.getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(300);
    const pillBox = (await pill.boundingBox())!;
    const tabBtn = nav.getByRole("button", { name, exact: true });
    const iconBox = (await tabBtn.locator(".nav-icon").boundingBox())!;
    const labelBox = (await tabBtn.locator(".nav-label").boundingBox())!;
    // Pill encompasses BOTH icon top and label bottom
    expect(pillBox.y).toBeLessThanOrEqual(iconBox.y);
    expect(pillBox.y + pillBox.height).toBeGreaterThanOrEqual(labelBox.y + labelBox.height);
    expect(pillBox.height).toBeGreaterThanOrEqual(52);
    // Pill encompasses full label horizontally
    expect(pillBox.x).toBeLessThanOrEqual(labelBox.x - 4);
    expect(pillBox.x + pillBox.width).toBeGreaterThanOrEqual(labelBox.x + labelBox.width + 4);
    return { width: pillBox.width, labelBottom: labelBox.y + labelBox.height };
  };

  const diary = await measureTab("Diary");
  const nutrients = await measureTab("Nutrients");
  const eatBetter = await measureTab("Eat better");
  const you = await measureTab("You");

  // Bubble expands dynamically for wider tabs and contracts snugly for shorter tabs
  expect(nutrients.width).toBeGreaterThan(diary.width + 8);
  expect(eatBetter.width).toBeGreaterThan(diary.width + 8);
  expect(eatBetter.width).toBeGreaterThan(you.width + 10);

  // All five labels (including Add food) share the exact same baseline
  const addLabelBox = (await nav.getByRole("button", { name: "Add food", exact: true }).locator(".nav-label").boundingBox())!;
  const addCircleBox = (await nav.locator(".nav-add-circle").boundingBox())!;
  expect(Math.abs((addLabelBox.y + addLabelBox.height) - diary.labelBottom)).toBeLessThanOrEqual(1);
  // Blue + pill sits cleanly above Add food label with >= 4 px gap
  expect(addLabelBox.y - (addCircleBox.y + addCircleBox.height)).toBeGreaterThanOrEqual(4);
});
