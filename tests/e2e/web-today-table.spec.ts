import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";

/* W-05 · desktop and tablet Today table.
 *
 *  A returning user (onboarding finished) lands on Today. The fixture holds a
 *  populated day (two meals with food, one empty meal, one unresolvable row,
 *  one food with an unknown fat value) and, for the width runs, 35 earlier
 *  days of logs. Real pages, real layout: widths are measured from
 *  documentElement.scrollWidth and the table region itself. */

test.setTimeout(90_000);

type Fixture = "empty" | "day" | "dinner" | "partial" | "over" | "history";

async function seed(page: Page, fixture: Fixture) {
  await page.addInitScript((kind) => {
    if (localStorage.getItem("bloom:v1") != null) return;
    const key = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const entry = (id: string, date: string, foodId: string, name: string, grams: number, meal: string, addedAt: number) =>
      ({ id, date, foodId, name, grams, meal, addedAt });
    const today = key(0);
    const diary: unknown[] = [];
    if (kind !== "empty") {
      diary.push(
        entry("e-oats", today, "usda-173904", "Rolled oats, dry", 60, "breakfast", 1),
        entry("e-banana", today, "usda-173944", "Banana", 120, "breakfast", 2),
        entry("e-chicken", today, "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
      );
      if (kind !== "day") diary.push(entry("e-bar", today, "custom-bar", "Mystery bar", 50, "lunch", 4));
      if (kind === "partial" || kind === "over") diary.push(entry("e-ghost", today, "usda-not-in-catalogue", "Unknown snack", 30, "snacks", 5));
      // Over the energy goal while the total is still partial (the unknown snack reports nothing).
      if (kind === "over") diary.push(entry("e-feast", today, "custom-feast", "Feast", 100, "dinner", 6));
      if (kind === "day" || kind === "dinner") diary.push(entry("e-apple", today, "usda-171688", "Apple, with skin", 100, "snacks", 5));
      if (kind === "dinner") diary.push(entry("e-rice", today, "usda-169704", "Brown rice, cooked", 150, "dinner", 6));
    }
    if (kind === "history") {
      for (let back = 1; back <= 35; back += 1) {
        diary.push(
          entry(`h-oats-${back}`, key(-back), "usda-173904", "Rolled oats, dry", 60, "breakfast", 10 + back),
          entry(`h-chicken-${back}`, key(-back), "usda-171477", "Chicken breast, roasted", 85, "lunch", 50 + back),
          entry(`h-apple-${back}`, key(-back), "usda-171688", "Apple, with skin", 100, "snacks", 90 + back),
        );
      }
    }
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary,
      customFoods: kind === "empty" || kind === "day" || kind === "dinner" ? [] : [{
        id: "custom-bar", name: "Mystery bar", servingGrams: 50, servingLabel: "1 bar",
        perServing: { energy: 200, protein: 5, carbohydrates: 20 }, createdAt: 1,
      }, ...(kind === "over" ? [{
        id: "custom-feast", name: "Feast", servingGrams: 100, servingLabel: "1 plate",
        perServing: { energy: 9000, protein: 5, carbohydrates: 20 }, createdAt: 1,
      }] : [])],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, fixture);
}

async function openToday(
  page: Page,
  { width = 1280, height = 900, scheme = "light", fixture = "day", reduced = true }:
    { width?: number; height?: number; scheme?: "light" | "dark"; fixture?: Fixture; reduced?: boolean } = {},
) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await seed(page, fixture);
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("today-meals")).toBeVisible();
}

// The shell keeps a closed Add food dialog with its own copy of the editor; only the shown heading counts.
const editor = (page: Page) => page.locator("[data-testid='portion']:visible");
const meals = (page: Page) => page.getByTestId("today-meals");
const row = (page: Page, name: string) => meals(page).locator("tr.dtt-row", { hasText: name });
const diaryIds = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary as { id: string; date: string }[]).map((e) => e.id).sort());

async function expectFits(page: Page) {
  const m = await page.evaluate(() => {
    const doc = document.documentElement;
    const region = document.querySelector<HTMLElement>('[data-testid="today-meals"]')!;
    const inner = document.querySelector<HTMLElement>(".desktop-main-inner")!;
    const box = region.getBoundingClientRect();
    return {
      overflow: doc.scrollWidth - doc.clientWidth,
      regionOverflow: region.scrollWidth - region.clientWidth,
      regionRight: Math.round(box.right),
      innerRight: Math.round(inner.getBoundingClientRect().right),
      viewport: doc.clientWidth,
    };
  });
  expect(m.overflow, "document scrollWidth - clientWidth").toBeLessThanOrEqual(0);
  expect(m.regionOverflow, "table region scrollWidth - clientWidth").toBeLessThanOrEqual(0);
  expect(m.regionRight).toBeLessThanOrEqual(m.innerRight);
  expect(m.regionRight).toBeLessThanOrEqual(m.viewport);
}

