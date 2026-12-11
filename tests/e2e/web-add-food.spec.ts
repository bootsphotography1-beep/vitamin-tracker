import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

async function prepareDesktop(page: import("@playwright/test").Page, width = 1280, colorScheme: "light" | "dark" = "light") {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
  await page.addInitScript(() => {
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    if (localStorage.getItem("bloom:v1") != null) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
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
    }));
  });
  await page.goto("/");
}

test("desktop Add food returns keyboard focus after a fresh streak-day log", async ({ page }) => {
  await prepareDesktop(page);
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
  await opener.focus();
  await expect(opener).toBeFocused();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("mike:streak-committed-date:v1"))).toBeNull();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Results" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Recent" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Saved portions" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Mine" })).toBeVisible();
  await expect(dialog.getByRole("complementary", { name: "Portion details" })).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search foods" });
  await expect(search).toBeFocused();
  await search.fill("banana");
  const result = dialog.locator("[data-result-row]").first();
  await expect(result).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(result).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("complementary", { name: "Portion details" }).locator(".desktop-portion")).toBeVisible();
  await expect(dialog.getByRole("complementary", { name: "Portion details" }).getByRole("region", { name: "Daily total with this food" })).toBeVisible();
  await expect(dialog.locator(".portion-commit-lane button")).toHaveText(/Add to breakfast/);
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("streak-commitment-modal")).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page.getByTestId("today-meals").getByText("Banana", { exact: true })).toBeVisible();
});

test("desktop Add food restores a clicked opener or the table when its row disappears", async ({ page }) => {
  await prepareDesktop(page);
  const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("searchbox", { name: "Search foods" })).toBeFocused();
  await opener.evaluate((element) => element.remove());
  await dialog.getByRole("button", { name: "Close Add food" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("today-meals")).toBeFocused();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`tablet Add food scroll regions are keyboard accessible in ${colorScheme} mode`, async ({ page }) => {
    await prepareDesktop(page, 768, colorScheme);
    const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Add food" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Results" })).toBeVisible();
    const dialogBox = await dialog.boundingBox();
    const headingBox = await dialog.getByRole("heading", { name: "Add food" }).boundingBox();
    const modeBox = await dialog.getByTestId("desktop-add-mode-trigger").boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(headingBox).not.toBeNull();
    expect(modeBox).not.toBeNull();
    expect(headingBox!.y).toBeGreaterThanOrEqual(dialogBox!.y);
    expect(headingBox!.y + headingBox!.height).toBeLessThanOrEqual(dialogBox!.y + dialogBox!.height);
    expect(modeBox!.y).toBeGreaterThanOrEqual(dialogBox!.y);
    await expect(dialog.getByRole("tab", { name: "Recent" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))).toEqual([]);
  });
}

const MODES = ["Search", "Barcode", "Photo", "Voice", "Quick log", "Custom"] as const;
const FOOD_PHOTO = "public/recipe-images/berry-almond-yogurt-cup.jpg";

async function activateMode(page: import("@playwright/test").Page, mode: (typeof MODES)[number], activate: () => Promise<void>) {
  const chooser = mode === "Photo" ? page.waitForEvent("filechooser") : undefined;
  await activate();
  if (chooser) {
    const files = await chooser;
    await expect(page.getByTestId("food-photo-estimator")).toHaveCount(0);
    await files.setFiles(FOOD_PHOTO);
  }
}

async function openAddFood(page: import("@playwright/test").Page) {
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Barcode and Photo open their own modal over Add food: focus stays inside it and the menu button is inert until it closes. */
async function settleMode(page: import("@playwright/test").Page, dialog: import("@playwright/test").Locator, trigger: import("@playwright/test").Locator, mode: (typeof MODES)[number]) {
  await expect(trigger).toHaveText(mode);
  await expectModeContent(page, dialog, mode);
  if (mode === "Barcode" || mode === "Photo") {
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("dialog[open]")))).toBe(true);
    if (mode === "Barcode") {
      await page.locator(".barcode-dialog[open]").getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.locator(".barcode-dialog[open]")).toHaveCount(0);
      await expect(trigger).toHaveText(mode);
    } else {
      await page.getByTestId("food-photo-estimator").getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.locator("[data-testid=food-photo-estimator][open]")).toHaveCount(0);
      await expect(trigger).toHaveText("Search");
    }
  }
  // Every method, including Quick log <-> Custom, hands focus back to the mode menu button.
  await expect(trigger).toBeFocused();
}

