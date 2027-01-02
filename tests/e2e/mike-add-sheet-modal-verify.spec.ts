import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* R6-MODAL-TEST: independent verification of be0642d (R6-MODAL). Verification only.
 *
 * Open defects are written as test.fail with a "FINDING" marker: they pass while the defect
 * is present and fail (so the marker must be flipped) once it is fixed. Observations are
 * plain tests that record current behaviour on purpose.
 *
 * Screen-reader view is judged from the browser's own accessibility tree (CDP
 * Accessibility.getFullAXTree), not from Playwright role queries: Playwright's getByRole
 * does not honour `inert`, so it still finds the dock behind the sheet. */

const WIDTHS = [402, 390, 320] as const;
const NOON = new Date(2026, 10, 20, 12);
const BANANA_LUNCH = {
  id: "mt-banana", date: "2026-11-20", meal: "lunch", foodId: "usda-173944", name: "Banana", grams: 118, addedAt: 1,
};

test.use({ hasTouch: true, isMobile: true, viewport: { width: 402, height: 874 } });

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

const addFoodToBreakfast = (page: Page) => page.getByRole("button", { name: "Add food to Breakfast", exact: true });
const dockAdd = (page: Page) => page.locator("footer.phone-bottom").getByRole("button", { name: "Add food", exact: true });
const sheet = (page: Page) => page.locator(".mike-add-sheet");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Add food", exact: true });
const surface = (page: Page) => page.locator(".mike-refresh-surface");
const sheetClose = (page: Page) => sheet(page).getByRole("button", { name: "Close", exact: true }).first();

/** Opens the sheet from the Breakfast "Add food" control (search route) and lets the entrance settle. */
async function openSearchSheet(page: Page) {
  await addFoodToBreakfast(page).tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(sheet(page)).toBeVisible();
  await page.waitForTimeout(700);
}

/** Opens the sheet from the dock "Add food" control (Quick Log route). */
async function openQuickLogSheet(page: Page) {
  await dockAdd(page).tap();
  await expect(sheet(page)).toBeVisible();
  await page.waitForTimeout(700);
}

const portionSheet = (page: Page) => page.getByTestId("search-portion-sheet");

/** Searches "banana" from the open sheet and opens its portion sheet (a dialog over the results). */
async function openPortionFromSearch(page: Page) {
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  const result = sheet(page).locator("button").filter({ hasText: /^Banana/ }).first();
  await expect(result).toBeVisible({ timeout: 10_000 });
  await result.tap();
  await expect(portionSheet(page).getByTestId("portion")).toBeVisible({ timeout: 10_000 });
  await expect(sheet(page)).toHaveAttribute("data-sheet-route", "search");
}

/** Which region owns focus: the sheet, the dock, the page, or elsewhere. */
async function focusRegion(page: Page): Promise<string> {
  return page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === document.body) return "body";
    if (a.closest(".mike-add-sheet")) return "sheet";
    if (a.closest("footer.phone-bottom")) return "dock";
    if (a.closest(".mike-refresh-surface")) return "page";
    return `other:${a.tagName.toLowerCase()}`;
  });
}

async function inertState(page: Page) {
  return page.evaluate(() => ({
    surface: document.querySelector(".mike-refresh-surface")?.hasAttribute("inert") ?? null,
    dock: document.querySelector("footer.phone-bottom")?.hasAttribute("inert") ?? null,
  }));
}

async function tabPresses(page: Page, presses: number, shift: boolean): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(shift ? "Shift+Tab" : "Tab");
    seen.push(await focusRegion(page));
  }
  return seen;
}

/**
 * Synthetic pull-down on the sheet's grab bar. Dispatches real TouchEvents so the sheet's
 * React handlers run exactly as they would for a finger.
 */
