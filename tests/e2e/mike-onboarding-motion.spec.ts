import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, reducedMotion: "no-preference" });
test.describe.configure({ timeout: 75_000 });

const root = (page: Page) => page.locator("html");
const intro = (page: Page) => page.locator(".v7-intro");
const next = (page: Page) => intro(page).getByRole("button", { name: "Continue", exact: true });

async function chooseCap(page: Page) {
  // Start with an empty diary and let the hydrated app own the onboarding.
  // The provisional Welcome shown while Vite loads the app is covered by
  // the cold-start suite.
  await page.addInitScript(() => {
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], savedPortions: [],
      preferences: { diet: "none", exclusions: [] },
    }));
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await intro(page).getByRole("radio", { name: /^Cap/ }).click();
  await expect(next(page)).toBeEnabled();
}

test("buddy, Back and Welcome use shared snapshots and one four-part progress bar", async ({ page }) => {
  await chooseCap(page);
  await next(page).click();
  await expect(root(page)).toHaveAttribute("data-onb-move-buddy", "");
  await expect(intro(page).locator("[data-onb-buddy]:visible")).toHaveCSS("view-transition-name", "onb-buddy");
  await expect(intro(page).locator(".onb-fill").first()).toHaveCSS("transition-duration", "0.42s");
  await expect(root(page)).not.toHaveAttribute("data-onb-vt");

  await page.getByTestId("v7-intro-back").click();
  await expect(root(page)).toHaveAttribute("data-onb-dir", "back");
  await expect(root(page)).toHaveAttribute("data-onb-move-buddy", "");
  await expect(intro(page).locator(".onb-fill").first()).toHaveCSS("transition-duration", "0.357s");
  await expect(root(page)).not.toHaveAttribute("data-onb-vt");

  await next(page).click();
  await expect(intro(page)).toHaveAttribute("data-step", "glp1");
  await expect(root(page)).not.toHaveAttribute("data-onb-vt");
  await next(page).click();
  const welcome = page.getByTestId("fm-welcome");
  await expect(welcome.getByRole("progressbar", { name: "Setup progress" })).toHaveAttribute("data-chapter", "1");
  await expect(welcome.getByTestId("fm-get-started")).toHaveText("Get started");
});

for (const fallback of ["Reduce Motion", "no View Transitions API"]) {
  test(`${fallback} uses the short fade across both intro handoffs`, async ({ page }) => {
    if (fallback === "Reduce Motion") await page.emulateMedia({ reducedMotion: "reduce" });
    else await page.addInitScript(() => Object.defineProperty(document, "startViewTransition", { value: undefined }));
    await chooseCap(page);
    await next(page).click();
    const stage = intro(page).locator(".v7-intro-step");
    await expect(stage).toHaveCSS("animation-name", "onb-host-fade");
    await expect(stage).toHaveCSS("animation-duration", "0.14s");
    await expect(root(page)).not.toHaveAttribute("data-onb-vt");
    if (fallback === "Reduce Motion") await expect(intro(page).locator(".onb-fill").first()).toHaveCSS("transition-property", "none");
    await next(page).click();
    await expect(page.locator(".fm-step-host")).toHaveAttribute("data-onb-fade", "");
  });
}

test("a short right drag returns to rest and a long one commits Back", async ({ page }) => {
  await chooseCap(page);
  await next(page).click();
  await expect(intro(page)).toHaveAttribute("data-step", "glp1");
  await expect(root(page)).not.toHaveAttribute("data-onb-vt");
  const stage = intro(page).locator(".v7-intro-step");
  const box = (await stage.boundingBox())!;
  const { x, y } = { x: box.x + 20, y: box.y + 10 };
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 35, y, { steps: 4 });
  await expect(stage).toHaveAttribute("data-swipe", "dragging");
  await expect.poll(() => stage.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(1);
  // Release below the flick threshold, even on a fast host.
  const heldAt = await page.evaluate(() => performance.now());
  await page.waitForFunction((start) => performance.now() - start >= 80, heldAt);
  await page.mouse.up();
  await expect(stage).toHaveCSS("transform", "none");
  await expect(intro(page)).toHaveAttribute("data-step", "glp1");

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 160, y, { steps: 6 });
  await page.mouse.up();
  await expect(intro(page)).toHaveAttribute("data-step", "buddy");
  await expect(root(page)).not.toHaveAttribute("data-onb-vt");
  const sprig = intro(page).getByRole("radio", { name: /^Sprig/ });
  await sprig.click();
  await expect(sprig).toHaveAttribute("aria-checked", "true");
});

test("the first meal and targets reuse the ring and advance through the remaining chapters", async ({ page }) => {
  // The ring hand-off flag lives only for the length of the transition, so a fast machine can finish it before an
  // assertion samples the attribute. Count every time it is set instead.
  await page.addInitScript(() => {
    (window as unknown as { __ringMoves: number }).__ringMoves = 0;
    new MutationObserver(() => {
      if (document.documentElement.hasAttribute("data-onb-move-ring")) (window as unknown as { __ringMoves: number }).__ringMoves += 1;
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-onb-move-ring"] });
  });
  const ringMoves = () => page.evaluate(() => (window as unknown as { __ringMoves: number }).__ringMoves);
  await chooseCap(page);
  await next(page).click();
  await expect(intro(page)).toHaveAttribute("data-step", "glp1");
  await expect(root(page)).not.toHaveAttribute("data-onb-vt");
  await next(page).click();
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("fm-add-food").getByRole("progressbar")).toHaveAttribute("data-chapter", "2");
  await page.getByTestId("fm-add-another-food").click();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("oat");
  await page.locator(".food-row.search-result").first().click();
  await page.getByTestId("portion-commit-lane").getByRole("button").click();
  await expect(page.getByTestId("fm-add-food").locator("[data-onb-ring]")).toBeVisible();
  await page.getByTestId("fm-save-meal").click();
  await expect.poll(ringMoves).toBeGreaterThanOrEqual(1);
  await expect(page.getByTestId("fm-result").getByRole("progressbar")).toHaveAttribute("data-chapter", "2");

  for (const button of ["fm-set-targets", "ns-about-continue", "ns-height-continue", "ns-goal-continue", "ns-activity-continue"]) {
    await expect(root(page)).not.toHaveAttribute("data-onb-vt");
    await page.getByTestId(button).click();
  }
  await expect(page.getByTestId("fm-targets-building")).toBeVisible();
  await expect(page.getByTestId("fm-targets-reveal")).toBeVisible();
  await expect.poll(ringMoves).toBeGreaterThanOrEqual(2);
  await expect(page.locator(".tv3-targets-root [data-chapter='3']")).toBeVisible();
  await page.getByTestId("fm-targets-continue").click();
  await expect(page.locator(".signin-onboarding [data-chapter='4']")).toBeVisible();
  await page.getByTestId("signin-skip-account").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
});
