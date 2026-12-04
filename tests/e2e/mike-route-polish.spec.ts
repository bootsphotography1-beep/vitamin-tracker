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
  // Every scroll viewport on screen (a sheet can add its own) must not scroll sideways, once the
  // route slide has settled. Viewports parked off-screen by a route slide are skipped.
  await expect.poll(() => page.locator(".scroll-viewport").evaluateAll((els) => els
    .filter((el) => { const r = el.getBoundingClientRect(); return r.right > 0 && r.left < window.innerWidth; })
    .reduce((worst, el) => Math.max(worst, el.scrollWidth - el.clientWidth), 0)), { message: String(heading) }).toBeLessThanOrEqual(1);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`returning routes retain usable surfaces in ${colorScheme}`, async ({ page }) => {
    const large = colorScheme === "dark";
    await page.setViewportSize(large ? { width: 320, height: 568 } : { width: 402, height: 874 });
    await page.emulateMedia({ colorScheme, reducedMotion: large ? "reduce" : "no-preference" });
    await seedReturningDiary(page, large);
    const dock = page.getByRole("navigation", { name: "Main" });
    const navigate = (name: string) => dock.getByRole("button", { name, exact: true }).click();

    // Today is the first tab; its sr-only heading is "Today". The cold-start intro runs ~6 s
    // without reduced motion, so wait for it to clear before the first check.
    await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await confirmScreen(page, "Today");
    const beef = page.getByRole("button", { name: /Beef, ground, 95% lean meat/ });
    await expect(beef).toHaveAccessibleDescription(/kcal USDA · SR Legacy/);

    // Trends (formerly Nutrients) opens on Stats, behind the adaptive guide.
    await navigate("Trends");
    const tutorial = page.getByTestId("nutrients-tutorial");
    await expect(tutorial).toBeVisible();
    await tutorial.getByRole("button", { name: "Skip", exact: true }).click();
    await confirmScreen(page, "Stats");
    await page.getByTestId("stats-tab-vitamins").click();
    await page.locator('[data-nutrient="fiber"]').click();
    await confirmScreen(page, /Fiber/);
    await page.locator(".nutrient-detail-back").click();
    await confirmScreen(page, "Stats");

    // The vitamin guide opens from the Trends summary.
    await page.getByRole("button", { name: "Vitamin guide" }).click();
    await confirmScreen(page, "Vitamin guide");

    // Mike (formerly Eat better) opens on its Meals view.
    // The Meal Plan mode is behind the recipes flag (off), so Meals opens on Ask Mike only.
    await navigate("Mike");
    await confirmScreen(page, "Meals");

    // "You" is reached from the avatar in the Today header, and opens the More page.
    await navigate("Today");
    await page.getByTestId("header-profile-avatar").click();
    await confirmScreen(page, "More");
    await page.getByTestId("open-reference-settings").click();
    await confirmScreen(page, "Nutrient references");
    await page.getByTestId("reference-settings").getByRole("button", { name: "Back", exact: true }).first().click();

    await page.getByRole("button", { name: "Open account", exact: false }).click();
    await confirmScreen(page, "Account & sync");
    await page.getByRole("button", { name: "Sign up / Sign in" }).click();
    await confirmScreen(page, "Create your account");
    await expect(page.getByLabel("Email address")).toBeVisible();

    await navigate("Today");
    await page.getByTestId("ms-add-button").click();
    await expect(page.locator(".mike-add-sheet")).toBeVisible();
    await page.locator(".mike-add-sheet .ql-log-field").click();
    await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
    await expect(page.locator("dialog.barcode-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.barcode-dialog")).toHaveCount(0);

    await page.getByRole("button", { name: "Create a custom food" }).first().click();
    // Custom foods open straight into the editor now (no sign-up gate).
    await confirmScreen(page, "Create a food");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    // Closing the custom-food editor returns to the Log sheet; open its search again.
    await page.locator(".mike-add-sheet .ql-log-field").click();
    await page.getByPlaceholder("Search foods").fill("banana");
    await page.getByText("Banana", { exact: true }).first().click();
    await confirmScreen(page, "Banana");
    await expect(page.getByRole("button", { name: /^Add to breakfast/ })).toBeVisible();
  });
}