test("the table is a real grouped table with the contracted hooks", async ({ page }) => {
  await openToday(page, { width: 1440 });
  // W-01 deep-link and shell contracts.
  await expect(page.getByTestId("today-screen")).toBeVisible();
  await expect(page.locator(".mike-today-title").first()).toContainText("Today");
  await expect(page.locator(".mike-week-day.is-selected")).toHaveCount(1);
  // Semantics: one table, column headers, one body per meal, and a footer.
  const table = meals(page).getByRole("table");
  await expect(table).toBeVisible();
  const headers = (await table.locator("thead th").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  expect(headers.slice(0, 3)).toEqual(["Food", "Serving", "kcal"]);
  await expect(table.getByRole("columnheader", { name: /protein/i })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: /carbohydrates/i })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: /fat/i })).toBeVisible();
  expect(await table.locator("tbody[data-meal]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.meal)))
    .toEqual(["breakfast", "lunch", "dinner", "snacks"]);
  for (const meal of ["Breakfast", "Lunch", "Dinner", "Snacks"]) {
    await expect(meals(page).getByRole("button", { name: `Add food to ${meal}` })).toBeVisible();
  }
  await expect(table.locator("tfoot th")).toHaveText(["Totals", "Goal", "Remaining"].map((t) => new RegExp(`^${t}`)));
  // Meal header: kcal, macros and share of the energy goal.
  const breakfast = table.locator('tbody[data-meal="breakfast"] tr.dtt-meal-head');
  await expect(breakfast).toContainText(/\d+% of goal/);
  // The table is the single summary beside the context panel: no second ring or carousel.
  await expect(page.locator(".mike-diary-stack, .mike-hero, [data-testid='score-ring']")).toHaveCount(0);
  // The context panel keeps its own name.
  await expect(page.getByRole("complementary", { name: "Today so far" })).toBeVisible();
});

test("row, button and empty-meal sizes follow DESIGN §5 for a fine pointer", async ({ page }) => {
  await openToday(page, { width: 1440 });
  const sizes = await page.evaluate(() => {
    const h = (el: Element | null) => Math.round(el!.getBoundingClientRect().height);
    const first = document.querySelector<HTMLElement>("tr.dtt-row")!;
    const more = first.querySelector<HTMLElement>(".dtt-more")!;
    const glyph = more.querySelector("svg")!.getBoundingClientRect();
    const empty = document.querySelector<HTMLElement>('tbody[data-meal="dinner"] tr.dtt-meal-head')!;
    return {
      row: h(first),
      moreW: Math.round(more.getBoundingClientRect().width),
      moreH: Math.round(more.getBoundingClientRect().height),
      glyph: Math.round(glyph.width),
      empty: h(empty),
      coarse: matchMedia("(pointer: coarse)").matches,
    };
  });
  expect(sizes.coarse).toBe(false);
  expect(sizes.row).toBe(40);
  expect(sizes.moreW).toBe(32);
  expect(sizes.moreH).toBe(32);
  expect(sizes.glyph).toBe(16);
  expect(sizes.empty).toBe(52);
  // More is visible without hover or focus.
  await expect(row(page, "Banana").getByRole("button", { name: "More actions for Banana" })).toBeVisible();
  await expect(row(page, "Banana").locator(".dtt-inline")).toHaveCSS("opacity", "0");
});

