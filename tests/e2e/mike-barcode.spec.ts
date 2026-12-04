import { expect, test } from "@playwright/test";

test("a manual barcode match opens portions and the saved food survives reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    });
  });
  await page.goto("/");
  // The first-meal walkthrough is already finished, so the Diary is the start point.
  await page.evaluate(() => {
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      }),
    );
  });
  await page.reload();
  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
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
  const confirmation = page.getByRole("dialog", { name: "Confirm the food" });
  await expect(confirmation.getByText("Signature Farms")).toBeVisible();
  await expect(confirmation.getByText("021130163502")).toBeVisible();
  await confirmation.getByRole("button", { name: "Choose portion" }).click();
  // The barcode scanner dialog (named by its title, "Confirm the food") closes. The phone Add food sheet is
  // itself role="dialog" since R6-MODAL (be0642d), so exactly that one dialog remains.
  await expect(page.getByRole("dialog", { name: "Confirm the food" })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
  await page.getByRole("button", { name: /^Add to breakfast/ }).click();
  // Scoped to the diary row: the log motion card repeats the same name while it plays.
  const diaryRow = page.getByRole("button", { name: /^Ground beef · 96% lean \/ 4% fat,/ });
  await expect(diaryRow).toHaveCount(1);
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
  await page.getByTestId("fm-get-started").click();
  await page.getByTestId("fm-name-skip").click();
  await page.getByTestId("fm-journey-begin").click();
  await page.getByTestId("ns-skip-for-now").click();
  await page.getByTestId("ns-activity-skip").click();
  await page.getByTestId("ns-exclusions-none").click();
  await expect(page.getByRole("heading", { name: /Let’s log your first meal/i })).toBeVisible();
  await page.getByTestId("fm-meal-lunch").click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByTestId("fm-add-another-food").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-camera-started");
  await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-camera-started", "true");
  await page.getByRole("button", { name: "Choose portion", exact: true }).click();
  await page.getByRole("button", { name: /^Add to lunch/ }).click();
  await expect(page.getByTestId("fm-draft-row")).toContainText("Ground beef · 96% lean / 4% fat");
  await expect(page.getByRole("progressbar", { name: "First meal progress" })).toHaveAttribute("aria-valuenow", "2");
});
