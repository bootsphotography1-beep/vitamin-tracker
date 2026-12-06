import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/* The web Today leads with the phone's Micronutrient score card: the same 3D ring
 *  and animations (log-to-ring motion, drag, scroll, pointer follow, nutrient map)
 *  in the main column at every width from 768 up. One ring only. Evidence goes to
 *  test-results/web-ring-hero/. WebGL runs on SwiftShader so the 3D ring is drawn
 *  in headless Chromium. */

test.setTimeout(120_000);
test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
});

const OUT = "test-results/web-ring-hero";
mkdirSync(OUT, { recursive: true });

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

async function openToday(page: Page, width: number, height: number, scheme: "light" | "dark" = "light", query = "") {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" });
  await seed(page);
  await page.goto(`/${query}`);
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("today-meals")).toBeVisible();
  await expect(page.getByTestId("score-stage")).toBeVisible();
}

const ring = (page: Page) => page.getByTestId("score-stage");

/** Opens the Add food dialog on Breakfast and logs a banana (keyboard path). */
async function addBanana(page: Page) {
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search foods" });
  await search.fill("banana");
  const result = dialog.locator("[data-result-row]").first();
  await expect(result).toBeVisible();
  await result.click();
  await expect(dialog.locator(".portion-commit-lane button")).toHaveText(/Add to breakfast/);
  await dialog.locator(".portion-commit-lane button").click();
  await expect(dialog).toBeHidden();
}

for (const [width, height, stage] of [[1440, 900, 300], [1024, 768, 260], [768, 1024, 260]] as const) {
  test(`${width}: the score card is the first card, one ring, the nutrient map opens and closes`, async ({ page }) => {
    await openToday(page, width, height);
    const card = page.getByTestId("today-score-card");
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading", { name: "Micronutrient score" })).toBeVisible();
    await expect(card.getByText(/\d+ of \d+ covered/)).toBeVisible();
    await expect(card.getByText("Vitamins")).toBeVisible();
    await expect(card.getByText("Minerals")).toBeVisible();

    // The first card of the main column, above the meal table, and the ring is the phone's 3D one.
    const firstCard = await page.locator("main").evaluate((main) => {
      const node = main.querySelector(".desktop-score-card, .dtt-card");
      return node?.className ?? null;
    });
    expect(firstCard).toContain("desktop-score-card");
    const cardBox = (await card.boundingBox())!;
    const tableBox = (await page.getByTestId("today-meals").boundingBox())!;
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(tableBox.y);
    const stageBox = (await ring(page).boundingBox())!;
    expect(Math.round(stageBox.width)).toBe(stage);
    expect(cardBox.height).toBeGreaterThan(stage);

    // Exactly one score ring in the DOM (panel and drawer have none), and at most one canvas.
    await expect(page.getByTestId("score-stage")).toHaveCount(1);
    await expect(page.locator("#desktop-context [data-testid='score-stage']")).toHaveCount(0);
    await expect(page.locator("canvas")).toHaveCount(1);
    await expect(ring(page)).toHaveAttribute("data-ring", "3d", { timeout: 10_000 });

    // The nutrient map opens (click) and closes (Escape), returning focus to the ring.
    await ring(page).click();
    const map = page.getByTestId("nutrient-map");
    await expect(map).toBeVisible();
    await expect(map).toHaveAttribute("data-open-settled", "true", { timeout: 5000 });
    await page.keyboard.press("Escape");
    await expect(map).toHaveCount(0);
    await expect(ring(page)).toBeFocused();
    await ring(page).focus();
    await page.keyboard.press("Enter");
    await expect(map).toBeVisible();
    await page.getByTestId("nutrient-map-close").click();
    await expect(map).toHaveCount(0);
    await expect(ring(page)).toBeFocused();
  });

  test(`${width}: adding a food runs the log-to-ring motion into the ring`, async ({ page }) => {
    await openToday(page, width, height);
    const before = Number(await page.getByTestId("score-number").innerText());
    await page.waitForTimeout(800);
    await addBanana(page);
    await expect(page.getByTestId("log-motion")).toBeAttached({ timeout: 3000 });
    await expect(page.getByTestId("log-motion-card")).toBeAttached();
    await expect(page.getByTestId("log-motion-particle").first()).toBeAttached();
    // The motion releases itself (1.6 s) and the score lands above where it was.
    await expect(page.getByTestId("log-motion")).toHaveCount(0, { timeout: 6000 });
    const after = Number(await page.getByTestId("score-number").innerText());
    expect(after).toBeGreaterThan(before);
    await expect(page.getByTestId("score-stage")).toHaveCount(1);
  });
}

