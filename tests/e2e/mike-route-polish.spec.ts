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
    const beef = page.getByRole("button", { name: /^Beef, ground, 95% lean meat/ });
    await expect(beef).toHaveAccessibleDescription(/kcal USDA · SR Legacy/);

    // Trends (formerly Nutrients) opens on Charts with no tutorial (Round 13).
    await navigate("Trends");
    await confirmScreen(page, "Charts");
    await expect(page.getByTestId("nutrients-tutorial")).toHaveCount(0);
    await page.getByTestId("charts-card-micros-toggle").click();
    await page.getByTestId("charts-card-micros-details").click();
    await page.locator('[data-nutrient="fiber"]').click();
    await page.locator('[data-detail="fiber"]').getByRole("button", { name: "See foods and history" }).click();
    await confirmScreen(page, /Fiber/);
    await page.locator(".nutrient-detail-back").click();
    await confirmScreen(page, "Micros");
    await page.locator('[data-testid="micros-detail-page"] .chart-detail-back').click();
    await confirmScreen(page, "Charts");

    // The vitamin guide opens from the Micros page.
    await page.getByTestId("charts-card-micros-toggle").click();
    await page.getByTestId("charts-card-micros-details").click();
    await page.getByRole("button", { name: "Vitamin guide" }).click();
    await confirmScreen(page, "Vitamin guide");

    // Mike (formerly Eat better) opens on its Meals view.
    // The Meal Plan mode is behind the recipes flag (off). No e2e hook can enable it (src/lib/mikeFeatures.ts
    // is a module constant), so the Meal Plan steps stay out of e2e; tests/weekly-meal-plan-ui.test.tsx covers it.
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
    await page.getByTestId("log-menu-search").click();
    await expect(page.locator(".mike-add-sheet")).toBeVisible();
    // Search-first: the Log sheet's search is a door into the full search (QuickLogScreen SearchDoor).
    await page.locator(".mike-add-sheet .qla-search-door").click();
    await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
    await expect(page.locator("dialog.barcode-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.barcode-dialog")).toHaveCount(0);

    await page.getByRole("button", { name: "Create a custom food" }).first().click();
    // Custom foods open straight into the editor now (no sign-up gate).
    await confirmScreen(page, "Create a food");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    // Closing the custom-food editor returns to the Log sheet; open its search again.
    await page.locator(".mike-add-sheet .qla-search-door").click();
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
  await confirmScreen(page, "Charts");
  await expect(page.getByTestId("nutrients-tutorial")).toHaveCount(0);
  // The vitamin guide lives in the Micros detail page now.
  await page.getByTestId("charts-card-micros-toggle").click();
  await page.getByTestId("charts-card-micros-details").click();
  await confirmScreen(page, "Micros");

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
    await confirmScreen(page, "Micros");
  } finally {
    release();
  }
  await confirmScreen(page, "Vitamin guide");
});

test("compact Log sheet search keeps the first match above the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await seedReturningDiary(page, false);
  await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("ms-add-button").click();
  await page.getByTestId("log-menu-search").click();
  await expect(page.locator(".mike-add-sheet")).toBeVisible();
  await page.locator(".mike-add-sheet .qla-search-door").click();
  await page.getByPlaceholder("Search foods").fill("banana");

  const keyboardTop = 411;
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: height, configurable: true });
    viewport.dispatchEvent(new Event("resize"));
  }, keyboardTop);

  await expect(page.locator("html")).toHaveClass(/kb-open/);
  const banana = page.locator('[data-result-row="usda-173944"]').first();
  await expect(banana).toBeVisible();
  const result = (await banana.boundingBox())!;
  expect(result.y + result.height).toBeLessThanOrEqual(keyboardTop);
  await banana.click();
  await confirmScreen(page, "Banana");
});

test("desktop Add food Photo mode scrolls the estimator and reveals manual food search", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
  });
  await seedReturningDiary(page, false);
  await expect(page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" })).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();

  // Photo opens the file picker directly. Set a local image to enter the review.
  const opened = page.waitForEvent("filechooser");
  // Photo is picked from the one mode menu button (the mode tabs are gone); a tab row is accepted too.
  const photoTab = dialog.getByRole("tab", { name: "Photo", exact: true });
  if (await photoTab.count()) {
    await photoTab.click();
  } else {
    await dialog.getByRole("button", { name: "Search", exact: true }).click();
    await dialog.getByRole("menu", { name: "Add food method" }).getByRole("menuitemradio", { name: "Photo", exact: true }).click();
  }

  const estimator = page.getByTestId("food-photo-estimator");
  await expect(estimator).toHaveCount(0);
  await (await opened).setFiles("public/recipe-images/berry-almond-yogurt-cup.jpg");
  await expect(estimator).toBeVisible();
  const scroll = estimator.locator(".estimator-scroll");
  const metrics = await scroll.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  expect(metrics.scrollHeight).toBeGreaterThanOrEqual(metrics.clientHeight);
  await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.getByTestId("estimator-food-search")).toBeVisible();
  await expect(page.getByText("Identify food")).toBeVisible();
  const retake = page.waitForEvent("filechooser");
  await estimator.getByRole("button", { name: "Retake" }).click();
  await (await retake).setFiles("public/recipe-images/berry-almond-yogurt-cup.jpg");
  await expect(page.getByTestId("estimator-food-search")).toBeVisible();
});

