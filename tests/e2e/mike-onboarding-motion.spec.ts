import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, reducedMotion: "no-preference" });
test.describe.configure({ timeout: 75_000 });

const root = (page: Page) => page.locator("html");
for (const link of [true, false]) {
  test(`Apple Health after measurements — ${link ? "link skips activity" : "Not now asks immediately"}`, async ({ page }) => {
    await page.setViewportSize(link ? { width: 430, height: 932 } : { width: 320, height: 568 });
    await page.goto("/");
    const id = (name: string) => page.getByTestId(name);
    await id("fm-get-started").click();
    await page.locator(".fm-starters button").filter({ hasText: "Banana" }).click();
    await id("portion-commit-lane").getByRole("button").click();
    await id("fm-save-meal").click();
    await expect(id("fm-result")).toBeVisible();
    await page.evaluate(() => {
      Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeHealth: {
        availability: async () => ({ available: true }),
        requestAccess: async () => { sessionStorage.setItem("health-requests", String(Number(sessionStorage.getItem("health-requests")) + 1)); },
        workoutSummary: async () => ({
          status: "ready", days: 14, workoutCount: 8, totalMinutes: 320, workoutsPerWeek: 4,
          avgDailyActiveKcal: 400, lastWorkoutIso: null,
        }),
      } } } });
    });
    const requests = () => page.evaluate(() => Number(sessionStorage.getItem("health-requests")));
    const progress = id("ns-progress");
    await id("fm-set-targets").click();
    await expect(progress).toHaveAttribute("aria-valuetext", "1 of 5");
    await id("ns-about-continue").click();
    await expect(progress).toHaveAttribute("aria-valuetext", "2 of 5");
    await expect(page.locator("[data-onb-header] .v7-buddy-chip")).toHaveCount(0);
    expect((await progress.boundingBox())!.width).toBeGreaterThan(page.viewportSize()!.width * .6);
    await expect(progress.locator(".onb-seg").first()).toHaveCSS("height", "7px");
    await id("ns-height-continue").click();
    await expect(progress).toHaveAttribute("aria-valuetext", "3 of 5");
    await expect(id("apple-health-not-now")).toBeInViewport({ ratio: 1 });
    expect(await requests()).toBe(0);
    await id(link ? "apple-health-connect" : "apple-health-not-now").click();
    if (link) {
      await expect(page.locator(".tv3-health-source")).toContainText("Moderately active");
      await expect(id("ns-activity-slider")).toHaveCount(0);
    } else {
      await expect(progress).toHaveAttribute("aria-valuetext", "4 of 5");
      await id("ns-activity-option-light").click();
      await id("ns-activity-continue").click();
    }
    await expect(progress).toHaveAttribute("aria-valuetext", link ? "4 of 4" : "5 of 5");
    if (link) {
      const cards = id("ns-goal-cards");
      const line = cards.locator(".tv3-goal-trend path").first();
      const sample = () => line.evaluate(el => (el as SVGPathElement).getPointAtLength(0).y);
      await expect(cards.locator("animate")).toHaveCount(7);
      const start = await sample();
      await expect.poll(async () => Math.abs((await sample()) - start)).toBeGreaterThan(.4);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(cards.locator("animate")).toHaveCount(0);
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    await id("ns-goal-continue").click();
    await expect(id("fm-targets-kcal")).toBeVisible();
    expect(await requests()).toBe(link ? 1 : 0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:nutrition-profile:v1") ?? "{}"));
    expect(saved.activitySource).toBe(link ? "sync" : "manual");
  });
}

test("the welcome opens the meal step and Back preserves a draft", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome to Mike" })).toBeVisible();
  await expect(page.locator(".v7-intro")).toHaveCount(0);
  await page.getByTestId("fm-get-started").click();
  await page.getByTestId("fm-quick-log").click();
  await page.getByLabel("What you ate").fill("2 eggs and a banana");
  await page.getByRole("button", { name: "Review foods" }).click();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(2);
  await page.getByTestId("fm-add-food").getByRole("button", { name: "Back", exact: true }).click();
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(2);
  await page.getByTestId("fm-save-meal").click();
  const selenium = page.locator(".fm-result-chips li").filter({ hasText: "Selenium" });
  await expect(selenium).toContainText("58%");
  await expect(selenium.locator("strong")).toContainText("mcg");
  await expect(page.locator(".fm-sprig-celebration")).toHaveCSS("animation-name", "sprig-celebrate");
});

test("Reduce Motion keeps the welcome still and sign-in reachable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator(".ob-insp-sprig")).toHaveCSS("animation-name", "none");
  await page.getByTestId("fm-welcome-signin").click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByTestId("signin-use-email").click();
  await expect(page.getByLabel("Email address")).toBeVisible();
  expect(await page.getByTestId("signin-account-card").evaluate(el => el.getAnimations().length)).toBe(0);
});

test("the Welcome sign-in shortcut centers the choices and keeps setup progress out of both tabs", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("fm-welcome-signin").click();
  const screen = page.locator(".signin-onboarding");
  const setupHeader = screen.locator(".onb-identity, [role=progressbar]");
  const toggle = page.getByTestId("signin-use-email");
  const email = page.getByTestId("signin-account-card");
  await expect(toggle).toBeVisible();
  await expect(root(page)).not.toHaveAttribute("data-onb-vt");
  await expect(setupHeader).toHaveCount(0);
  await expect(email).toBeHidden();
  const apple = await screen.getByRole("button", { name: "Continue with Apple" }).boundingBox();
  expect(apple!.y).toBeGreaterThan(page.viewportSize()!.height / 3);
  await expect(page.getByTestId("signin-skip-account")).toBeInViewport();

  await toggle.click();
  await expect(email).toBeVisible();
  const tabs = screen.getByRole("tablist");
  await screen.getByRole("tab", { name: "Sign up" }).click();
  await expect(setupHeader).toHaveCount(0);
  const signupY = (await tabs.boundingBox())!.y;
  await screen.getByRole("tab", { name: "Sign in" }).click();
  expect((await tabs.boundingBox())!.y).toBeCloseTo(signupY, 0);
  await toggle.click();
  await expect(email).toBeHidden();
  await screen.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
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
  await page.goto("/");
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

  for (const button of ["fm-set-targets", "ns-about-continue", "ns-height-continue", "ns-activity-continue", "ns-goal-continue"]) {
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