async function swipeSheetDown(page: Page, distance = 240) {
  await page.evaluate(async (distance) => {
    const bar = document.querySelector<HTMLElement>(".mike-add-sheet-grab-bar");
    if (!bar) throw new Error("no grab bar");
    const rect = bar.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y0 = rect.top + rect.height / 2;
    const touch = (y: number) => new Touch({ identifier: 7, target: bar, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y });
    const fire = (type: string, touches: Touch[], changed: Touch[]) =>
      bar.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches, targetTouches: touches, changedTouches: changed }));
    let t = touch(y0);
    fire("touchstart", [t], [t]);
    for (let i = 1; i <= 12; i++) {
      t = touch(y0 + (distance * i) / 12);
      fire("touchmove", [t], [t]);
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    }
    fire("touchend", [], [t]);
  }, distance);
}

/* ---- Accessibility tree (what assistive technology is given) ---- */

type AxNode = {
  nodeId: string;
  parentId?: string;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  properties?: { name: string; value?: { value?: unknown } }[];
};

async function axTree(page: Page): Promise<AxNode[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    return nodes as AxNode[];
  } finally {
    await cdp.detach();
  }
}

function insideDialog(nodes: AxNode[], node: AxNode): boolean {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  for (let cur = node.parentId ? byId.get(node.parentId) : undefined; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
    const role = cur.role?.value;
    if (role === "dialog" || role === "alertdialog") return true;
  }
  return false;
}

/** Visible, non-ignored AX nodes of a given role and name. */
function exposed(nodes: AxNode[], role: string, name: string): AxNode[] {
  return nodes.filter((n) => !n.ignored && n.role?.value === role && n.name?.value === name);
}

/** Accessible names of the background controls (page surface and dock) as the DOM names them. */
async function backgroundControlNames(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const controls = document.querySelectorAll<HTMLElement>(
      ".mike-refresh-surface button, .mike-refresh-surface a[href], footer.phone-bottom button, footer.phone-bottom a[href]",
    );
    return [...controls]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => el.getAttribute("aria-label") || el.textContent?.trim() || "")
      .filter(Boolean);
  });
}

/* ================================================================== */
/* Dialog semantics and focus, at each phone width                    */
/* ================================================================== */

for (const width of WIDTHS) {
  test.describe(`phone ${width} px`, () => {
    test.use({ viewport: { width, height: 874 } });

    test("the sheet is a modal dialog named Add food", async ({ page }) => {
      await openDiary(page);
      await addFoodToBreakfast(page).tap();
      await page.getByTestId("log-menu-search").tap();
      const d = dialog(page);
      await expect(d).toBeVisible();
      await expect(d).toHaveAttribute("aria-modal", "true");
      await expect(d).toHaveAttribute("data-testid", "mike-add-sheet");
    });

    test("focus moves into the sheet on open, onto the dialog itself, and the search field is not focused", async ({ page }) => {
      await openDiary(page);
      await openSearchSheet(page);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("mike-add-sheet");
      await expect(page.getByRole("searchbox", { name: "Search foods" })).not.toBeFocused();
    });

    test("Tab cycles inside the sheet and never reaches the dock or page behind it", async ({ page }) => {
      await openDiary(page);
      await openSearchSheet(page);
      const seen = await tabPresses(page, 60, false);
      expect(seen.filter((r) => r !== "sheet"), `Tab left the sheet: ${JSON.stringify(seen)}`).toEqual([]);
    });

    test("Shift+Tab cycles inside the sheet and never reaches the dock or page behind it", async ({ page }) => {
      await openDiary(page);
      await openSearchSheet(page);
      const seen = await tabPresses(page, 60, true);
      expect(seen.filter((r) => r !== "sheet"), `Shift+Tab left the sheet: ${JSON.stringify(seen)}`).toEqual([]);
    });

    test("page and dock are inert while open and not inert after Close", async ({ page }) => {
      await openDiary(page);
      expect(await inertState(page)).toEqual({ surface: false, dock: false });
      await openSearchSheet(page);
      expect(await inertState(page)).toEqual({ surface: true, dock: true });
      await sheetClose(page).tap();
      await expect(dialog(page)).toHaveCount(0);
      expect(await inertState(page)).toEqual({ surface: false, dock: false });
    });
  });
}