/** Each method's visible content: the search split view, or the method's own panel. */
async function expectModeContent(page: import("@playwright/test").Page, dialog: import("@playwright/test").Locator, mode: (typeof MODES)[number]) {
  if (mode === "Search" || mode === "Barcode") {
    await expect(dialog.locator(".desktop-add-grid")).toBeVisible();
    return;
  }
  await expect(dialog.locator(".desktop-add-grid")).toBeHidden();
  if (mode === "Photo") await expect(page.getByTestId("food-photo-estimator")).toBeVisible();
  if (mode === "Voice") await expect(dialog.getByRole("heading", { name: "Voice entry" })).toBeVisible();
  if (mode === "Quick log") await expect(dialog.getByRole("heading", { name: /^Log to / })).toBeVisible();
  if (mode === "Custom") await expect(dialog.getByRole("heading", { name: "Create a food" })).toBeVisible();
}

for (const width of [1440, 1024, 768]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`desktop Add food mode menu is visible and opens fully on screen at ${width}px in ${colorScheme} mode`, async ({ page }) => {
      await prepareDesktop(page, width, colorScheme);
      const dialog = await openAddFood(page);
      const trigger = dialog.getByTestId("desktop-add-mode-trigger");
      await expect(trigger).toBeVisible();
      await expect(trigger).toHaveAttribute("aria-haspopup", "menu");
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      const viewport = page.viewportSize()!;
      const triggerBox = await trigger.boundingBox();
      expect(triggerBox).not.toBeNull();
      expect(triggerBox!.height).toBeGreaterThanOrEqual(44);
      expect(triggerBox!.x).toBeGreaterThanOrEqual(0);
      expect(triggerBox!.x + triggerBox!.width).toBeLessThanOrEqual(viewport.width);
      await page.screenshot({ path: `test-results/web-m2/review/R1b-mode-menu-${width}-${colorScheme}-closed.png` });

      await trigger.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      const menu = dialog.getByRole("menu", { name: "Add food method" });
      await expect(menu).toBeVisible();
      const items = menu.getByRole("menuitemradio");
      await expect(items).toHaveCount(6);
      const dialogBox = await dialog.boundingBox();
      const menuBox = await menu.boundingBox();
      expect(dialogBox).not.toBeNull();
      expect(menuBox).not.toBeNull();
      // Fully inside the dialog (not clipped by it) and inside the viewport.
      expect(menuBox!.x).toBeGreaterThanOrEqual(dialogBox!.x);
      expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width);
      expect(menuBox!.y).toBeGreaterThanOrEqual(dialogBox!.y);
      expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(dialogBox!.y + dialogBox!.height);
      expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(viewport.width);
      expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(viewport.height);
      for (let index = 0; index < 6; index += 1) {
        const box = await items.nth(index).boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      await expect(items.nth(0)).toHaveAttribute("aria-checked", "true");
      await page.screenshot({ path: `test-results/web-m2/review/R1b-mode-menu-${width}-${colorScheme}-open.png` });

      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))).toEqual([]);

      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(dialog).toBeVisible();
    });
  }
}

test("each Add food method is selectable with the mouse at 1440px", async ({ page }) => {
  await prepareDesktop(page, 1440, "light");
  const dialog = await openAddFood(page);
  const trigger = dialog.getByTestId("desktop-add-mode-trigger");
  for (const mode of MODES) {
    await trigger.click();
    await activateMode(page, mode, () => dialog.getByRole("menu", { name: "Add food method" }).getByRole("menuitemradio", { name: mode, exact: true }).click());
    await expect(dialog.getByRole("menu", { name: "Add food method" })).toBeHidden();
    await settleMode(page, dialog, trigger, mode);
  }
});