test("a slow secondary route keeps the previous page visible until the new screen is ready", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await seedReturningDiary(page, false);
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Trends" }).click();
  const tutorial = page.getByTestId("nutrients-tutorial");
  await expect(tutorial).toBeVisible();
  await tutorial.getByRole("button", { name: "Skip", exact: true }).click();
  await confirmScreen(page, "Stats");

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
    await confirmScreen(page, "Stats");
  } finally {
    release();
  }
  await confirmScreen(page, "Vitamin guide");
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

  // 1. Streaks sit near the top of Today, above the Micronutrient score card.
  const streaksBox = (await page.getByTestId("tracking-streaks").boundingBox())!;
  const scoreBox = (await page.getByRole("region", { name: "Micronutrient score" }).boundingBox())!;
  expect(streaksBox.y).toBeLessThan(scoreBox.y);

  // 2. Breakfast collapses & expands via both its name/chevron toggle and the meal name.
  //    The toggle is the meal's lead button (aria-expanded); there is no separate "Collapse" label.
  const breakfast = page.locator('section[data-meal="breakfast"]');
  const toggleBtn = breakfast.locator("button.mike-meal-lead");
  const collapseBody = breakfast.locator(".mike-meal-collapse");
  await expect(collapseBody).toHaveAttribute("data-collapsed", "false");
  await expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
  await toggleBtn.click();
  await expect(collapseBody).toHaveAttribute("data-collapsed", "true");
  await expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
  await breakfast.locator(".mike-meal-name").click();
  await expect(collapseBody).toHaveAttribute("data-collapsed", "false");

  // 3. The scrolled header avatar stays comfortably clear of the header bottom line.
  await page.locator(".scroll-viewport").evaluate((el) => { el.scrollTop = 180; el.dispatchEvent(new Event("scroll")); });
  await page.waitForTimeout(80);
  const headerBox = (await page.locator(".ms-header.app-header").boundingBox())!;
  const bubbleBox = (await page.getByTestId("header-profile-avatar").boundingBox())!;
  expect(headerBox.y + headerBox.height - (bubbleBox.y + bubbleBox.height)).toBeGreaterThanOrEqual(5);

  // 4. Adaptive Nutrients tutorial tailors cards from Macro -> Micro familiarity answers.
  //    Choosing an answer saves it and moves on, so "Next" only appears on the basics card.
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Trends" }).click();
  const tutorial = page.getByTestId("nutrients-tutorial");
  await expect(tutorial).toBeVisible();
  await expect(tutorial).toContainText("How familiar are you with macros?");
  await tutorial.getByRole("radio", { name: "Know the basics" }).click();
  await expect(tutorial).toContainText("How Mike tracks macros");
  await tutorial.getByRole("button", { name: "Next" }).click();
  await expect(tutorial).toContainText("How familiar are you with micronutrients?");
  await tutorial.getByRole("radio", { name: "Track them closely" }).click();
  await expect(tutorial).toHaveCount(0);
});

test("R47: Trends shows the 7-day vitamin check progress before Day 7 and unlocks supplement ideas at Day 7", async ({ page }) => {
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
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Trends" }).click();
  const section = page.getByTestId("weekly-supplement-suggestions");
  await expect(section).toBeVisible();
  await expect(section).toContainText("7-day vitamin check");
  await expect(section.locator('[data-testid^="supplement-card-"]').first()).toBeVisible();
});

