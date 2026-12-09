import { expect, test, type Page } from "@playwright/test";
import { seedFresh } from "./boneMonoSeed";

const shots = "docs/design/round17-bone-mono/onboarding";

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  reducedMotion: "reduce",
});

test.setTimeout(60_000);

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
});

async function capture(page: Page, screen: string, ready: string) {
  await expect(page.getByTestId(ready)).toBeVisible();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${shots}/${screen}.png`, animations: "disabled" });
}

async function openBreakfast(page: Page) {
  await expect(page.getByTestId("fm-overlay")).toHaveAttribute("data-screen", "none", { timeout: 20_000 });
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("fm-add-food")).toBeVisible();
}

/** Onboarding v3: the search pill opens the search view; pick Banana, add it, save. */
async function logBanana(page: Page) {
  await page.getByText(/Search for a food/i).first().click();
  await page.waitForTimeout(600);
  await page.keyboard.type("banana");
  await page.getByText(/^Banana/).first().click();
  await page.getByRole("button", { name: /Add to breakfast/i }).first().click();
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
}

/** Onboarding v3 targets: Make it yours (age + gender), then three Continue steps to the daily target. */
async function reachTargets(page: Page) {
  await page.getByTestId("fm-set-targets").click();
  await page.getByRole("radio", { name: "Male", exact: true }).click();
  for (let i = 0; i < 4; i += 1) {
    await page.getByRole("button", { name: "Continue" }).last().click();
    await page.waitForTimeout(500);
  }
}

for (const colorScheme of ["dark", "light"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test("first run, from welcome through the daily target", async ({ page }) => {
      await seedFresh(page);
      await expect(page.getByTestId("fm-overlay")).toHaveAttribute("data-screen", "none", { timeout: 20_000 });
      await capture(page, `welcome-${colorScheme}`, "fm-welcome");
      await openBreakfast(page);
      await capture(page, `add-food-${colorScheme}`, "fm-add-food");
      await logBanana(page);
      await capture(page, `result-${colorScheme}`, "fm-result");
      await reachTargets(page);
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${shots}/targets-${colorScheme}.png`, animations: "disabled" });
    });
  });
}

test.describe("dark fixtures", () => {
  test.use({ colorScheme: "dark" });

  test("older walkthrough at the meal picker", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("bloom:v1", JSON.stringify({
        version: 1,
        diary: [],
        firstMeal: {
          onboarding: { step: "choose-meal", deferred: false, finished: false, startedAt: Date.now() },
          draft: null,
          receipt: null,
        },
      }));
    });
    await seedFresh(page);
    await capture(page, "meal-picker-dark", "fm-choose-meal");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const lunch = page.getByTestId("fm-meal-lunch");
    await lunch.click({ position: { x: 12, y: 14 } });
    await expect(lunch).toHaveAttribute("aria-checked", "true");
    const selection = await lunch.evaluate((option) => {
      const fill = getComputedStyle(option, "::before");
      return {
        x: parseFloat(fill.getPropertyValue("--bm-tap-x")),
        y: parseFloat(fill.getPropertyValue("--bm-tap-y")),
        property: fill.transitionProperty,
        duration: fill.transitionDuration,
      };
    });
    expect(Math.abs(selection.x - 12)).toBeLessThan(2);
    expect(Math.abs(selection.y - 14)).toBeLessThan(2);
    expect(selection.property).toBe("clip-path");
    expect(selection.duration).toBe("0.24s");
  });

  for (const [screen, component, testId] of [
    ["name", "FirstMealNameStep", "fm-name-step"],
    ["journey", "JourneyStartsMoment", "fm-journey-starts"],
  ] as const) {
    test(`isolated ${screen} view`, async ({ page }) => {
      const dependencies = new Map<string, string>();
      page.on("request", (request) => {
        const url = new URL(request.url());
        const path = url.pathname.split("/").at(-1);
        if (path === "react.js" || path === "react-dom_client.js") dependencies.set(path, url.href);
      });
      await seedFresh(page);
      await expect(page.getByTestId("fm-overlay")).toHaveAttribute("data-screen", "none", { timeout: 20_000 });
      // Use the browser's existing Vite React modules so the fixture and the
      // app share React. The fixture keeps the production step machine intact.
      const reactUrl = dependencies.get("react.js");
      const clientUrl = dependencies.get("react-dom_client.js");
      expect(reactUrl).toBeDefined();
      expect(clientUrl).toBeDefined();
      await page.evaluate(async ({ screen, component, reactUrl, clientUrl }) => {
        const [react, client, views] = await Promise.all([
          import(reactUrl),
          import(clientUrl),
          import(`/src/components/firstmeal/${component}.tsx`),
        ]);
        const fixture = document.createElement("div");
        fixture.className = "fm-overlay fm-journey";
        fixture.dataset.screen = screen;
        fixture.dataset.motion = "still";
        document.getElementById("root")!.replaceWith(fixture);
        const noop = () => {};
        const props = screen === "name"
          ? { onBack: noop, onNext: noop }
          : { firstName: "Sam", highlights: [], onBegin: noop };
        client.default.createRoot(fixture).render(react.default.createElement(
          "div", { className: "fm-journey-viewport" },
          react.default.createElement("div", { className: "fm-step-host" },
            react.default.createElement(views[component], props)),
        ));
      }, { screen, component, reactUrl: reactUrl!, clientUrl: clientUrl! });
      await capture(page, `${screen}-dark`, testId);
    });
  }

  test("founding member paywall", async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 11, 9, 9, 30));
    await page.addInitScript(() => {
      localStorage.setItem("bloom:v1", JSON.stringify({
        version: 1,
        diary: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: Date.now() },
          draft: null,
          receipt: null,
        },
      }));
      localStorage.setItem("mike:auth-session:v1", JSON.stringify({
        accessToken: "local-bone-founding",
        refreshToken: "local-bone-founding-r",
        expiresAt: Date.now() + 86_400_000,
        user: { id: "bone-founding", email: "founding@example.com", firstName: "Sam", paywallVariant: "claim" },
      }));
      localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({
        variant: "claim", firstShownAt: null, dismissedAt: null, claimedAt: null,
      }));
    });
    await page.goto("/?paywall=claim");
    await expect(page.getByRole("dialog", { name: "Free Founding Member Premium" })).toBeVisible();
    await expect(page.locator(".pw-pass")).toBeVisible();
    await expect(page.locator(".cold-start-splash")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${shots}/founding-paywall-dark.png`, animations: "disabled" });
  });
});
