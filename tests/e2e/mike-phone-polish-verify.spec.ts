import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

/* R5-PHONE-TEST: independent verification of the phone polish in 10a73b5 (R5-PHONE), 5ef66e2
 * (R5-PHONE2) and the MobileApp hunk of 3a4ab99 that moved <AddFoodSheet> above the dock <footer>.
 *
 * Open defects are written as test.fail with a "FINDING" marker: they pass while the defect is
 * present and report a failure (flip them to a normal test) once it is fixed. Everything else is a
 * normal assertion that must pass. Written by a tester who built none of it. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const NOON = new Date(2026, 10, 20, 12);
const BANANA_LUNCH = {
  id: "verify-banana", date: "2026-11-20", meal: "lunch", foodId: "usda-173944", name: "Banana", grams: 118, addedAt: 1,
};
const YESTERDAY_BREAKFAST = [
  { id: "verify-oats", date: "2026-11-19", meal: "breakfast", foodId: "usda-173904", name: "Rolled oats, dry", grams: 40, addedAt: 1 },
  { id: "verify-banana-b", date: "2026-11-19", meal: "breakfast", foodId: "usda-173944", name: "Banana", grams: 118, addedAt: 2 },
];

/** Every control that can commit a Quick Log, in any Quick Log state (sheet footer or inline). */
const QUICK_LOG_COMMIT = '[data-testid="quick-log-commit"], [data-testid="ql-later-day-log"]';
const WIDTHS = [402, 390, 320] as const;

async function openDiary(page: Page, diary: unknown[] = [BANANA_LUNCH], largeText = false) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(NOON);
  await page.addInitScript(({ diary, largeText }) => {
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
    if (largeText) {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.setAttribute("data-mike-large-text", "");
        document.documentElement.style.setProperty("--mike-text-adjust", "180%");
      }, { once: true });
    }
  }, { diary, largeText });
  await page.goto("/");
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
}

/** A food picked in the search opens in a sheet over the results. */
const portionSheet = (page: Page) => page.getByTestId("search-portion-sheet");

/** The portion sheet has finished sliding in, however slow the machine is: geometry can be read. */
async function sheetAtRest(page: Page) {
  await expect(portionSheet(page).getByTestId("portion")).toBeVisible();
  await expect.poll(() => portionSheet(page).evaluate((panel) =>
    panel.getAnimations().length === 0 && new DOMMatrixReadOnly(getComputedStyle(panel).transform).m42 === 0)).toBe(true);
}

async function openBananaPortion(page: Page) {
  const addFood = page.getByRole("button", { name: "Add food to Breakfast", exact: true });
  await addFood.scrollIntoViewIfNeeded();
  await addFood.tap();
  await page.getByTestId("log-menu-search").tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await page.locator('[data-result-row="usda-173944"]').tap();
  await sheetAtRest(page);
}

async function openLongNamePortion(page: Page) {
  const addFood = page.getByRole("button", { name: "Add food to Breakfast", exact: true });
  await addFood.scrollIntoViewIfNeeded();
  await addFood.tap();
  await page.getByTestId("log-menu-search").tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("Oatmeal");
  await page.locator('[data-result-row="usda-173905"]').tap();
  await expect(portionSheet(page).getByTestId("portion")).toHaveText("Oatmeal, cooked with water");
  await sheetAtRest(page);
}

async function openStoredBanana(page: Page) {
  await page.getByRole("button", { name: /^Banana, logged at/ }).tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  await page.waitForTimeout(350);
}

async function openQuickLog(page: Page) {
  await page.getByTestId("ms-add-button").tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByTestId("ql-context-pill")).toBeVisible();
  // The sheet's entrance mounts the commit control late; let it settle before counting.
  await page.waitForTimeout(1000);
}

/** The centre of the target is hit by the target's own button (identity, not text). */
async function expectCentreHitsTarget(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  const handle = await target.elementHandle();
  const hitsSelf = await page.evaluate(([el, pt]) => {
    const button = document.elementFromPoint(pt.x, pt.y)?.closest("button");
    return button === el;
  }, [handle, { x: box.x + box.width / 2, y: box.y + box.height / 2 }] as const);
  expect(hitsSelf, "the element at the target centre is the target button").toBe(true);
}

/** Tab forward `presses` times from the current focus and label where focus lands. */
async function tabRegions(page: Page, presses: number): Promise<string[]> {
  const seq: string[] = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Tab");
    seq.push(await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body) return "body";
      if (a.closest('.mike-add-sheet, [data-testid="search-portion-sheet"]')) return a.closest(".portion-commit-lane") ? "commit" : "sheet";
      if (a.closest(".bottom-nav")) return "dock";
      return `other:${a.tagName.toLowerCase()}`;
    }));
  }
  return seq;
}

/* ------------------------------------------------------------------ */
/* 1. Targets: Remove entry and portion/food-detail Close >= 44 px.   */
/* ------------------------------------------------------------------ */

