import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, reducedMotion: "no-preference" });
test.describe.configure({ timeout: 75_000 });

const root = (page: Page) => page.locator("html");
const settled = (page: Page) => expect(root(page)).not.toHaveAttribute("data-onb-vt");

async function mockWebNotifications(page: Page, decision: NotificationPermission) {
  await page.addInitScript(answer => {
    class BrowserAlert {
      static permission = "default";
      static async requestPermission() {
        sessionStorage.setItem("alerts-asked", String(Number(sessionStorage.getItem("alerts-asked")) + 1));
        return BrowserAlert.permission = answer;
      }
    }
    Object.defineProperty(window, "Notification", { value: BrowserAlert, configurable: true });
  }, decision);
}

const enabled = (page: Page) => page.evaluate(() =>
  JSON.parse(localStorage.getItem("mike:nutrient-nudges:v1") ?? "{}").settings?.enabled);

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
  // Quick Log requires a founder or Pro entitlement, including during setup.
  await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
  await page.addInitScript(() => {
    const user = { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "tester@example.invalid" };
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-test", refreshToken: "local-test", expiresAt: Date.now() + 3600000, user,
    }));
    localStorage.setItem("mike:entitlements:v1", JSON.stringify({
      userId: user.id, fetchedAt: Date.now(),
      rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }],
    }));
  });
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
  await mockWebNotifications(page, "granted");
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
  // Measure transitions after boot. A separate test taps the fast shell.
  await page.locator(".fm-journey[data-screen]").waitFor();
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
  const alerts = page.getByTestId("fm-notifications");
  await expect(alerts).toContainText("toward your targets based on the meals you log");
  await settled(page);
  await alerts.getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("fm-targets-reveal")).toBeVisible();
  await expect(page.getByTestId("fm-targets-building")).toHaveCount(0);
  await settled(page);
  await page.getByTestId("fm-targets-continue").click();
  await page.getByTestId("fm-notifications-skip").click();
  expect(await enabled(page)).toBe(false);
  expect(await page.evaluate(() => sessionStorage.getItem("alerts-asked"))).toBeNull();
  await expect(page.locator(".signin-onboarding [data-chapter='4']")).toBeVisible();
  await settled(page);
  const beforeToday = await ringMoves();
  await page.getByTestId("signin-skip-account").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("score-stage")).toBeVisible();
  await expect.poll(ringMoves).toBeGreaterThan(beforeToday);
  await settled(page);
  await expect(root(page)).not.toHaveAttribute("data-onb-leaving");
});

async function recordArrivals(page: Page) {
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (typeof options === "object" && options?.id?.startsWith("onb-")) {
        sessionStorage.setItem(options.id, JSON.stringify(frames));
      }
      return animate.call(this, frames, options);
    };
  });
  return () => page.evaluate(() => ["avocado", "banana", "egg", "berries-red"].map(name =>
    JSON.parse(sessionStorage.getItem("onb-" + name) ?? "[]")[0]?.transform));
}

test("Next tapped before the app loads still lands all four foods", async ({ page }) => {
  let release!: () => void;
  const loading = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/src/AppBootstrap.tsx*", async route => {
    await loading;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("fm-get-started").click();
  await expect(page.locator(".fm-journey[data-screen]")).toHaveCount(0);
  const flights = await recordArrivals(page);
  release();
  await page.getByTestId("fm-add-food").waitFor();
  await settled(page);
  for (const pose of await flights()) expect(pose).toContain("translate3d(");
  await expect(page.locator(".fm-starters img")).toHaveCount(4);
});

test("the four foods settle, reverse and carry the selected food into its saved row", async ({ page }) => {
  await page.goto("/");
  await page.locator(".fm-journey[data-screen]").waitFor();
  const flights = await recordArrivals(page);
  const go = async () => {
    await page.getByTestId("fm-get-started").click();
    await expect(page.locator(".fm-starters img")).toHaveCount(4);
    await settled(page);
  };
  await go();
  for (const pose of await flights()) expect(pose).toMatch(/translate3d\([^,]+,-[\d.]+px/);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await settled(page);
  for (const pose of await flights()) expect(pose).toMatch(/translate3d\([^,]+,[\d.]+px/);
  await go();
  await page.locator(".fm-starters button").filter({ hasText: "Banana" }).click();
  await expect(page.getByTestId("fm-portion")).toBeVisible();
  await settled(page);
  expect(await page.evaluate(() => sessionStorage.getItem("onb-item"))).toContain("scale(");
  await page.getByTestId("portion-commit-lane").getByRole("button").click();
  await expect(page.getByTestId("fm-draft-row")).toContainText("Banana");
  await settled(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await settled(page);
  expect(await page.evaluate(() => sessionStorage.getItem("onb-ring"))).toContain("scale(0.");
  await expect(page.locator("[data-onb-item]")).toHaveCount(0);
});

for (const mode of ["ios", "granted", "denied", "unsupported"] as const) {
  test(`nutrient alerts after skipping targets — ${mode}`, async ({ page }) => {
    if (mode === "ios") {
      await page.addInitScript(() => {
        Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeNotifications: {
          getNotificationAccessStatus: async () => ({ supported: true, status: "not_determined" }),
          requestNotificationAccess: async () => {
            sessionStorage.setItem("alerts-asked", String(Number(sessionStorage.getItem("alerts-asked")) + 1));
            return { supported: true, status: "authorized" };
          },
          clearNutrientNudges: async () => {},
          syncNutrientNudges: async () => ({ scheduled: 1, skipped: false }),
        } } } });
      });
    } else if (mode === "unsupported") {
      await page.addInitScript(() => Object.defineProperty(window, "Notification", { value: undefined }));
    } else {
      await mockWebNotifications(page, mode);
    }
    await page.goto("/");
    const id = (name: string) => page.getByTestId(name);
    await id("fm-get-started").click();
    await page.locator(".fm-starters button").first().click();
    await id("portion-commit-lane").getByRole("button").click();
    await id("fm-save-meal").click();
    await id("fm-skip-account").click();
    const requests = () => page.evaluate(() => Number(sessionStorage.getItem("alerts-asked")));
    if (mode !== "unsupported") {
      await expect(id("fm-notifications")).toBeVisible();
      expect(await requests()).toBe(0);
      await id("fm-notifications-enable").click();
    }
    await expect(id("signin-skip-account")).toBeVisible();
    expect(await requests()).toBe(mode === "unsupported" ? 0 : 1);
    expect(await enabled(page)).toBe(mode === "ios" || mode === "granted");
  });
}
