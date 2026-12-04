import { expect, test, type Locator, type Page } from "@playwright/test";

// R5-WEB-TEST (independent verification of 760bdcf): Escape timing over the Add food mode menu.
// R6-WEB (R5WT-1) fixed: Escape over a pending or open Barcode scanner returns the method to Search; the test is a plain test.

const NESTED = ".barcode-dialog[open], [data-testid=food-photo-estimator][open]";

async function prepareDesktop(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1") != null) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/");
}

async function openAddFood(page: Page): Promise<Locator> {
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function pickMode(dialog: Locator, trigger: Locator, mode: string) {
  await trigger.click();
  await dialog.getByRole("menu", { name: "Add food method" }).getByRole("menuitemradio", { name: mode, exact: true }).click();
  await expect(trigger).toHaveText(mode);
}

test("control: Escape with no nested modal still closes Add food", async ({ page }) => {
  await prepareDesktop(page);
  const dialog = await openAddFood(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Escape pressed right after choosing Barcode: Add food stays open and focus stays in a dialog", async ({ page }) => {
  test.setTimeout(180_000);
  for (let i = 0; i < 10; i++) {
    await prepareDesktop(page);
    const dialog = await openAddFood(page);
    await pickMode(dialog, dialog.getByTestId("desktop-add-mode-trigger"), "Barcode");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(2500);
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("dialog[open]")))).toBe(true);
  }
});

test("R5WT-1: Escape pressed right after choosing Barcode leaves a consistent state (scanner open, or mode back to the previous method)", async ({ page }) => {
  test.setTimeout(300_000);
  for (let i = 0; i < 15; i++) {
    await prepareDesktop(page);
    const dialog = await openAddFood(page);
    const trigger = dialog.getByTestId("desktop-add-mode-trigger");
    await pickMode(dialog, trigger, "Barcode");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(2500);
    // Consistent state: the scanner is open, or the mode no longer claims Barcode.
    const scannerOpen = (await page.locator(NESTED).count()) === 1;
    const modeIsBarcode = (await trigger.textContent())?.trim() === "Barcode";
    expect(scannerOpen || !modeIsBarcode, `run ${i + 1}: mode=Barcode, scanner not open`).toBe(true);
  }
});