// 44 px tap targets apply to touch (pointer: coarse) phones only, so this block emulates a touch phone.
test.describe("touch phone", () => {
  test.use({ isMobile: true, hasTouch: true });

  test("R51: Meal cards share uniform 16 px insets; dock bubble expands dynamically per tab around icon+label", async ({ page }) => {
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

    // 1. All 4 meal cards (filled Breakfast + empty Lunch/Dinner/Snacks) start their titles at one shared left edge,
    //    and each card's "+" add tile is a 44x44 tap target. Meal icons no longer render on Today.
    const meals = ["breakfast", "lunch", "dinner", "snacks"] as const;
    const titleLefts: number[] = [];
    for (const meal of meals) {
      const card = page.locator(`section[data-meal="${meal}"]`);
      const cardBox = (await card.boundingBox())!;
      const titleBox = (await card.locator(".mike-meal-title").boundingBox())!;
      const addBox = (await card.locator(".mike-meal-add").boundingBox())!;
      const moreBox = (await card.locator(".mike-meal-more").boundingBox())!;

      // Titles sit inside the card with the same 16 px padding + 1.5 px border on every card.
      const inset = titleBox.x - cardBox.x;
      expect(inset).toBeGreaterThanOrEqual(16);
      expect(inset).toBeLessThanOrEqual(24);
      titleLefts.push(Math.round(titleBox.x));

      // The + tile is a 44x44 tap target on touch. The ⋯ disc is a 32 px visible control whose
      // touch hit area grows 6 px per side (its ::after), so the hit area is 44x44 as well.
      expect(addBox.width).toBeGreaterThanOrEqual(44);
      expect(addBox.height).toBeGreaterThanOrEqual(44);
      expect(moreBox.width + 12).toBeGreaterThanOrEqual(44);
      expect(moreBox.height + 12).toBeGreaterThanOrEqual(44);
      expect(addBox.x).toBeGreaterThanOrEqual(moreBox.x + moreBox.width - 0.5);
    }
    expect(new Set(titleLefts).size).toBe(1);

    // 2. Full-tab dock highlight wraps both icon + label and dynamically expands/contracts per tab.
    //    The dock has three tabs (Today · Trends · Mike); "+ Add food" is a separate floating button.
    const nav = page.getByRole("navigation", { name: "Main" });
    const pill = page.getByTestId("ms-dock-pill");
    const measureTab = async (name: string) => {
      const tabBtn = nav.getByRole("button", { name, exact: true });
      await tabBtn.click();
      // The pill glides to the tab; wait until it has settled around this tab's label.
      await expect.poll(async () => {
        const p = await pill.boundingBox();
        const l = await tabBtn.locator(".nav-label").boundingBox();
        return !!p && !!l && p.x <= l.x && p.x + p.width >= l.x + l.width;
      }).toBe(true);
      const pillBox = (await pill.boundingBox())!;
      const iconBox = (await tabBtn.locator(".nav-icon").boundingBox())!;
      const labelBox = (await tabBtn.locator(".nav-label").boundingBox())!;
      // Pill encompasses BOTH icon top and label bottom.
      expect(pillBox.y).toBeLessThanOrEqual(iconBox.y);
      expect(pillBox.y + pillBox.height).toBeGreaterThanOrEqual(labelBox.y + labelBox.height);
      expect(pillBox.height).toBeGreaterThanOrEqual(52);
      // Pill encompasses full label horizontally.
      expect(pillBox.x).toBeLessThanOrEqual(labelBox.x - 4);
      expect(pillBox.x + pillBox.width).toBeGreaterThanOrEqual(labelBox.x + labelBox.width + 4);
      return { width: pillBox.width, labelWidth: labelBox.width };
    };

    const today = await measureTab("Today");
    const trends = await measureTab("Trends");
    const mike = await measureTab("Mike");

    // The bubble hugs each tab's label (at least 8 px wider than it) and its width changes per tab.
    for (const tab of [today, trends, mike]) expect(tab.width).toBeGreaterThanOrEqual(tab.labelWidth + 8);
    expect(new Set([today.width, trends.width, mike.width].map(Math.round)).size).toBeGreaterThan(1);
  });
});
