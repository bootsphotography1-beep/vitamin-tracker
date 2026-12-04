import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* The micronutrient score ring is the main part of Today on the web: the phone's
 *  score card heads the main column at every width from 768 up (one ring only; the
 *  context panel and the tablet drawer have none), with the phone's nutrient map:
 *  Enter/click opens it, a tile opens that nutrient's detail, Escape closes it and
 *  returns focus to the ring. The motion, size and first-card specs are in
 *  web-ring-hero.spec.ts. */

test.setTimeout(90_000);

async function seed(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1") != null) return;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const entry = (id: string, foodId: string, name: string, grams: number, meal: string, addedAt: number) =>
      ({ id, date: today, foodId, name, grams, meal, addedAt });
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [
        entry("e-oats", "usda-173904", "Rolled oats, dry", 60, "breakfast", 1),
        entry("e-banana", "usda-173944", "Banana", 120, "breakfast", 2),
        entry("e-chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
      ],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
}

async function openToday(page: Page, width: number, scheme: "light" | "dark" = "light", reduced = true) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await seed(page);
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("today-meals")).toBeVisible();
}

async function openTodayAt(page: Page, width: number, height: number, scheme: "light" | "dark" = "light", reduced = true) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await seed(page);
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("today-meals")).toBeVisible();
}

const shot = (name: string) => `test-results/web-m2/review/${name}`;

const mainRing = (page: Page) => page.locator("main").getByTestId("score-stage");

test("the ring heads the main column above the meal table at 1440; Enter opens the map; a tile opens the detail", async ({ page }) => {
  await openToday(page, 1440);
  const ring = mainRing(page);
  await expect(ring).toBeVisible();
  await expect(ring).toHaveAttribute("role", "button");
  await expect(ring).toHaveAccessibleName(/Micronutrient score \d+ of 100, \d+ of \d+ nutrients covered/);
  // One ring only: the context panel keeps Today so far (Eaten/Left, energy, macros, micronutrients).
  await expect(page.getByTestId("score-stage")).toHaveCount(1);
  const panel = page.locator("#desktop-context");
  await expect(panel.getByTestId("score-stage")).toHaveCount(0);
  await expect(panel.getByRole("group", { name: "Energy display" })).toBeVisible();
  const ringBox = (await ring.boundingBox())!;
  const tableBox = (await page.getByTestId("today-meals").boundingBox())!;
  expect(ringBox.y + ringBox.height).toBeLessThanOrEqual(tableBox.y);

  await ring.focus();
  await page.keyboard.press("Enter");
  const map = page.getByTestId("nutrient-map");
  await expect(map).toBeVisible();
  await expect(page.getByTestId("nutrient-map-close")).toBeFocused();
  const tile = page.getByTestId("nutrient-map-tile-vitaminC");
  await expect(tile).toBeVisible();
  await tile.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("desktop-trend-detail")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Vitamin C" })).toBeVisible();
  await expect(map).toHaveCount(0);
});

test("full motion at 1440: the ring unwinds into the map (light and dark shots)", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await openToday(page, 1440, scheme, false);
    const ring = mainRing(page);
    await expect(ring).toBeVisible();
    // The 3D ring (when WebGL is available) fades in once its first frame is drawn.
    await page.waitForTimeout(1500);
    await page.screenshot({ path: shot(`R3-today-ring-1440-${scheme}-after.png`) });
    await ring.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("nutrient-map")).toBeVisible();
    await expect(page.getByTestId("nutrient-map")).toHaveAttribute("data-open-settled", "true", { timeout: 5000 });
    await page.screenshot({ path: shot(`R3-today-ring-map-1440-${scheme}-after.png`) });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("nutrient-map")).toHaveCount(0);
    await expect(ring).toBeFocused();
  }
});

test("a click opens the map and a tile click opens the detail", async ({ page }) => {
  await openToday(page, 1280);
  await mainRing(page).click();
  await expect(page.getByTestId("nutrient-map")).toBeVisible();
  await page.getByTestId("nutrient-map-tile-vitaminD").click();
  await expect(page.getByTestId("desktop-trend-detail")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Vitamin D" })).toBeVisible();
});

test("Escape closes the map and returns focus to the ring (reduced motion and full motion)", async ({ page }) => {
  for (const reduced of [true, false]) {
    await openToday(page, 1280, "light", reduced);
    const ring = mainRing(page);
    await ring.focus();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("nutrient-map")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("nutrient-map")).toHaveCount(0);
    await expect(ring).toBeFocused();
    await expect(ring).toHaveAttribute("tabindex", "0");
    await page.reload();
  }
});

test("1024 and 768: the ring heads the main column and the drawer has none", async ({ page }) => {
  for (const [width, scheme] of [[1024, "light"], [1024, "dark"], [768, "light"], [768, "dark"]] as const) {
    await openToday(page, width, scheme);
    await expect(mainRing(page)).toBeVisible();
    await expect(page.getByTestId("score-stage")).toHaveCount(1);
    await expect(page.locator("#desktop-context").getByTestId("score-stage")).toHaveCount(0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot(`R3-today-ring-${width}-${scheme}-after.png`) });
  }
});

test("768: a tile in the map opens the detail", async ({ page }) => {
  await openToday(page, 768);
  await mainRing(page).click();
  await page.getByTestId("nutrient-map-tile-vitaminC").click();
  await expect(page.getByTestId("desktop-trend-detail")).toBeVisible();
  await expect(page.locator(".desktop-shell")).toHaveAttribute("data-context-open", "false");
});

test("Today's main column has no serious or critical axe violations, light and dark", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await openToday(page, 1440, scheme);
    await expect(mainRing(page)).toBeVisible();
    const results = await new AxeBuilder({ page }).include("main").analyze();
    const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  }
});

for (const [width, height] of [[1032, 1376], [768, 1024], [1024, 768], [1279, 800], [1440, 900]] as const) {
  test(`at ${width}px the score card heads the main column and opens the nutrient map`, async ({ page }) => {
    await openTodayAt(page, width, height);
    const card = page.locator("main").getByTestId("today-score-card");
    await expect(card).toBeVisible();
    const ring = mainRing(page);
    await expect(ring).toHaveAccessibleName(/Micronutrient score \d+ of 100, \d+ of \d+ nutrients covered/);
    const cardBox = (await card.boundingBox())!;
    const tableBox = (await page.getByTestId("today-meals").boundingBox())!;
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(tableBox.y);
    await ring.focus();
    await page.keyboard.press("Enter");
    const map = page.getByTestId("nutrient-map");
    await expect(map).toBeVisible();
    await expect(page.getByTestId("nutrient-map-close")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(map).toHaveCount(0);
    await expect(ring).toBeFocused();
    await ring.click();
    await page.getByTestId("nutrient-map-tile-vitaminC").click();
    await expect(page.getByTestId("desktop-trend-detail")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Vitamin C" })).toBeVisible();
    await expect(map).toHaveCount(0);
  });
}

test("the main-column ring is shown in light, dark and reduced motion", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await openTodayAt(page, 1032, 1376, scheme, true);
    await expect(mainRing(page)).toBeVisible();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: shot(`R5IPAD-ring-main-1032-${scheme}-after.png`) });
  }
});