for (const width of WIDTHS) {
  test.describe(`targets at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test(`Remove entry is at least 44 px and hittable at its centre (default text, ${width} px)`, async ({ page }) => {
      await openDiary(page);
      await openStoredBanana(page);
      const remove = page.getByTestId("portion-remove-entry");
      await remove.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectCentreHitsTarget(page, remove);
    });

    test(`Remove entry is at least 44 px and hittable at its centre (AXL, ${width} px)`, async ({ page }) => {
      await openDiary(page, [BANANA_LUNCH], true);
      await openStoredBanana(page);
      const remove = page.getByTestId("portion-remove-entry");
      await remove.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectCentreHitsTarget(page, remove);
    });

    test(`portion Close is at least 44 px and hittable at its centre (default text, ${width} px)`, async ({ page }) => {
      await openDiary(page);
      await openBananaPortion(page);
      const close = portionSheet(page).getByRole("button", { name: "Close", exact: true });
      expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectCentreHitsTarget(page, close);
    });

    test(`AXL long-title portion Close is at least 44 px and hittable at its centre (${width} px)`, async ({ page }) => {
      await openDiary(page, [BANANA_LUNCH], true);
      await openLongNamePortion(page);
      const close = portionSheet(page).getByRole("button", { name: "Close", exact: true });
      expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectCentreHitsTarget(page, close);
    });

    test(`AXL stored-entry portion Close is at least 44 px and hittable at its centre (${width} px)`, async ({ page }) => {
      await openDiary(page, [BANANA_LUNCH], true);
      await openStoredBanana(page);
      const close = page.getByRole("button", { name: "Close", exact: true });
      const height = (await close.boundingBox())!.height;
      // Recorded for the report: sub-pixel layout can read 43.9999x for a 44 px rule.
      test.info().annotations.push({ type: "measured", description: `stored-entry Close height ${height} px at ${width} px` });
      expect(height).toBeGreaterThanOrEqual(43.99);
      await expectCentreHitsTarget(page, close);
    });
  });
}

/* ------------------------------------------------------------------ */
/* 2. Tab order with the Add food sheet open.                         */
/* ------------------------------------------------------------------ */

test("with Add food open, Tab reaches the commit lane before any dock control", async ({ page }) => {
  await openDiary(page);
  await openBananaPortion(page);
  await portionSheet(page).locator("button, input, [tabindex]:not([tabindex='-1'])").first().focus();
  const seq = await tabRegions(page, 30);
  const commitAt = seq.indexOf("commit");
  const dockAt = seq.indexOf("dock");
  test.info().annotations.push({ type: "sequence", description: JSON.stringify(seq.slice(0, 12)) });
  expect(commitAt, `commit lane reached in ${JSON.stringify(seq)}`).toBeGreaterThanOrEqual(0);
  expect(dockAt === -1 || commitAt < dockAt, `commit lane precedes dock in ${JSON.stringify(seq)}`).toBe(true);
});

// R5PT-1 (important, was a FINDING): focus escaped the open Add food sheet into the dock behind it.
// Fixed in R6-MODAL: the page and dock behind the sheet are inert while it is open, and Tab cycles
// inside the sheet (WCAG 2.4.3 focus order; 2.4.11 focus not obscured).
test("R5PT-1: Tab from the open Add food sheet never lands on the dock behind it", async ({ page }) => {
  await openDiary(page);
  await openBananaPortion(page);
  await portionSheet(page).locator("button, input, [tabindex]:not([tabindex='-1'])").first().focus();
  const seq = await tabRegions(page, 40);
  // Is the first dock control reached actually covered by the sheet? Recorded for severity.
  const obscured = await page.evaluate(() => {
    const dockButton = document.querySelector(".bottom-nav button");
    if (!dockButton) return null;
    const r = dockButton.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !dockButton.contains(top) && !!top?.closest(".mike-add-sheet");
  });
  test.info().annotations.push({ type: "finding", description: `dock covered by sheet: ${obscured}; sequence ${JSON.stringify(seq)}` });
  expect(seq.includes("dock"), `focus reached the dock behind the sheet: ${JSON.stringify(seq)}`).toBe(false);
});

// R5PT-2 (medium, was a FINDING): the Add food sheet was not exposed as a modal dialog. Fixed in
// R6-MODAL: role="dialog" and aria-modal="true" on the sheet.
test("R5PT-2: the Add food sheet is announced as a modal dialog", async ({ page }) => {
  await openDiary(page);
  await openBananaPortion(page);
  const sheet = page.locator(".mike-add-sheet");
  await expect(sheet).toHaveAttribute("role", "dialog");
  await expect(sheet).toHaveAttribute("aria-modal", "true");
});

/* ------------------------------------------------------------------ */
/* 3. Quick Log: exactly one commit control in every state.           */
/* ------------------------------------------------------------------ */

test("Quick Log: no commit control in the default state, and exactly one once something is picked", async ({ page }) => {
  await openDiary(page);
  await openQuickLog(page);
  // Nothing picked: the sticky bar is hidden, so there is no commit control at all.
  await expect(page.locator(QUICK_LOG_COMMIT)).toHaveCount(0);
  await page.getByRole("button", { name: /^Add Banana/ }).first().tap();
  await expect(page.locator(QUICK_LOG_COMMIT)).toHaveCount(1);
});

test("Quick Log: exactly one commit control after the meal changes in the context pill", async ({ page }) => {
  await openDiary(page);
  await openQuickLog(page);
  // The meal is changed in the pill's popover (one control, not a dropdown or chip row).
  await page.getByTestId("ql-context-pill").tap();
  const popover = page.getByRole("dialog", { name: "Meal and day" });
  await popover.getByRole("radio", { name: "Dinner", exact: true }).tap();
  await popover.getByRole("button", { name: "Done" }).tap();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /^Add Banana/ }).first().tap();
  await page.waitForTimeout(400);
  await expect(page.locator(QUICK_LOG_COMMIT)).toHaveCount(1);
});

test("Quick Log: exactly one commit control with a meal group selected", async ({ page }) => {
  await openDiary(page, YESTERDAY_BREAKFAST);
  await openQuickLog(page);
  await page.getByRole("button", { name: "Meals", exact: true }).tap();
  await page.waitForTimeout(400);
  // Meals add with their own + (owner feedback), not by tapping the card.
  await page.getByRole("button", { name: /^Add Yesterday.s breakfast/ }).tap();
  await page.waitForTimeout(400);
  await expect(page.locator(QUICK_LOG_COMMIT)).toHaveCount(1);
});

test("Quick Log: exactly one commit control in the past-day review state", async ({ page }) => {
  await openDiary(page, YESTERDAY_BREAKFAST);
  await openQuickLog(page);
  await page.getByRole("button", { name: "Meals", exact: true }).tap();
  await page.waitForTimeout(400);
  // Meals add with their own + (owner feedback), not by tapping the card.
  await page.getByRole("button", { name: /^Add Yesterday.s breakfast/ }).tap();
  await page.waitForTimeout(300);
  // A past-day meal committed to today switches to the review screen ("Log this meal again?").
  await page.locator(QUICK_LOG_COMMIT).tap();
  await expect(page.getByTestId("ql-later-day")).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.locator(QUICK_LOG_COMMIT)).toHaveCount(1);
  await expect(page.getByTestId("ql-later-day-log")).toHaveCount(1);
});

/* ------------------------------------------------------------------ */
/* 4. Mike note chip: axe label-content-name-mismatch gone.           */
/* ------------------------------------------------------------------ */

for (const scheme of ["light", "dark"] as const) {
  test.describe(`note chips ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test(`Mike tab has no label-content-name-mismatch violations (${scheme})`, async ({ page }) => {
      await openDiary(page);
      await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Mike$/ }).tap();
      await page.waitForTimeout(400);
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const mismatch = r.violations.filter((v) => v.id === "label-content-name-mismatch").flatMap((v) => v.nodes.map((n) => n.html));
      expect(mismatch, "label-content-name-mismatch nodes").toEqual([]);
    });

    test(`note-day chips name their weekday letter and day number first (${scheme})`, async ({ page }) => {
      await openDiary(page);
      await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Mike$/ }).tap();
      await page.waitForTimeout(400);
      const chip = page.locator(".mike-note-chip").first();
      if (await chip.count() === 0) test.skip(true, "no note-day chips are rendered on this Mike tab state");
      await expect(chip).toHaveAccessibleName(/^[A-Za-z]\d{1,2}, /);
    });
  });
}