/* ================================================================== */
/* 402 px: close paths, focus restore, inert release                  */
/* ================================================================== */

test("Close button: focus returns to the Add food control that opened the sheet", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await sheetClose(page).tap();
  await expect(dialog(page)).toHaveCount(0);
  await expect(addFoodToBreakfast(page)).toBeFocused();
  expect(await inertState(page)).toEqual({ surface: false, dock: false });
});

test("Quick Log opened from the dock: focus returns to the dock Add food control on Close", async ({ page }) => {
  await openDiary(page);
  await openQuickLogSheet(page);
  await expect(page.locator(".mike-add-sheet [data-sheet-route='quick-log'], .mike-add-sheet[data-sheet-route='quick-log']")).toHaveCount(1);
  await sheetClose(page).tap();
  await expect(dialog(page)).toHaveCount(0);
  await expect(dockAdd(page)).toBeFocused();
  expect(await inertState(page)).toEqual({ surface: false, dock: false });
});

test("Quick Log: logging a food closes the sheet, releases inert and returns focus to the opener", async ({ page }) => {
  await openDiary(page);
  await openQuickLogSheet(page);
  // Pick the banana from the Quick Log list, then log it.
  await sheet(page).getByRole("button", { name: /^Add Banana/ }).first().tap();
  const commit = page.getByTestId("quick-log-commit");
  await expect(commit).toBeEnabled({ timeout: 10_000 });
  await commit.tap();
  await expect(dialog(page)).toHaveCount(0, { timeout: 10_000 });
  expect(await inertState(page)).toEqual({ surface: false, dock: false });
  await expect(dockAdd(page)).toBeFocused();
});

/* R6MT-1 (important, fixed in R6-MODAL2; was a test.fail FINDING): R6-MODAL gave the sheet role="dialog", and the pull-down guard
 * in AddFoodSheet.onTouchStart returns early when `target.closest("[role='dialog']")` matches.
 * Every touch inside the sheet now matches the sheet itself, so pull-to-dismiss can never start.
 * Before be0642d the sheet had no role=dialog, so that guard never matched it. The assertions
 * are the pull-to-dismiss contract: the sheet closes, inert is released, focus returns to the opener. */
test("R6MT-1: swipe-down on the grab bar dismisses the sheet (pre-R6 contract, incl. inert release and focus return)", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await swipeSheetDown(page);
  await expect(dialog(page)).toHaveCount(0, { timeout: 3_000 });
  expect(await inertState(page)).toEqual({ surface: false, dock: false });
  await expect(addFoodToBreakfast(page)).toBeFocused();
});

test("logging a new food from the search keeps the search open, and Close releases inert and returns focus to the opener", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await openPortionFromSearch(page);
  await page.waitForTimeout(600);
  await page.getByTestId("portion-commit-lane").getByRole("button").first().tap();
  // Only the portion sheet closes: the search is still there, still modal, with focus in it.
  await expect(portionSheet(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId("search-log-toast")).toContainText("Banana");
  await expect(dialog(page)).toBeVisible();
  expect(await inertState(page)).toEqual({ surface: true, dock: true });
  expect(await focusRegion(page)).toBe("sheet");
  await sheetClose(page).tap();
  await expect(dialog(page)).toHaveCount(0, { timeout: 10_000 });
  expect(await inertState(page)).toEqual({ surface: false, dock: false });
  await expect(addFoodToBreakfast(page)).toBeFocused();
});

/* ================================================================== */
/* Nested dialogs: the trap follows the innermost dialog              */
/* ================================================================== */