test("coarse pointers keep 48px rows and 44px buttons", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, baseURL });
  const page = await context.newPage();
  await openToday(page, { width: 1024, height: 768 });
  const sizes = await page.evaluate(() => {
    const first = document.querySelector<HTMLElement>("tr.dtt-row")!;
    const more = first.querySelector<HTMLElement>(".dtt-more")!.getBoundingClientRect();
    return {
      coarse: matchMedia("(pointer: coarse)").matches,
      row: Math.round(first.getBoundingClientRect().height),
      more: [Math.round(more.width), Math.round(more.height)],
      scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(sizes.coarse).toBe(true);
  expect(sizes.row).toBe(48);
  expect(sizes.more).toEqual([44, 44]);
  expect(sizes.scroll).toBeLessThanOrEqual(0);
  // A tap selects the row and reveals its inline actions; a second tap on Edit acts.
  await row(page, "Banana").tap({ position: { x: 20, y: 10 } });
  await expect(row(page, "Banana")).toBeFocused();
  await expect(row(page, "Banana").locator(".dtt-inline")).toHaveCSS("opacity", "1");
  await context.close();
});

test("hover reveals Edit, Copy and Delete, and each does exactly its job", async ({ page }) => {
  await openToday(page);
  const banana = row(page, "Banana");
  await expect(banana.locator(".dtt-inline")).toHaveCSS("opacity", "0");
  await banana.hover();
  await expect(banana.locator(".dtt-inline")).toHaveCSS("opacity", "1");
  const before = await diaryIds(page);

  // Copy duplicates the row (new id, same meal), and the app's own save Undo applies.
  await banana.getByRole("button", { name: /^Copy Banana/ }).click();
  await expect(meals(page).getByText("Banana", { exact: true })).toHaveCount(2);
  const afterCopy = await diaryIds(page);
  expect(afterCopy).toHaveLength(before.length + 1);
  expect(afterCopy).toEqual(expect.arrayContaining(before));

  // Delete removes exactly that entry, and Restore puts the same entry back.
  const lastBanana = meals(page).locator("tr.dtt-row", { hasText: "Banana" }).last();
  await lastBanana.hover();
  await lastBanana.getByRole("button", { name: "Delete Banana" }).click();
  await expect(meals(page).getByText("Banana", { exact: true })).toHaveCount(1);
  const afterDelete = await diaryIds(page);
  expect(afterDelete).toHaveLength(before.length);
  expect(afterDelete).toContain("e-banana");
  await expect(page.getByTestId("toast-entry-removal")).toBeVisible();
  await page.getByTestId("toast-restore").click();
  await expect(meals(page).getByText("Banana", { exact: true })).toHaveCount(2);
  expect(await diaryIds(page)).toEqual(afterCopy);

  // Edit opens the portion editor for that entry.
  const oats = row(page, "Rolled oats");
  await oats.hover();
  await oats.getByRole("button", { name: "Edit Rolled oats, dry" }).click();
  await expect(page.getByRole("heading", { name: /rolled oats/i }).first()).toBeVisible();
});

test("the More menu offers Edit, Copy and Delete and returns focus to its button", async ({ page }) => {
  await openToday(page);
  const more = row(page, "Chicken").getByRole("button", { name: "More actions for Chicken breast, roasted" });
  await more.click();
  const menu = page.getByRole("menu", { name: "Actions for Chicken breast, roasted" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Edit", "Copy", "Delete"]);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Copy" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await more.click();
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  await expect(meals(page).getByText("Chicken breast, roasted")).toHaveCount(0);
  await page.getByTestId("toast-restore").click();
  await expect(meals(page).getByText("Chicken breast, roasted")).toHaveCount(1);
});

test("keyboard: one roving row stop, arrows, Enter, E, D, Delete, Escape and A", async ({ page }) => {
  await openToday(page);
  // Exactly one row is a tab stop (and so are only its own buttons).
  expect(await meals(page).locator("tr.dtt-row[tabindex='0']").count()).toBe(1);
  expect(await meals(page).locator("tr.dtt-row[tabindex='-1']").count()).toBe(3); // four rows: one stop, three roving-hidden
  expect(await meals(page).locator("tr.dtt-row[tabindex='-1'] button:not([tabindex='-1'])").count()).toBe(0);

  await meals(page).getByRole("button", { name: "Add food to Breakfast" }).focus();
  await page.keyboard.press("Tab");
  await expect(row(page, "Rolled oats")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "Banana")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "Chicken")).toBeFocused(); // across the meal boundary
  await page.keyboard.press("ArrowUp");
  await expect(row(page, "Banana")).toBeFocused();
  expect(await meals(page).locator("tr.dtt-row[tabindex='0']").count()).toBe(1);

  // D copies the focused food; focus moves onto the copy.
  const before = await diaryIds(page);
  await page.keyboard.press("d");
  await expect(meals(page).getByText("Banana", { exact: true })).toHaveCount(2);
  const afterCopy = await diaryIds(page);
  expect(afterCopy).toHaveLength(before.length + 1);
  const copyId = afterCopy.find((id) => !before.includes(id))!;
  await expect(meals(page).locator(`tr[data-entry-id="${copyId}"]`)).toBeFocused();

  // Delete removes exactly the focused copy, focus lands on the row that follows it, and Cmd/Ctrl+Z restores it.
  await page.keyboard.press("Delete");
  expect(await diaryIds(page)).toEqual(before);
  await expect(row(page, "Chicken")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(meals(page).locator(`tr[data-entry-id="${copyId}"]`)).toBeFocused();
  expect(await diaryIds(page)).toEqual(afterCopy);

  // Escape leaves the rows for the table; an arrow comes back to the current row.
  await page.keyboard.press("Escape");
  await expect(meals(page)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(meals(page).locator(`tr[data-entry-id="${copyId}"]`)).toBeFocused();

  // E opens the portion editor; closing it returns to the row that was edited.
  await page.keyboard.press("e");
  await expect(page.getByRole("heading", { name: /banana/i }).first()).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(meals(page)).toBeVisible();
  await expect(meals(page).locator(`tr[data-entry-id="${copyId}"]`)).toBeFocused();

  // A opens Add food for that row's meal and Escape returns focus to the row.
  await row(page, "Banana").first().focus();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(row(page, "Banana").first()).toBeFocused();
});

test("Backspace does not delete a row; Delete does", async ({ page }) => {
  await openToday(page);
  const before = await diaryIds(page);
  await row(page, "Banana").focus();
  await page.keyboard.press("Backspace");
  expect(await diaryIds(page)).toEqual(before);
  await expect(page.getByTestId("toast-entry-removal")).toHaveCount(0);
  await page.keyboard.press("Delete");
  expect(await diaryIds(page)).toHaveLength(before.length - 1);
});

for (const how of ["E", "Enter", "double-click"] as const) {
  test(`${how} opens the portion editor with focus inside it; Escape closes it and focus returns to the row`, async ({ page }) => {
    await openToday(page);
    const banana = row(page, "Banana");
    if (how === "double-click") await banana.dblclick();
    else {
      await banana.focus();
      await page.keyboard.press(how === "E" ? "e" : "Enter");
    }
    const heading = editor(page);
    await expect(heading).toBeVisible();
    // Focus is inside the editor (its heading), not left on <body>.
    await expect(heading).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(meals(page)).toBeVisible();
    await expect(editor(page)).toHaveCount(0);
    await expect(row(page, "Banana")).toBeFocused();
    // The row is live again: Escape then reaches the table, as before.
    await page.keyboard.press("Escape");
    await expect(meals(page)).toBeFocused();
  });
}

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("Escape in the portion editor asks before dropping a changed amount, and Save returns focus to the row", async ({ page }) => {
  await openToday(page);
  await row(page, "Banana").focus();
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
  // Change the amount, then Escape from the heading: the discard dialog opens, the editor stays.
  const amount = page.locator("[data-mike-amount-editor] input, input[inputmode='decimal']").first();
  await amount.fill("200");
  await editor(page).focus();
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog");
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(editor(page)).toBeVisible();
  // Save: back on the table, focus on the edited row.
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(meals(page)).toBeVisible();
  await expect(row(page, "Banana")).toBeFocused();
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("Escape typed from the Amount field: changed asks (Keep editing / Discard), unchanged closes, focus returns to the row", async ({ page }) => {
  await openToday(page);
  const amount = () => page.locator("[data-mike-amount-editor] input").first();
  await row(page, "Banana").focus();
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();

  // Changed: type into the Amount box, Escape asks, the editor and the input stay.
  await amount().click();
  await page.keyboard.type("1");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog");
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(discard).toBeHidden();
  await expect(editor(page)).toBeVisible();

  // Escape again, then Discard: the editor closes and focus is on the edited row.
  await amount().click();
  await page.keyboard.press("Escape");
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Discard changes" }).click();
  await expect(meals(page)).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
  await expect(row(page, "Banana")).toBeFocused();

  // Unchanged: Escape from the focused Amount box closes straight away.
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
  await amount().click();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(row(page, "Banana")).toBeFocused();
});

test("past the goal a partial Remaining reads 'over by at least', with no ≤ beside a minus", async ({ page }) => {
  for (const width of [1440, 1024]) {
    await openToday(page, { fixture: "over", width });
    const remaining = meals(page).locator("tfoot tr.dtt-foot-row").nth(2);
    const kcal = remaining.locator("td.dtt-c-kcal");
    await expect(kcal).toHaveClass(/is-over/);
    await expect(kcal).toHaveText(/^\s*over by at least\s+[\d,]+\s*$/);
    await expect(kcal).not.toContainText(/[≤−]/);
    // Plain words fit their cell: nothing spills into a neighbour or off the table.
    const fit = await remaining.locator("td.dtt-num").evaluateAll((els) =>
      els.map((el) => el.scrollWidth <= el.clientWidth + 1));
    expect(fit.every(Boolean)).toBe(true);
    await expectFits(page);
    // Unknown stays a dash, and an under-goal partial column keeps its at-most mark.
    // Totals stay "at least": the ≥ mark in the wide view, folded into the words in the narrow one.
    expect(await meals(page).locator("tfoot tr.dtt-foot-row").nth(0).locator("td.dtt-c-kcal").innerText()).toMatch(width >= 1280 ? /≥/ : /at least/);
    await expect(page.locator(".dtt-note")).toContainText("≥ and ≤ mean some foods don't report that value.");
  }
});

test("a held D or Delete acts once: key repeat never copies or removes a second food", async ({ page }) => {
  await openToday(page);
  const before = await diaryIds(page);
  await row(page, "Banana").focus();
  // Playwright's second down() for a key still held is a real auto-repeat keydown (event.repeat).
  await page.keyboard.down("d");
  await page.keyboard.down("d");
  await page.keyboard.down("d");
  await page.keyboard.up("d");
  expect(await diaryIds(page)).toHaveLength(before.length + 1);
  const copyId = (await diaryIds(page)).find((id) => !before.includes(id))!;
  await expect(meals(page).locator(`tr[data-entry-id="${copyId}"]`)).toBeFocused();
  await page.keyboard.down("Delete");
  await page.keyboard.down("Delete");
  await page.keyboard.down("Delete");
  await page.keyboard.up("Delete");
  // Exactly the focused copy went; the foods after it were not removed by the repeats.
  expect(await diaryIds(page)).toEqual(before);
});

test("the serving is identified for the container width, and the footer stays easy to scan", async ({ page }) => {
  // Wide container (1024 with the drawer: the .dtt card is ~704 px): Serving is its own column.
  await openToday(page, { width: 1024, fixture: "partial" });
  await expect(meals(page).locator("thead th.dtt-c-serving")).toBeVisible();
  await expect(meals(page).locator("thead th.dtt-c-serving")).toHaveText("Serving");
  await expect(meals(page).locator("thead th.dtt-c-food .dtt-hd-serving")).toBeHidden();
  await expect(row(page, "Banana").locator(".dtt-serving-inline")).toBeHidden();
  const wideServing = (await row(page, "Banana").locator("td.dtt-c-serving").innerText()).trim();
  expect(wideServing).not.toBe("");
  await expect(row(page, "Banana").locator("td.dtt-c-serving")).toBeVisible();
  // Figures sit in their columns and the footer labels carry the coverage percentage.
  const figures = await page.locator("tfoot tr.dtt-foot-row td.dtt-num").evaluateAll((els) =>
    els.map((el) => ({ text: (el as HTMLElement).innerText.trim(), fits: el.scrollWidth <= el.clientWidth + 1 })));
  expect(figures.every((c) => c.fits)).toBe(true);
  // Wide view: a partial total carries its ≥ in the figure, and a partial Remaining its ≤.
  expect(figures[0].text).toMatch(/≥/);
  expect(figures.some((c) => /≤/.test(c.text))).toBe(true);
  await expect(meals(page).locator("tfoot th").first()).toContainText(/% of goal/);
  await expect(page.locator(".dtt-note")).toHaveText("≥ and ≤ mean some foods don't report that value. — means none do.");
  await expectFits(page);

  // Narrow container (768 with the drawer: the .dtt card is ~624 px): Serving folds into the Food cell.
  await openToday(page, { width: 768, fixture: "partial" });
  await expect(meals(page).locator("thead th.dtt-c-food .dtt-hd-serving")).toBeVisible();
  await expect(meals(page).locator("thead th.dtt-c-serving")).toBeHidden();
  // Serving rides inside the Food cell, after the name, and reads the same as the wide column.
  await expect(row(page, "Banana").locator(".dtt-serving-inline")).toBeVisible();
  expect((await row(page, "Banana").locator(".dtt-serving-inline").innerText()).trim()).toBe(wideServing);
  // Footer cells are plain figures that do not run together: no ≥/≤ glued to a number here.
  const cells = await page.locator("tfoot tr.dtt-foot-row td.dtt-num").evaluateAll((els) =>
    els.map((el) => ({ text: (el as HTMLElement).innerText.trim(), fits: el.scrollWidth <= el.clientWidth + 1 })));
  expect(cells.every((c) => c.fits)).toBe(true);
  expect(cells.some((c) => /[≥≤]/.test(c.text))).toBe(false);
  // The partial reading moves to the labels and the shared note.
  const labels = (await page.locator("tfoot th").allInnerTexts()).join(" ");
  expect(labels).toMatch(/Totals\s*partial/);
  expect(labels).toMatch(/Remaining\s*at most/);
  await expect(page.locator(".dtt-note")).toHaveText("≥ and ≤ mean some foods don't report that value. — means none do.");
  await expectFits(page);
});

test("Add food from a meal's Add control still works end to end", async ({ page }) => {
  await openToday(page, { fixture: "empty" });
  await expect(meals(page).locator("tr.dtt-row")).toHaveCount(0);
  const opener = meals(page).getByRole("button", { name: "Add food to Breakfast" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await expect(dialog.locator("[data-result-row]").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(row(page, "Banana")).toBeVisible();
  await expect(opener).toBeFocused();
});

test("an empty day collapses every meal to a 52px slot and the footer shows the full goal", async ({ page }) => {
  await openToday(page, { fixture: "empty", width: 1440 });
  const heights = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("tbody[data-meal] tr.dtt-meal-head")].map((tr) => Math.round(tr.getBoundingClientRect().height)));
  expect(heights).toEqual([52, 52, 52, 52]);
  const tfoot = meals(page).locator("tfoot tr.dtt-foot-row");
  await expect(tfoot.nth(0)).toContainText("Totals");
  // Nothing logged: totals are not made up. They read as unknown, not zero.
  await expect(tfoot.nth(0)).toContainText("—");
  await expect(tfoot.nth(1)).toContainText("Goal");
  await expect(tfoot.nth(2)).toContainText("Remaining");
});

test("the footer states Totals, Goal and Remaining, and partial or unknown values are honest", async ({ page }) => {
  await openToday(page, { fixture: "partial", width: 1440 });
  const foot = meals(page).locator("tfoot");
  const text = async (index: number) => (await foot.locator("tr.dtt-foot-row").nth(index).innerText()).replace(/\s+/g, " ");
  expect(await text(0)).toMatch(/^Totals/);
  expect(await text(1)).toMatch(/^Goal/);
  expect(await text(2)).toMatch(/^Remaining/);
  // The unresolvable row has no values at all: dashes, not zeros.
  const ghost = row(page, "Unknown snack");
  expect((await ghost.locator("td").allInnerTexts()).filter((t) => t.trim() === "—").length).toBeGreaterThanOrEqual(4);
  // The fat total leaves out the bar's unknown fat and the unknown snack: marked, and Remaining is an upper bound.
  expect(await text(0)).toContain("≥");
  expect(await text(2)).toContain("≤");
  await expect(page.locator(".dtt-note")).toHaveText("≥ and ≤ mean some foods don't report that value. — means none do.");
  // Goal is the diary target, the same one the context panel uses.
  const goalKcal = (await text(1)).match(/Goal\s*([\d,]+)/)?.[1];
  expect(goalKcal).toBeTruthy();
  await expect(page.getByRole("complementary", { name: "Today so far" })).toContainText(goalKcal!);
  // The bar's unknown fat is a dash in its own row.
  expect(await row(page, "Mystery bar").locator("td.dtt-c-macro").allInnerTexts()).toEqual(["5", "20", "—"]);
});

test("meals fold and unfold without leaving a hidden row in the tab order", async ({ page }) => {
  await openToday(page);
  const fold = meals(page).locator('tbody[data-meal="breakfast"]').locator("button.dtt-fold");
  await fold.click();
  await expect(row(page, "Rolled oats")).toBeHidden();
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  // The roving stop moved to a visible row.
  expect(await meals(page).locator("tr.dtt-row[tabindex='0']:visible").count()).toBe(1);
  await fold.click();
  await expect(row(page, "Rolled oats")).toBeVisible();
});

test("day completion, drafts, Create food, Quick log and weight entry stay reachable", async ({ page }) => {
  await openToday(page);
  await expect(page.getByRole("button", { name: "Create food" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quick log" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Log weight" })).toBeVisible();
  await page.getByRole("button", { name: "Log weight" }).click();
  await expect(page.getByRole("dialog").or(page.locator(".mike-weight-sheet, [data-testid='weight-sheet']")).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Quick log" }).click();
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Day completion appears once dinner has food, and is reachable by keyboard.
  await expect(page.locator(".day-completion")).toHaveCount(0);
});

test("day completion shows under the table once dinner is logged", async ({ page }) => {
  await openToday(page, { fixture: "dinner" });
  const done = page.getByRole("button", { name: "Mark day complete" });
  await expect(done).toBeVisible();
  await done.focus();
  await expect(done).toBeFocused();
  const [tableBox, doneBox] = await Promise.all([meals(page).boundingBox(), done.boundingBox()]);
  expect(doneBox!.y).toBeGreaterThan(tableBox!.y + tableBox!.height);
});

for (const scheme of ["light", "dark"] as const) {
  for (const width of [768, 1024, 1280, 1440]) {
    test(`populated 35-day fixture fits at ${width}px in ${scheme} mode`, async ({ page }) => {
      await openToday(page, { width, scheme, fixture: "history" });
      await expectFits(page);
      // Opening Add food on top of Today must not introduce overflow either.
      await meals(page).getByRole("button", { name: "Add food to Breakfast" }).click();
      await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
      await expectFits(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Add food" })).toBeHidden();
      // Nothing is clipped inside a row: the name keeps an ellipsis, never the figures.
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("tr.dtt-row td.dtt-num")].filter((td) => td.scrollWidth > td.clientWidth + 1).length);
      expect(clipped).toBe(0);
    });

    test(`the table has no serious or critical axe violations at ${width}px in ${scheme} mode`, async ({ page }) => {
      await openToday(page, { width, scheme, fixture: "partial" });
      // Reveal the inline toolbar and open a menu so those states are scanned too.
      await row(page, "Banana").hover();
      await row(page, "Banana").getByRole("button", { name: "More actions for Banana" }).click();
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    });
  }
}

test("reduced motion removes the table's transitions", async ({ page }) => {
  await openToday(page, { reduced: true });
  await expect(row(page, "Banana").locator(".dtt-inline")).toHaveCSS("transition-duration", "0s");
  await expect(row(page, "Banana").getByRole("button", { name: "More actions for Banana" })).toHaveCSS("transition-duration", "0s");
});

test("a deep link and another day keep the title and selected week day in step", async ({ page }) => {
  await openToday(page, { fixture: "history" });
  // The strip is Monday to Sunday: yesterday is the enabled day before today, or the last day of the previous week on a Monday.
  const enabled = page.locator("button.mike-week-day:not([disabled])");
  if ((await enabled.count()) < 2) await page.getByRole("button", { name: "Previous week" }).click();
  await enabled.nth((await enabled.count()) - (new Date().getDay() === 1 ? 1 : 2)).click();
  await expect(page.locator(".mike-today-title").first()).toContainText("Yesterday");
  await expect(page.locator(".mike-week-day.is-selected")).toHaveCount(1);
  await expect(row(page, "Rolled oats")).toBeVisible();
  await expect(row(page, "Banana")).toHaveCount(0);
  await expectFits(page);
});

test("the phone Today is untouched below 768px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, "day");
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toHaveCount(0);
  await expect(page.locator(".dtt")).toHaveCount(0);
  await expect(page.getByTestId("today-screen")).toBeVisible();
});

/* M2-R5-IPAD · native iPad (WKWebView, coarse pointer): the top safe-area inset is
 *  honoured by every column of the shell, and a meal header never truncates. */

async function openTouchToday(browser: Browser, baseURL: string | undefined, width: number, height: number, safeTop?: number) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, baseURL });
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openToday(page, { width, height });
  // `--mike-safe-top` is the testable stand-in for env(safe-area-inset-top) (app.css --safe-top).
  if (safeTop != null) await page.evaluate((px) => document.documentElement.style.setProperty("--mike-safe-top", `${px}px`), safeTop);
  return { page, context };
}

for (const [width, height] of [[1376, 1032], [1280, 800]] as const) {
  test(`R5-IPAD: nothing in the shell sits under the status bar at ${width}px with a 24px top inset`, async ({ browser, baseURL }) => {
    const { page, context } = await openTouchToday(browser, baseURL, width, height, 24);
    const tops = await page.evaluate(() => {
      const top = (el: Element | null) => (el ? Math.round(el.getBoundingClientRect().top * 10) / 10 : null);
      return {
        date: top(document.querySelector(".dtt-date")),
        rail: top(document.querySelector(".desktop-rail .app-header")),
        panel: top(document.querySelector(".desktop-panel .desktop-summary-heading")),
      };
    });
    expect(tops.date, "date line").toBeGreaterThanOrEqual(24);
    expect(tops.rail, "rail header").toBeGreaterThanOrEqual(24);
    expect(tops.panel, "context panel heading").toBeGreaterThanOrEqual(24);
    await context.close();
  });
}

test("R5-IPAD: the tablet drawer's close button and heading clear a 24px top inset", async ({ browser, baseURL }) => {
  const { page, context } = await openTouchToday(browser, baseURL, 1032, 1376, 24);
  await page.locator(".tablet-context-toggle").click();
  await expect(page.locator(".desktop-shell")).toHaveAttribute("data-context-open", "true");
  await page.waitForTimeout(300);
  const tops = await page.evaluate(() => ({
    close: document.querySelector(".tablet-context-close")!.getBoundingClientRect().top,
    heading: document.querySelector(".desktop-panel .desktop-summary-heading")!.getBoundingClientRect().top,
    toggle: document.querySelector(".tablet-context-toggle")!.getBoundingClientRect().top,
  }));
  expect(tops.close, "drawer close").toBeGreaterThanOrEqual(24);
  expect(tops.heading, "drawer heading").toBeGreaterThanOrEqual(24);
  expect(tops.toggle, "drawer toggle").toBeGreaterThanOrEqual(24);
  await context.close();
});

test("R5-IPAD: without an inset (the web) the date line keeps its position", async ({ page }) => {
  await openToday(page, { width: 1376, height: 1032 });
  const top = await page.evaluate(() => document.querySelector(".dtt-date")!.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(8);
  expect(top).toBeLessThan(40);
});

for (const [width, height, coarse] of [[1376, 1032, true], [1280, 800, true], [1440, 900, false], [1376, 1032, false], [1024, 768, true], [1280, 800, false]] as const) {
  test(`R5-IPAD: meal headers show in full at ${width}px (${coarse ? "touch" : "mouse"})`, async ({ browser, baseURL, page: mousePage }) => {
    let page: Page = mousePage;
    let context: Awaited<ReturnType<Browser["newContext"]>> | null = null;
    if (coarse) ({ page, context } = await openTouchToday(browser, baseURL, width, height));
    else await openToday(page, { width, height, fixture: "dinner" });
    const heads = await page.evaluate(() => {
      const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
      return [...document.querySelectorAll<HTMLElement>("tbody.dtt-meal:not(.is-empty) tr.dtt-meal-head")].map((tr) => {
        // Each text must sit inside its own table cell (the share is in the name cell, or under the kcal when narrow).
        const bounds = (el: HTMLElement) => ({ ok: el.scrollWidth <= el.clientWidth, within: el.getBoundingClientRect().right <= el.closest("th, td")!.getBoundingClientRect().right + 0.5, ellipsis: getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth });
        const title = tr.querySelector<HTMLElement>(".dtt-meal-title")!;
        const pct = [...tr.querySelectorAll<HTMLElement>(".dtt-meal-pct, .dtt-pct-sub")].find(visible);
        return {
          meal: title.textContent,
          title: bounds(title),
          pct: pct ? { text: pct.textContent?.trim(), ...bounds(pct) } : null,
          height: Math.round(tr.getBoundingClientRect().height),
        };
      });
    });
    expect(heads.length).toBeGreaterThan(0);
    for (const head of heads) {
      expect(head.title.ok && head.title.within, `${head.meal} title`).toBe(true);
      expect(head.pct, `${head.meal} share of goal is shown`).not.toBeNull();
      expect(head.pct!.text, `${head.meal} share text`).toMatch(/^≥?\d+%( of goal)?$/);
      expect(head.pct!.ok && head.pct!.within && !head.pct!.ellipsis, `${head.meal} ${head.pct!.text} fully visible`).toBe(true);
    }
    // Wide layout names the goal in full, on one line or under the meal name.
    if (width >= 1376) for (const head of heads) expect(head.pct!.text).toMatch(/% of goal$/);
    await context?.close();
  });
}