/* ------------------------------------------------------------------ */
/* 5. Chevron gap: --mike-space-8 defined once, used by the meal head. */
/* ------------------------------------------------------------------ */

test("--mike-space-8 is defined once, in the first (light, not dark) :root token block", () => {
  const lines = readFileSync("src/styles/app.css", "utf8").split("\n");
  const decls = lines.flatMap((l, i) => (/^\s*--mike-space-8\s*:/.test(l) ? [i] : []));
  expect(decls, "declaration count").toHaveLength(1);
  let i = decls[0];
  while (i >= 0 && !/^\S.*\{\s*$/.test(lines[i])) i--;
  expect(lines[i].trim(), "owning top-level block").toBe(":root {");
  expect(lines.some((l) => /gap:\s*var\(--mike-space-8\)/.test(l)), "gap uses the token").toBe(true);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the meal header gap resolves to 8 px through the token (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openDiary(page);
    const result = await page.evaluate(() => {
      const head = document.querySelector(".mike-today .mike-meal-head") as HTMLElement | null;
      return {
        token: getComputedStyle(document.documentElement).getPropertyValue("--mike-space-8").trim(),
        gap: head ? getComputedStyle(head).columnGap : null,
      };
    });
    expect(result.token).toBe("8px");
    expect(result.gap).toBe("8px");
  });
}