test("each Add food method is selectable with the keyboard at 1440px, and arrows, Home and End move in the menu", async ({ page }) => {
  await prepareDesktop(page, 1440, "light");
  const dialog = await openAddFood(page);
  const trigger = dialog.getByTestId("desktop-add-mode-trigger");
  const menu = dialog.getByRole("menu", { name: "Add food method" });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "Search", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitemradio", { name: "Custom", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "Search", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitemradio", { name: "Custom", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  for (const [index, mode] of MODES.entries()) {
    await trigger.focus();
    await page.keyboard.press(index % 2 === 0 ? "Enter" : "Space");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Home");
    for (let step = 0; step < index; step += 1) await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemradio", { name: mode, exact: true })).toBeFocused();
    await activateMode(page, mode, () => page.keyboard.press("Enter"));
    await expect(menu).toBeHidden();
    await settleMode(page, dialog, trigger, mode);
  }
});

test("Add food mode menu closes on outside click and Tab without closing the dialog", async ({ page }) => {
  await prepareDesktop(page, 1440, "light");
  const dialog = await openAddFood(page);
  const trigger = dialog.getByTestId("desktop-add-mode-trigger");
  const menu = dialog.getByRole("menu", { name: "Add food method" });
  await trigger.click();
  await expect(menu).toBeVisible();
  await dialog.getByRole("heading", { name: "Add food", exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(dialog).toBeVisible();
  await trigger.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  await expect(dialog).toBeVisible();
});

test("Add food mode menu returns focus to the button after Quick log <-> Custom and keeps the dialog open", async ({ page }) => {
  await prepareDesktop(page, 1440, "light");
  const dialog = await openAddFood(page);
  const trigger = dialog.getByTestId("desktop-add-mode-trigger");
  const menu = dialog.getByRole("menu", { name: "Add food method" });
  await page.evaluate(() => {
    const element = document.querySelector<HTMLDialogElement>("dialog.desktop-add-dialog");
    (window as unknown as { __addDialogCloses: number }).__addDialogCloses = 0;
    element?.addEventListener("close", () => { (window as unknown as { __addDialogCloses: number }).__addDialogCloses += 1; });
  });
  for (const [from, to] of [["Search", "Quick log"], ["Quick log", "Custom"], ["Custom", "Quick log"]] as const) {
    await expect(trigger).toHaveText(from);
    await trigger.click();
    await menu.getByRole("menuitemradio", { name: to, exact: true }).click();
    await expect(trigger).toHaveText(to);
    await expect(trigger).toBeFocused();
    await expect(dialog).toBeVisible();
  }
  // The dialog must never close and reopen during a method switch.
  expect(await page.evaluate(() => (window as unknown as { __addDialogCloses: number }).__addDialogCloses)).toBe(0);
});

for (const mode of ["Barcode", "Photo"] as const) {
  test(`closing ${mode} with Escape returns focus to the Add food mode menu button`, async ({ page }) => {
    await prepareDesktop(page, 1440, "light");
    const dialog = await openAddFood(page);
    const trigger = dialog.getByTestId("desktop-add-mode-trigger");
    await trigger.click();
    await activateMode(page, mode, () => dialog.getByRole("menu", { name: "Add food method" }).getByRole("menuitemradio", { name: mode, exact: true }).click());
    await expect(trigger).toHaveText(mode);
    // Wait for the nested modal itself: focus can sit on the mode trigger for a moment before it opens.
    await expect(page.locator(".barcode-dialog[open], [data-testid=food-photo-estimator][open]")).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("dialog[open]")))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".barcode-dialog[open], [data-testid=food-photo-estimator][open]")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(trigger).toBeFocused();
  });
}

test("cancelling the Photo file chooser restores the Search mode and focus without opening a sheet", async ({ page }) => {
  await prepareDesktop(page, 1440, "light");
  const dialog = await openAddFood(page);
  const trigger = dialog.getByTestId("desktop-add-mode-trigger");
  await trigger.click();
  const opened = page.waitForEvent("filechooser");
  await dialog.getByRole("menuitemradio", { name: "Photo", exact: true }).click();
  const chooser = await opened;
  await expect(page.getByTestId("food-photo-estimator")).toHaveCount(0);
  await chooser.element().evaluate((input) => input.dispatchEvent(new Event("cancel", { bubbles: true })));
  await expect(trigger).toHaveText("Search");
  await expect(trigger).toBeFocused();
  await expect(dialog).toBeVisible();
});
