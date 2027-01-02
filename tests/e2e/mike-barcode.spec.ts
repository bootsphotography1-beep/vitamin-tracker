import { expect, test, type Page } from "@playwright/test";

async function seedReturningUser(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 10, 24, 12));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }));
  });
}


test("a manual barcode match opens the portion page directly and the saved food survives reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    });
  });
  await seedReturningUser(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
  const scanner = page.getByRole("dialog", { name: "Use the barcode number" });
  await expect(scanner).toBeVisible();
  await scanner.getByRole("button", { name: "Enter barcode manually" }).click();
  const number = page.getByRole("textbox", { name: "Barcode number" });
  await number.fill("01234558");
  await expect(page.getByRole("combobox", { name: "8-digit barcode type" })).toBeVisible();
  await number.fill("021130163501");
  await page.getByRole("button", { name: "Find food" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await number.fill("021130163502");
  await page.getByRole("button", { name: "Find food" }).click();
  // A found food goes straight to its portion page: no "Confirm the food" / "Choose portion" step.
  await expect(page.getByRole("button", { name: /^Add to breakfast/ })).toBeVisible();
  // No scanner or "Confirm the food" dialog is left: the phone Add food sheet is the one dialog (it is role="dialog").
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose portion" })).toHaveCount(0);
  await page.getByRole("button", { name: /^Add to breakfast/ }).click();
  await expect(page.getByRole("button", { name: "Tuesday, November 24, 2026, food logged" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Ground beef · 96% lean / 4% fat", { exact: true })).toBeVisible();
});

test("onboarding can take a confirmed code from the native bridge", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    Object.assign(window, {
      Capacitor: {
        getPlatform: () => "ios",
        Plugins: {
          MikeBarcode: {
            startScan: async () => {
              document.documentElement.dataset.cameraStarted = "true";
              return { status: "matched", digits: "021130163502", format: "upc12" };
            },
            cancelScan: async () => undefined,
          },
        },
      },
    });
  });
  await page.goto("/");
  // The current first-run route: Welcome, Get started, name (skipped), the journey
  // moment, the personalisation steps (each skipped), then the first meal.
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await page.getByTestId("fm-get-started").click();
  await page.getByTestId("fm-name-skip").click();
  await page.getByTestId("fm-journey-begin").click();
  await page.getByTestId("ns-skip-for-now").click();
  await page.getByTestId("ns-activity-skip").click();
  await page.getByTestId("ns-exclusions-none").click();
  await page.getByTestId("fm-meal-lunch").click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByTestId("fm-add-another-food").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-camera-started");
  await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-camera-started", "true");
  await expect(page.getByRole("button", { name: "Choose portion", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Add to lunch/ }).click();
  await expect(page.getByTestId("fm-draft-row")).toContainText("Ground beef · 96% lean / 4% fat");
  await expect(page.getByRole("progressbar", { name: "First meal progress" })).toHaveAttribute("aria-valuenow", "2");
});