test("a barcode scanner opened from the sheet takes focus, traps Tab, and Escape returns focus to the sheet", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await sheet(page).getByRole("button", { name: "Scan barcode", exact: true }).tap();
  const scanner = page.locator("dialog.barcode-dialog[open]");
  await expect(scanner).toBeVisible();
  // Background stays inert while the nested dialog is open.
  expect(await inertState(page)).toEqual({ surface: true, dock: true });
  expect(await page.evaluate(() => !!document.activeElement?.closest("dialog.barcode-dialog")), "focus inside the scanner").toBe(true);

  const seenInside: boolean[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    seenInside.push(await page.evaluate(() => !!document.activeElement?.closest("dialog.barcode-dialog")));
  }
  expect(seenInside.every(Boolean), `Tab left the scanner: ${JSON.stringify(seenInside)}`).toBe(true);

  await page.keyboard.press("Escape");
  await expect(scanner).toHaveCount(0);
  await expect(sheet(page)).toBeVisible();
  expect(await inertState(page)).toEqual({ surface: true, dock: true });
  await expect(sheet(page).getByRole("button", { name: "Scan barcode", exact: true })).toBeFocused();
});

// Feedback 150 (issue 11): "Leave this search?" and "Save for later" are gone; leaving a search just closes it. This test drove that sheet.
test.skip("the search exit alert opened from the sheet traps Tab and Keep editing returns to the sheet", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await sheetClose(page).tap();
  const leave = page.getByRole("alertdialog", { name: "Leave this search?" });
  await expect(leave).toBeVisible();
  const seen: boolean[] = [];
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    seen.push(await page.evaluate(() => !!document.activeElement?.closest("[role='alertdialog']")));
  }
  expect(seen.every(Boolean), `Tab left the alert: ${JSON.stringify(seen)}`).toBe(true);
  await leave.getByRole("button", { name: /Keep editing/i }).tap();
  await expect(leave).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  expect(await inertState(page)).toEqual({ surface: true, dock: true });
});

test("the portion sheet over the search keeps focus and Tab trapped in it, and gives focus back on Close", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await openPortionFromSearch(page);
  await page.waitForTimeout(500);
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[data-testid="search-portion-sheet"]'));
  expect(await inside(), "focus after opening the portion sheet").toBe(true);
  const seen: boolean[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    seen.push(await inside());
  }
  expect(seen.every(Boolean), `Tab left the portion sheet: ${JSON.stringify(seen)}`).toBe(true);
  expect(await inertState(page)).toEqual({ surface: true, dock: true });
  await portionSheet(page).getByRole("button", { name: "Close", exact: true }).tap();
  await expect(portionSheet(page)).toHaveCount(0);
  expect(await focusRegion(page), "focus after closing the portion sheet").toBe("sheet");
});

/* R6MT-2 (medium, fixed in R6-MODAL2; was a test.fail FINDING): the portion editor's "Summary" pinned region is portalled to
 * document.body (PortionScreen.tsx, createPortal(..., document.body)). It sits outside the
 * aria-modal dialog and is not inert, so while the sheet is open a screen reader can still
 * reach it. The assertion is the modal contract: nothing reachable lies outside the dialog. */
test("R6MT-2: the portion Summary region is not reachable outside the modal while it is open", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await openPortionFromSearch(page);
  // Scroll the portion to its end: the hero leaves the top and the pinned summary mounts.
  await page.evaluate(() => {
    const s = document.querySelector<HTMLElement>(".mike-add-sheet-scroll");
    if (s) s.scrollTop = s.scrollHeight;
  });
  await expect(page.locator(".food-pinned")).toHaveCount(1, { timeout: 5_000 });
  const nodes = await axTree(page);
  const outside = nodes.filter((n) => !n.ignored && n.name?.value === "Summary" && !insideDialog(nodes, n));
  expect(outside.map((n) => n.role?.value), "Summary region outside the modal dialog").toEqual([]);
});

/* ================================================================== */
/* Screen-reader view (browser accessibility tree)                    */
/* ================================================================== */

