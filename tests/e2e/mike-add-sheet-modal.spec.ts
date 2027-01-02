import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

/* R6-MODAL: the phone Add food sheet is a real modal.
 * - role="dialog" + aria-modal="true", named "Add food".
 * - Focus moves into the sheet on open; Tab and Shift+Tab cycle inside it.
 * - While open, the page behind (header, route pane) and the dock are inert.
 * - Closing returns focus to the control that opened the sheet.
 * - Nested dialogs opened from the sheet still take focus and work.
 * - No serious or critical axe violations with the sheet open (402 px, light and dark). */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 402, height: 874 } });

const NOON = new Date(2026, 10, 20, 12);
const BANANA_LUNCH = {
  id: "modal-banana", date: "2026-11-20", meal: "lunch", foodId: "usda-173944", name: "Banana", grams: 118, addedAt: 1,
};

async function openDiary(page: Page) {
  await page.clock.setFixedTime(NOON);
  await page.addInitScript((diary) => {
    if (localStorage.getItem("bloom:v1") == null) {
      localStorage.setItem("bloom:v1", JSON.stringify({
        version: 1,
        diary,
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
      }));
    }
  }, [BANANA_LUNCH]);
  await page.goto("/");
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
}

const addFoodButton = (page: Page) => page.getByRole("button", { name: "Add food to Breakfast", exact: true });
const sheet = (page: Page) => page.locator(".mike-add-sheet");

async function openSheetWithKeyboard(page: Page) {
  const opener = addFoodButton(page);
  await opener.focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("log-menu-search").press("Enter");
  await expect(sheet(page)).toBeVisible();
  // Let the entrance settle and lazy content mount.
  await page.waitForTimeout(700);
}

/** Which region owns focus: sheet, nested dialog inside the sheet, or outside the sheet. */
async function focusRegion(page: Page): Promise<string> {
  return page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === document.body) return "body";
    if (a.closest(".mike-add-sheet")) return "sheet";
    if (a.closest(".bottom-nav")) return "dock";
    return `other:${a.tagName.toLowerCase()}`;
  });
}

async function tabAround(page: Page, presses: number, shift: boolean): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(shift ? "Shift+Tab" : "Tab");
    seen.push(await focusRegion(page));
  }
  return seen;
}

/* ------------------------------------------------------------------ */
/* Dialog semantics                                                   */
/* ------------------------------------------------------------------ */

test("the sheet is a modal dialog named Add food", async ({ page }) => {
  await openDiary(page);
  await addFoodButton(page).tap();
  await page.getByTestId("log-menu-search").tap();
  const dialog = page.getByRole("dialog", { name: "Add food", exact: true });
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(dialog).toHaveAttribute("data-testid", "mike-add-sheet");
});

test("page and dock behind the sheet are inert while it is open, and released when it closes", async ({ page }) => {
  await openDiary(page);
  const surface = page.locator(".mike-refresh-surface");
  const dock = page.locator("footer.phone-bottom");
  await expect(surface).not.toHaveAttribute("inert", /.*/);
  await expect(dock).not.toHaveAttribute("inert", /.*/);

  await addFoodButton(page).tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await expect(surface).toHaveAttribute("inert", "");
  await expect(dock).toHaveAttribute("inert", "");

  await sheet(page).getByRole("button", { name: "Close", exact: true }).first().tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toHaveCount(0);
  await expect(surface).not.toHaveAttribute("inert", /.*/);
  await expect(dock).not.toHaveAttribute("inert", /.*/);
});

/* ------------------------------------------------------------------ */
/* Focus                                                              */
/* ------------------------------------------------------------------ */

test("focus moves into the sheet on open", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  expect(await focusRegion(page)).toBe("sheet");
});

test("Tab cycles inside the sheet and never reaches the dock or page behind it", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  const seen = await tabAround(page, 60, false);
  expect(seen.filter((r) => r !== "sheet"), `Tab left the sheet: ${JSON.stringify(seen)}`).toEqual([]);
});

test("Shift+Tab cycles inside the sheet in the reverse direction", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  const seen = await tabAround(page, 60, true);
  expect(seen.filter((r) => r !== "sheet"), `Shift+Tab left the sheet: ${JSON.stringify(seen)}`).toEqual([]);
});

test("Tab wraps from the last control to the first, and Shift+Tab from the first to the last", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  const focusableIndex = () => page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".mike-add-sheet button, .mike-add-sheet input, .mike-add-sheet select, .mike-add-sheet textarea, .mike-add-sheet [tabindex]:not([tabindex='-1'])")]
      .filter((el) => !el.hasAttribute("disabled") && !el.closest("[inert]") && el.getClientRects().length > 0);
    return { count: all.length, index: all.indexOf(document.activeElement as HTMLElement) };
  });

  // Forward: from the last control, one Tab lands on the first control inside the sheet.
  let state = await focusableIndex();
  expect(state.count).toBeGreaterThan(1);
  for (let i = 0; i < 80 && state.index !== state.count - 1; i++) {
    await page.keyboard.press("Tab");
    state = await focusableIndex();
  }
  expect(state.index, "reached the last control in the sheet").toBe(state.count - 1);
  await page.keyboard.press("Tab");
  expect(await focusRegion(page)).toBe("sheet");
  expect((await focusableIndex()).index, "Tab from the last control wraps to the first").toBe(0);

  // Backward: from the first control, one Shift+Tab lands on the last control inside the sheet.
  await page.keyboard.press("Shift+Tab");
  expect(await focusRegion(page)).toBe("sheet");
  expect((await focusableIndex()).index, "Shift+Tab from the first control wraps to the last").toBe(state.count - 1);
});