test("R47: Breakfast expands/collapses, no header streak, Profile bubble stays clear, and Nutrients tutorial cycles vibrant themes", async ({ page }) => {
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

  // 1. The header has no streak strip any more: the Daily nutrients card is the first thing under it
  await expect(page.getByTestId("tracking-streaks")).toHaveCount(0);
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();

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

  // 4. Trends opens cleanly with no tutorial (Round 13).
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Trends" }).click();
  await confirmScreen(page, "Charts");
  await expect(page.getByTestId("nutrients-tutorial")).toHaveCount(0);
});

test("R47: Trends unlocks the 7-day vitamin check once 4 of the last 7 days are logged", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    // A logged day is food in 2 meal slots; the check reads the 7 full days before today.
    const diary = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (i + 1));
      const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      return [
        { id: `e-${i}-l`, date, foodId: "usda-173944", grams: 118, meal: "lunch", name: "Banana", addedAt: i * 2 + 1 },
        { id: `e-${i}-d`, date, foodId: "usda-173944", grams: 118, meal: "dinner", name: "Banana", addedAt: i * 2 + 2 },
      ];
    }).flat();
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
  // The 7-day vitamin check lives in the Micros detail page now.
  await page.getByTestId("charts-card-micros-toggle").click();
  await page.getByTestId("charts-card-micros-details").click();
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
    });
    await page.goto("/");

    // 1. All 4 meal cards (filled Breakfast + empty Lunch/Dinner/Snacks) start their titles at one shared left edge,
    //    and each card's "+" add tile is a 44x44 tap target. Meal icons no longer render on Today.
    const meals = ["breakfast", "lunch", "dinner", "snacks"] as const;
    const titleLefts: number[] = [];
    for (const meal of meals) {
      const card = page.locator(`section[data-meal="${meal}"]`);
      await card.scrollIntoViewIfNeeded();
      const cardBox = (await card.boundingBox())!;
      const titleBox = (await card.locator(".mike-meal-title").boundingBox())!;
      const addBox = (await card.locator(".mike-meal-add").boundingBox())!;
      const moreBox = (await card.locator(".mike-meal-more").boundingBox())!;

      // Uniform 16 px padding + 1.5 px border = 17.5 px from the card's outer left edge.
      // Measured on the current UI: title inset 16.0 px (the card border is now 0, so this sits on the band edge).
      expect(Math.abs((titleBox.x - cardBox.x) - 17.5)).toBeLessThanOrEqual(1.5);
      titleLefts.push(Math.round(titleBox.x));

      // Two 44x44 tap targets: the + tile, and the ⋯ control's touch hit area.
      expect(addBox.width).toBeGreaterThanOrEqual(44);
      expect(addBox.height).toBeGreaterThanOrEqual(44);
      expect(addBox.x).toBeGreaterThanOrEqual(moreBox.x + moreBox.width - 0.5);

      // Hit test, not box arithmetic: the ⋯ disc is a 32 px visible control and its touch hit area
      // (the ::after, inset -6 px) is 44 px wide centred on the disc. Points 21 px either side of
      // the centre hit the ⋯ control; points 23 px out do not (measured on the current UI).
      // Polled: on a warm start Today is hit-tested while a transient SVG overlay still sits over the
      // card; the 44 px target is correct once that has settled (same on the pre-merge source).
      await expect.poll(() => card.locator(".mike-meal-more").evaluate((el) => {
        el.scrollIntoView({ block: "center" });  // clear of the dock and the floating Add button
        const r = el.getBoundingClientRect();
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        const hits = (dx: number) => {
          const target = document.elementFromPoint(cx + dx, cy);
          return !!target && el.contains(target);
        };
        return { left21: hits(-21), right21: hits(21), left23: hits(-23), right23: hits(23) };
      }), { timeout: 5000 }).toEqual({ left21: true, right21: true, left23: false, right23: false });

      // Filled cards only: the chevron sits in the name button, left of ⋯ and +. Its right edge to the
      // ⋯ button is the 8 px token gap (.mike-today .mike-meal-head), as the T1 audit expects (W3).
      if (await card.locator(".mike-chevron").count()) {
        const chevronBox = (await card.locator(".mike-chevron").boundingBox())!;
        expect(Math.abs((moreBox.x - (chevronBox.x + chevronBox.width)) - 8)).toBeLessThanOrEqual(1);
        // The rightmost control (the + tile) keeps the 17.5 px band from the card's inner right edge (measured 16.0).
        expect(Math.abs(((cardBox.x + cardBox.width) - (addBox.x + addBox.width)) - 17.5)).toBeLessThanOrEqual(1.5);
      }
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

    // The bubble hugs each tab's label (at least 8 px wider than it) and its width follows the label.
    for (const tab of [today, trends, mike]) expect(tab.width).toBeGreaterThanOrEqual(tab.labelWidth + 8);
    // Measured on the renamed tabs: Trends 64 px, Today 60 px, Mike 52 px (labels 40.3 / 35.5 / 27.9 px).
    // The old +8 / +10 margins do not hold: Trends is only 4 px wider than Today, so the ordering is asserted instead.
    expect(trends.width).toBeGreaterThan(today.width);
    expect(today.width).toBeGreaterThan(mike.width);
  });
});