test("with the sheet open, no page or dock control is exposed to assistive technology", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  const background = await backgroundControlNames(page);
  expect(background.length, "background controls found in the DOM").toBeGreaterThan(3);
  const nodes = await axTree(page);
  const dialogNodes = exposed(nodes, "dialog", "Add food");
  expect(dialogNodes.length, "the Add food dialog is in the AX tree").toBeGreaterThan(0);
  const leaked: string[] = [];
  for (const name of background) {
    for (const role of ["button", "link"]) {
      for (const node of exposed(nodes, role, name)) {
        if (!insideDialog(nodes, node)) leaked.push(`${role}:${name}`);
      }
    }
  }
  expect(leaked, "background controls exposed to AT").toEqual([]);
});

test("the dock Today, Trends and Mike controls are not exposed while the sheet is open", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  const nodes = await axTree(page);
  for (const name of ["Today", "Trends", "Mike"]) {
    expect(exposed(nodes, "button", name), `button ${name}`).toEqual([]);
  }
});

test("the page surface's aria-hidden is released with inert, so the page is back in the AX tree after Close", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await expect(surface(page)).toHaveAttribute("aria-hidden", "true");
  await sheetClose(page).tap();
  await expect(dialog(page)).toHaveCount(0);
  await expect(surface(page)).not.toHaveAttribute("aria-hidden", /.*/);
  await expect(surface(page)).not.toHaveAttribute("inert", /.*/);
  const nodes = await axTree(page);
  expect(exposed(nodes, "button", "Today").length, "dock Today back in the AX tree").toBeGreaterThan(0);
});

/* ================================================================== */
/* Keyboard and iOS focus expectations                                */
/* ================================================================== */

test("tapping the search field moves focus into it and typing goes there", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  const search = page.getByRole("searchbox", { name: "Search foods" });
  await search.tap();
  await expect(search).toBeFocused();
  await search.pressSequentially("ban");
  await expect(search).toHaveValue("ban");
  // Focus stays on the field; it is not pulled back to the dialog container.
  expect(await focusRegion(page)).toBe("sheet");
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("INPUT");
});

test("Tab from the search field moves to the next control inside the sheet, not the dock", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  const search = page.getByRole("searchbox", { name: "Search foods" });
  await search.focus();
  await page.keyboard.press("Tab");
  expect(await focusRegion(page)).toBe("sheet");
});

test("the commit lane comes before the dock in DOM order while the sheet is open (Quick Log)", async ({ page }) => {
  await openDiary(page);
  await openQuickLogSheet(page);
  // The commit bar renders only once a food is picked (StickyActions: an empty Quick Log has no bar).
  await page.getByTestId("ql-pick").first().click();
  await expect(page.getByTestId("quick-log-commit")).toHaveCount(1);
  const order = await page.evaluate(() => {
    const footer = document.querySelector("footer.phone-bottom");
    const commit = document.querySelector("[data-testid='mike-add-sheet-footer'] button");
    if (!footer || !commit) return "missing";
    return footer.compareDocumentPosition(commit) & Node.DOCUMENT_POSITION_PRECEDING ? "commit-before-dock" : "dock-before-commit";
  });
  expect(order).toBe("commit-before-dock");
});

/* R6MT-3 (low, fixed in R6-MODAL2; was a test.fail FINDING): a modal dialog is expected to close on Escape (WAI-ARIA dialog pattern).
 * The phone sheet has no Escape handler (Escape only closes a native nested dialog such as the scanner). */
test("R6MT-3: Escape closes the Add food modal", async ({ page }) => {
  await openDiary(page);
  await openSearchSheet(page);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0, { timeout: 3_000 });
});

/* ================================================================== */
/* axe, light and dark, each phone width                              */
/* ================================================================== */

for (const width of WIDTHS) {
  for (const scheme of ["light", "dark"] as const) {
    test(`axe finds no serious or critical violations with the sheet open (${width} px, ${scheme})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 874 });
      await page.emulateMedia({ colorScheme: scheme });
      await openDiary(page);
      await openSearchSheet(page);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
    });
  }
}