test("closing the sheet returns focus to the control that opened it", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  await sheet(page).getByRole("button", { name: "Close", exact: true }).first().tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toHaveCount(0);
  await expect(addFoodButton(page)).toBeFocused();
});

/* ------------------------------------------------------------------ */
/* Nested dialog                                                      */
/* ------------------------------------------------------------------ */

// Feedback 150 (issue 11): "Leave this search?" and "Save for later" are gone; leaving a search just closes it. This test drove that sheet.
test.skip("a dialog opened from inside the sheet takes focus, traps it and returns focus to the sheet", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  // Type a query so closing the search asks "Leave this search?" (a native alert dialog inside the sheet).
  const search = page.getByRole("searchbox", { name: "Search foods" });
  await search.fill("banana");
  await sheet(page).getByRole("button", { name: "Close", exact: true }).first().tap();
  const leave = page.getByRole("alertdialog", { name: "Leave this search?" });
  await expect(leave).toBeVisible();
  expect(await focusRegion(page), "focus is inside the nested dialog").toBe("sheet");
  await expect(page.locator("dialog[open]").first()).toBeVisible();

  // Tab stays inside the nested dialog and it still works.
  const seen = await tabAround(page, 12, false);
  expect(seen.every((r) => r === "sheet"), `Tab left the nested dialog: ${JSON.stringify(seen)}`).toBe(true);
  await leave.getByRole("button", { name: /Keep editing/i }).tap();
  await expect(leave).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await expect(search).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Escape (WAI-ARIA dialog pattern)                                   */
/* ------------------------------------------------------------------ */

test("Escape closes the sheet, releases inert and returns focus to the opener", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toHaveCount(0);
  await expect(addFoodButton(page)).toBeFocused();
  await expect(page.locator(".mike-refresh-surface")).not.toHaveAttribute("inert", /.*/);
  await expect(page.locator("footer.phone-bottom")).not.toHaveAttribute("inert", /.*/);
});

// Feedback 150 (issue 11): "Leave this search?" and "Save for later" are gone; leaving a search just closes it. This test drove that sheet.
test.skip("Escape on a search with a typed query asks Leave this search? like the Close control, and does not discard it", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  const search = page.getByRole("searchbox", { name: "Search foods" });
  await search.fill("banana");
  await search.focus();
  await page.keyboard.press("Escape");
  const leave = page.getByRole("alertdialog", { name: "Leave this search?" });
  await expect(leave).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await leave.getByRole("button", { name: /Keep editing/i }).tap();
  await expect(leave).toHaveCount(0);
  await expect(search).toHaveValue("banana");
});

// Feedback 150 (issue 11): "Leave this search?" and "Save for later" are gone; leaving a search just closes it. This test drove that sheet.
test.skip("Escape in the exit alert closes only the alert; the sheet stays open", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  const search = page.getByRole("searchbox", { name: "Search foods" });
  await search.fill("banana");
  await sheet(page).getByRole("button", { name: "Close", exact: true }).first().tap();
  const leave = page.getByRole("alertdialog", { name: "Leave this search?" });
  await expect(leave).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leave).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await expect(search).toHaveValue("banana");
});

test("Escape during IME composition in the search field is left to the composition", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  const search = page.getByRole("searchbox", { name: "Search foods" });
  await search.focus();
  await page.evaluate(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", code: "Escape", keyCode: 229, bubbles: true, cancelable: true, isComposing: true,
    }));
  });
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toHaveCount(0);
});

/* ------------------------------------------------------------------ */
/* Portion summary belongs to the sheet                               */
/* ------------------------------------------------------------------ */

test("the portion summary, once the hero scrolls past, is rendered inside the sheet's dialog", async ({ page }) => {
  await openDiary(page);
  await openSheetWithKeyboard(page);
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  const result = sheet(page).locator("button").filter({ hasText: /^Banana/ }).first();
  await expect(result).toBeVisible({ timeout: 10_000 });
  await result.tap();
  await expect(sheet(page)).toHaveAttribute("data-sheet-route", "portion", { timeout: 10_000 });
  await page.evaluate(() => {
    const s = document.querySelector<HTMLElement>(".mike-add-sheet-scroll");
    if (s) s.scrollTop = s.scrollHeight;
  });
  const summary = page.locator(".food-pinned");
  await expect(summary).toHaveCount(1, { timeout: 5_000 });
  expect(await summary.evaluate((el) => !!el.closest(".mike-add-sheet[role='dialog']"))).toBe(true);
  const [sheetBox, summaryBox] = await Promise.all([sheet(page).boundingBox(), summary.boundingBox()]);
  expect(summaryBox && sheetBox && summaryBox.y >= sheetBox.y && summaryBox.y < sheetBox.y + sheetBox.height).toBe(true);
});

/* ------------------------------------------------------------------ */
/* axe                                                                */
/* ------------------------------------------------------------------ */

for (const scheme of ["light", "dark"] as const) {
  test(`axe finds no serious or critical violations with the sheet open (402 px, ${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openDiary(page);
    await openSheetWithKeyboard(page);
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const serious = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
  });
}