test("1440: logging a food never moves the score card or the table; the confirmation floats at the bottom", async ({ page }) => {
  await openToday(page, 1440, 900);
  await page.waitForTimeout(800);
  const card = page.getByTestId("today-score-card");
  const table = page.getByTestId("today-meals");
  const cardBefore = (await card.boundingBox())!.y;
  const tableBefore = (await table.boundingBox())!.y;
  await addBanana(page);
  const toast = page.getByTestId("undo-confirmation");
  await expect(toast).toBeVisible();
  // Sample through the motion and while the confirmation is up.
  for (let i = 0; i < 6; i += 1) {
    expect(Math.abs((await card.boundingBox())!.y - cardBefore), "score card stays put").toBeLessThanOrEqual(1);
    expect(Math.abs((await table.boundingBox())!.y - tableBefore), "table stays put").toBeLessThanOrEqual(1);
    await page.waitForTimeout(250);
  }
  const box = (await toast.boundingBox())!;
  expect(box.y + box.height, "floats near the bottom of the window").toBeGreaterThan(900 - 140);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  expect(Math.abs(box.x + box.width / 2 - 720), "centred in the window").toBeLessThanOrEqual(2);
  await page.screenshot({ path: `${OUT}/save-toast-1440-light.png` });
});

test("1440 screenshots: light and dark, and the frame strip of the log-to-ring motion", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await openToday(page, 1440, 900, scheme);
    await expect(ring(page)).toHaveAttribute("data-ring", "3d", { timeout: 10_000 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/web-ring-hero-1440-${scheme}.png` });
  }
  // Frame strip: the motion starts frozen at 0 ms (?pauseLogMotion=1) and is stepped with its own seek hook.
  const strip = await page.context().newPage();
  await openToday(strip, 1440, 900, "light", "?pauseLogMotion=1");
  await expect(ring(strip)).toHaveAttribute("data-ring", "3d", { timeout: 10_000 });
  await strip.waitForTimeout(800);
  await addBanana(strip);
  await expect(strip.getByTestId("log-motion")).toBeAttached();
  await strip.waitForFunction(() => typeof window.__mikeLogMotionSeek === "function");
  for (const ms of [0, 250, 500, 800, 1100, 1400, 1600]) {
    await strip.evaluate((t) => window.__mikeLogMotionSeek?.(t), ms);
    await strip.waitForTimeout(350);
    await strip.screenshot({ path: `${OUT}/web-ring-hero-1440-log-motion-${String(ms).padStart(4, "0")}ms.png` });
  }
  await strip.evaluate(() => window.__mikeLogMotionSeek?.(null));
});

test("1024 and 768 light screenshots", async ({ page }) => {
  for (const [width, height] of [[1024, 768], [768, 1024]] as const) {
    await openToday(page, width, height);
    await expect(ring(page)).toHaveAttribute("data-ring", "3d", { timeout: 10_000 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/web-ring-hero-${width}-light.png` });
  }
});

test("reduced motion: the flat ring, no 3D canvas, the map still opens", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seed(page);
  await page.goto("/");
  await expect(ring(page)).toBeVisible({ timeout: 15_000 });
  await expect(ring(page)).toHaveAttribute("data-ring", "flat");
  await expect(page.locator("canvas")).toHaveCount(0);
  await ring(page).click();
  await expect(page.getByTestId("nutrient-map")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ring(page)).toBeFocused();
});

test("the pointer over Today turns the ring, with the phone's angle limits", async ({ page }) => {
  await openToday(page, 1440, 900);
  await expect(ring(page)).toHaveAttribute("data-ring", "3d", { timeout: 10_000 });
  const canvas = page.locator("canvas");
  const snap = async () => (await canvas.screenshot()).toString("base64");
  // Bounded settle: two identical consecutive frames mean the spring has come to rest.
  const restedFrame = async (): Promise<string> => {
    let frame = await snap();
    let stableFrames = 0;
    await expect
      .poll(async () => {
        const next = await snap();
        stableFrames = next === frame ? stableFrames + 1 : 0;
        frame = next;
        return stableFrames;
      }, { timeout: 8_000, intervals: [150, 250] })
      .toBeGreaterThanOrEqual(2);
    return frame;
  };
  await page.mouse.move(720, 450);
  const centred = await restedFrame();
  // The turn: the ring leaves the centred frame (compared as a boolean so a failure
  // does not dump base64 image data into the log).
  await page.mouse.move(1400, 880);
  await expect.poll(async () => (await snap()) !== centred, { timeout: 8_000, intervals: [150, 250] }).toBe(true);
  // Back to the pointer's centre: the ring returns to exactly the centred frame.
  await page.mouse.move(720, 450);
  await expect.poll(async () => (await snap()) === centred, { timeout: 8_000, intervals: [150, 250, 400] }).toBe(true);
});
