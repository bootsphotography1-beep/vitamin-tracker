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
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Add food", exact: true }).click();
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
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Add to breakfast", exact: true }).click();
  await expect(page.getByText("1 food logged")).toBeVisible();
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
  await page.getByTestId("fm-log-a-meal").click();
  await page.getByTestId("fm-meal-lunch").click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByTestId("fm-add-another-food").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-camera-started");
  await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-camera-started", "true");
  await page.getByRole("button", { name: "Choose portion", exact: true }).click();
  await page.getByRole("button", { name: "Add to lunch", exact: true }).click();
  await expect(page.getByTestId("fm-draft-row")).toContainText("Ground beef · 96% lean / 4% fat");
  await expect(page.getByRole("progressbar", { name: "First meal progress" })).toHaveAttribute("aria-valuenow", "2");
});
