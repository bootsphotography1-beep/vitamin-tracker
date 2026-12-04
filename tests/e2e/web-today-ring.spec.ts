import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* M2-R3 · the micronutrient score ring is back at the top of Today's context
 *  panel (1024+) and of the tablet drawer (768–1023), with the phone's nutrient
 *  map: Enter/click opens it, a tile opens that nutrient's detail, Escape
 *  closes it and returns focus to the ring. */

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

const shot = (name: string) => `test-results/web-m2/review/${name}`;

test("ring sits at the top of the panel above Eaten/Left at 1440; Enter opens the map; a tile opens the detail", async ({ page }) => {
  await openToday(page, 1440);
  const panel = page.locator("#desktop-context");
  const ring = panel.getByTestId("score-stage");
  await expect(ring).toBeVisible();
  await expect(ring).toHaveAttribute("role", "button");
  await expect(ring).toHaveAccessibleName(/Micronutrient score \d+ of 100, \d+ of \d+ nutrients covered/);
  const ringBox = (await ring.boundingBox())!;
  const toggleBox = (await panel.getByRole("group", { name: "Energy display" }).boundingBox())!;
  const panelBox = (await panel.boundingBox())!;
  expect(ringBox.y + ringBox.height).toBeLessThanOrEqual(toggleBox.y);
  expect(ringBox.y - panelBox.y).toBeLessThan(140);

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
    const ring = page.locator("#desktop-context").getByTestId("score-stage");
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
  await page.locator("#desktop-context").getByTestId("score-stage").click();
  await expect(page.getByTestId("nutrient-map")).toBeVisible();
  await page.getByTestId("nutrient-map-tile-vitaminD").click();
  await expect(page.getByTestId("desktop-trend-detail")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Vitamin D" })).toBeVisible();
});

test("Escape closes the map and returns focus to the ring (reduced motion and full motion)", async ({ page }) => {
  for (const reduced of [true, false]) {
    await openToday(page, 1280, "light", reduced);
    const ring = page.locator("#desktop-context").getByTestId("score-stage");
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

test("1024 drawer shows the ring at the top (L1: the panel is a drawer below 1280)", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await openToday(page, 1024, scheme);
    await page.locator(".tablet-context-toggle").click();
    await expect(page.locator("#desktop-context").getByTestId("score-stage")).toBeVisible();
    await page.screenshot({ path: shot(`R3-today-ring-1024-${scheme}-after.png`) });
  }
});

test("768 drawer shows the ring at the top; a tile closes the drawer onto the detail", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await openToday(page, 768, scheme);
    await page.getByRole("button", { name: "Today so far" }).click();
    const drawer = page.locator("#desktop-context");
    const ring = drawer.getByTestId("score-stage");
    await expect(ring).toBeVisible();
    const ringBox = (await ring.boundingBox())!;
    const toggleBox = (await drawer.getByRole("group", { name: "Energy display" }).boundingBox())!;
    expect(ringBox.y + ringBox.height).toBeLessThanOrEqual(toggleBox.y);
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot(`R3-today-ring-768-${scheme}-after.png`) });
  }
  await page.locator("#desktop-context").getByTestId("score-stage").click();
  await page.getByTestId("nutrient-map-tile-vitaminC").click();
  await expect(page.getByTestId("desktop-trend-detail")).toBeVisible();
  await expect(page.locator(".desktop-shell")).toHaveAttribute("data-context-open", "false");
});

test("the panel has no serious or critical axe violations, light and dark", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await openToday(page, 1440, scheme);
    await expect(page.locator("#desktop-context").getByTestId("score-stage")).toBeVisible();
    const results = await new AxeBuilder({ page }).include("#desktop-context").analyze();
    const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  }
});
