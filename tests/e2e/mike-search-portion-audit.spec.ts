import { expect, test, type Locator, type Page } from "@playwright/test";
import { formatShort, todayKey } from "../../src/lib/dates";

/* Focused regression cover for the search / portion simulator-audit findings.
 * Touch is driven with CDP touch events (the same technique as the page-swipe
 * spec) so a single tap is a real touch gesture, not a synthesised click. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function clearDiary(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId("fm-do-this-later").click();
}

async function tapOnce(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("tap target is not visible");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await client.detach();
  }
}

async function setLargeText(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
  });
}

async function raiseKeyboard(page: Page, height: number) {
  await page.evaluate((h) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: h, configurable: true });
    viewport.dispatchEvent(new Event("resize"));
  }, height);
}

async function openOatsPortion(page: Page) {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("oats");
  await page
    .locator(".food-search-results .food-row")
    .filter({ hasText: "Rolled oats, dry" })
    .first()
    .click();
  await expect(page.getByText("How much did you have?")).toBeVisible();
}

test("one touch tap chooses a result even when its click is swallowed by the keyboard", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  const search = page.getByLabel("Search foods");
  await search.fill("oats");
  const row = page
    .locator(".food-search-results .food-row")
    .filter({ hasText: "Rolled oats, dry" })
    .first();

  // Reproduce the iOS keyboard quirk: the first tap blurs the focused field
  // and the browser never delivers the click to the row. Choosing must still
  // happen on that single touch tap, without a timer or a second tap.
  await row.evaluate((el) => {
    el.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, once: true });
  });
  await search.focus();
  await tapOnce(page, row);
  await expect(page.getByText("How much did you have?")).toBeVisible();
});

test("onboarding search leaves the first result above the keyboard", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("bloom:launch-intro:v1", "1"));
  await page.goto("/");
  await page.getByTestId("fm-log-a-meal").click();
  await page.getByRole("radio", { name: "Snacks" }).click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByRole("button", { name: "Add a food", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");

  const keyboardTop = 478;
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: height });
    viewport.dispatchEvent(new Event("resize"));
  }, keyboardTop);

  const banana = page.getByRole("button", { name: /^Banana USDA/ });
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  const box = (await banana.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(keyboardTop);
  await banana.tap();
  await expect(page.getByText("How much did you have?")).toBeVisible();
});

test("the first-meal portion action is visible before the vitamin and mineral breakdown", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Log a meal", exact: true }).click();
  await page.getByRole("radio", { name: "Lunch", exact: true }).click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByTestId("fm-add-another-food").click();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await expect(page.getByRole("button", { name: "Add to lunch" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("region", { name: "Vitamins and minerals for this portion" })).toContainText("Vitamin C");
});

test("known energy is labelled kcal / 100 g visually and for assistive technology", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("oats");
  const row = page
    .locator(".food-search-results .food-row")
    .filter({ hasText: "Rolled oats, dry" })
    .first();
  await expect(row).toContainText(/kcal \/ .*100 g/);
  await expect(page.getByRole("button", { name: /Rolled oats, dry.*kcal per 100 g/ })).toBeVisible();
});

test("a custom food with unknown energy is shown as a dash, never as measured kcal", async ({ page }) => {
  await clearDiary(page);
  await page.evaluate(() => {
    localStorage.setItem(
      "mike:auth-session:v1",
      JSON.stringify({
        accessToken: "test-token",
        refreshToken: "test-refresh",
        expiresAt: Date.now() + 3_600_000,
        user: { id: "user-1", email: "tester@example.com" },
      }),
    );
  });
  await page.reload();
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByRole("button", { name: "Create a custom food" }).click();
  await page.getByLabel("Food name").fill("Mystery drink");
  await page.getByLabel("Serving amount").fill("250");
  await page.getByRole("button", { name: "Save custom food" }).click();
  await page.getByLabel("Search foods").fill("Mystery drink");
  const row = page.locator(".food-search-results .food-row").first();
  await expect(row).toContainText("—");
  await expect(row).not.toContainText("kcal");
});

test("portions over 10 kg are rejected in grams and servings and never reach scaling", async ({ page }) => {
  await openOatsPortion(page);
  const energy = page.locator(".portion-row", { hasText: "Energy" }).locator(".portion-value");

  const amount = page.getByLabel("Amount (g)");
  const add = page.getByRole("button", { name: "Add to breakfast" });
  await amount.fill("99999");
  await expect(page.getByText(/10 kg/)).toBeVisible();
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(amount).toHaveAttribute("aria-describedby", /.+-err/);
  await expect(add).toBeDisabled();
  await expect(energy).toHaveText("—");
  // Even a forced event cannot commit an amount the inline error describes.
  await add.dispatchEvent("click");
  // Still on the editor: nothing was saved or silently clamped.
  await expect(page.getByText("How much did you have?")).toBeVisible();

  const grams = page.getByRole("radio", { name: "Grams" });
  expect((await grams.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await grams.focus();
  await grams.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Servings" })).toBeFocused();
  await expect(page.getByRole("radio", { name: "Servings" })).toBeChecked();
  await page.getByLabel("Number of servings").fill("9999");
  await expect(page.getByText(/10 kg/)).toBeVisible();
  await expect(energy).toHaveText("—");

  // Zero is invalid for the same reason: the commit stays disabled.
  await grams.click();
  await amount.fill("0");
  await expect(page.getByText("Enter an amount greater than 0.")).toBeVisible();
  await expect(add).toBeDisabled();

  // The boundary itself stays usable: exactly 10 kg is plausible enough.
  await amount.fill("10000");
  await expect(page.getByText(/10 kg/)).toHaveCount(0);
  await expect(energy).not.toHaveText("—");
  await expect(add).toBeEnabled();
});

test("editing a stored entry uses Save changes, keeps its meal and keeps Remove entry", async ({ page }) => {
  await openOatsPortion(page);
  await page.getByLabel("Amount (g)").fill("40");
  await page.getByLabel("Meal").selectOption("lunch");
  await page.getByRole("button", { name: "Add to lunch" }).click();

  await page.locator(".mike-food-row").first().click();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Meal: Lunch" })).toHaveValue("lunch");
  await expect(page.getByRole("combobox", { name: /Serving:.*40 g/ })).toBeVisible();
  const close = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())!;
  expect(close.width).toBeGreaterThanOrEqual(44);
  expect(close.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("button", { name: "Remove entry" })).toBeVisible();
  await page.getByLabel("Amount (g)").fill("80");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const discard = page.getByRole("alertdialog", { name: "Discard your changes?" });
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByLabel("Amount (g)")).toHaveValue("80");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await discard.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.locator(".mike-food-row").first()).toHaveText(/40 g/);
  await page.locator(".mike-food-row").first().click();

  await page.getByRole("button", { name: "Save changes" }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}"));
  expect(saved.diary).toHaveLength(1);
  expect(saved.diary[0].grams).toBe(40);
  expect(saved.diary[0].meal).toBe("lunch");
});

test("the portion keypad leaves the preview free of the tab dock", async ({ page }) => {
  await openOatsPortion(page);
  await page.getByLabel("Amount (g)").focus();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: 478 });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeHidden();
  await expect(page.getByText("FOR YOUR PORTION")).toBeVisible();
});

test("an invalid amount and its complete error stay above the keyboard", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();

  const amount = page.getByLabel("Amount (g)");
  await amount.fill("0");
  await amount.focus();
  const keyboardTop = 478;
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: height });
    viewport.dispatchEvent(new Event("resize"));
  }, keyboardTop);

  await expect(page.locator("html")).toHaveClass(/kb-open/);
  const error = page.getByText("Enter an amount greater than 0.");
  await expect(error).toBeVisible();
  const amountBox = (await amount.boundingBox())!;
  const errorBox = (await error.boundingBox())!;
  expect(Math.max(amountBox.y + amountBox.height, errorBox.y + errorBox.height)).toBeLessThanOrEqual(keyboardTop);
  // The one commit keeps its disabled state, but — like the dock — it is
  // removed from the editing area while the keyboard covers the viewport.
  const commit = page.locator(".portion-commit-lane button");
  await expect(commit).toBeHidden();
  await expect(commit).toBeDisabled();
});

/* R7: the error can appear only AFTER the keyboard has risen. The field is
 * already parked at the bottom of the visible band, so the new message would
 * fall behind the native accessory bar without a second, targeted reveal. */
test("a late inline error is revealed with the focused amount above the keyboard", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();

  const amount = page.getByLabel("Amount (g)");
  await amount.focus();
  const keyboardTop = 300;
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: height, configurable: true });
    viewport.dispatchEvent(new Event("resize"));
  }, keyboardTop);
  await expect(page.locator("html")).toHaveClass(/kb-open/);

  // The amount is valid when the keypad rises, so the keyboard handler alone
  // has already put it at the lower edge of the visible band.
  const parkedBottom = (await amount.boundingBox())!.y + (await amount.boundingBox())!.height;
  expect(parkedBottom).toBeGreaterThan(keyboardTop - 60);

  // Cause the error while the keyboard is up. No manual scroll follows.
  await amount.fill("0");
  const error = page.getByText("Enter an amount greater than 0.");
  await expect(error).toBeVisible();
  await expect(error).toBeInViewport({ ratio: 1 });
  const amountBox = (await amount.boundingBox())!;
  const errorBox = (await error.boundingBox())!;
  expect(amountBox.y).toBeGreaterThanOrEqual(0);
  expect(errorBox.y + errorBox.height).toBeLessThanOrEqual(keyboardTop);
  // The description stays associated with the focused amount.
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(amount).toHaveAttribute("aria-describedby", /.+-err/);
  const commit = page.locator(".portion-commit-lane button");
  await expect(commit).toBeHidden();
  await expect(commit).toBeDisabled();
});

test("an existing stored amount over 10 kg is flagged on open, with no stale value", async ({ page }) => {
  await clearDiary(page);
  await page.evaluate(() => {
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "bad-entry", date, foodId: "usda-173904", grams: 99999,
        name: "Rolled oats, dry", meal: "breakfast", addedAt: Date.now(),
      }],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
    }));
  });
  await page.reload();
  // A diary with data skips the first-run flow, so the saved row is on screen.
  await page.locator(".mike-food-row").first().click();

  await expect(page.getByLabel("Amount (g)")).toHaveValue("99999");
  await expect(page.getByText(/10 kg/)).toBeVisible();
  await expect(page.locator(".portion-row", { hasText: "Energy" }).locator(".portion-value")).toHaveText("—");
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
});

/* Round 8 · the global Add food route, accessibility text sizes, and the
 * native accessory boundary. The dock must clear while a software keyboard
 * is up, the whole input + error group must stay readable without a pan, and
 * the dock returns when the keypad closes. */

test("global Add food names the effective meal and day and hands that meal to the editor", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  await expect(page.getByTestId("search-destination")).toHaveText(`Log to Breakfast · ${formatShort(todayKey())}`);
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await expect(page.getByText(`Logging to ${formatShort(todayKey())}`, { exact: true })).toBeVisible();
  // The same effective meal arrives editable in Portion.
  await expect(page.getByRole("combobox", { name: "Meal: Breakfast" })).toHaveValue("breakfast");
});

test("accessibility text gives search the whole row and names the barcode action below", async ({ page }) => {
  await setLargeText(page);
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();

  const search = page.getByLabel("Search foods");
  await expect(search).toBeVisible();
  await expect(search).toHaveAttribute("placeholder", "Search foods");
  const fieldBox = (await page.locator(".search-field").boundingBox())!;
  const inputBox = (await search.boundingBox())!;
  expect(inputBox.width).toBeGreaterThanOrEqual(fieldBox.width - 2);

  const barcode = page.getByRole("button", { name: "Scan barcode" });
  const barcodeBox = (await barcode.boundingBox())!;
  expect(barcodeBox.height).toBeGreaterThanOrEqual(44);
  expect(barcodeBox.width).toBeGreaterThanOrEqual(44);
  await expect(barcode.locator("svg")).toBeVisible();

  // Clear reserves room only when there is something to clear.
  await expect(page.locator(".search-clear")).toHaveCount(0);
  await search.fill("banana");
  expect(await page.locator(".search-field").getAttribute("class")).toContain("has-clear");
  await expect(page.locator(".search-clear")).toBeVisible();
});

test("accessibility portion stacks its fields and keeps the full serving and error above the keypad", async ({ page }) => {
  await setLargeText(page);
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();

  await page.getByRole("radio", { name: "Servings" }).click();
  const serving = page.getByRole("combobox", { name: /^Serving:/ });
  const servingValue = await serving.locator("option:checked").textContent();
  expect(servingValue).toMatch(/^\d+.*\(\d+ g\)$/);

  const amount = page.getByLabel("Number of servings");
  const amountBox = (await amount.boundingBox())!;
  const servingBox = (await serving.boundingBox())!;
  const mealBox = (await page.getByRole("combobox", { name: "Meal: Breakfast" }).boundingBox())!;
  expect(servingBox.y).toBeGreaterThanOrEqual(amountBox.y + amountBox.height);
  expect(mealBox.y).toBeGreaterThanOrEqual(servingBox.y + servingBox.height);

  // Enter zero only AFTER the keypad is up: the late error must be revealed
  // together with its field, without a manual pan.
  await amount.focus();
  const keyboardTop = 478;
  await raiseKeyboard(page, keyboardTop);
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeHidden();
  await amount.fill("0");
  const error = page.getByText("Enter an amount greater than 0.");
  await expect(error).toBeVisible();
  const amountBox2 = (await amount.boundingBox())!;
  const errorBox = (await error.boundingBox())!;
  expect(Math.max(amountBox2.y + amountBox2.height, errorBox.y + errorBox.height)).toBeLessThanOrEqual(keyboardTop);
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  const commit = page.locator(".portion-commit-lane button");
  await expect(commit).toBeHidden();
  await expect(commit).toBeDisabled();
});

test("accessibility search and portion also stack inside the walkthrough", async ({ page }) => {
  await setLargeText(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("bloom:launch-intro:v1", "1"));
  await page.goto("/");
  await page.getByTestId("fm-log-a-meal").click();
  await page.getByRole("radio", { name: "Snacks" }).click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByRole("button", { name: "Add a food", exact: true }).click();

  const fieldBox = (await page.locator(".search-field").boundingBox())!;
  const barcodeBox = (await page.getByRole("button", { name: "Scan barcode" }).boundingBox())!;
  expect(barcodeBox.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height - 1);
  expect(barcodeBox.height).toBeGreaterThanOrEqual(44);

  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await page.getByRole("radio", { name: "Servings" }).click();
  const amount = page.getByLabel("Number of servings");
  const serving = page.getByRole("combobox", { name: /^Serving:/ });
  const amountBox = (await amount.boundingBox())!;
  const servingBox = (await serving.boundingBox())!;
  expect(servingBox.y).toBeGreaterThanOrEqual(amountBox.y + amountBox.height);
});

test("the dock clears for the keypad and returns when focus and keyboard close", async ({ page }) => {
  await openOatsPortion(page);
  const amount = page.getByLabel("Amount (g)");
  await amount.focus();
  await raiseKeyboard(page, 478);
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeHidden();

  // Done on the native accessory bar: no editable field holds focus and the
  // visual viewport returns to full height. Both signals restore the dock.
  await amount.evaluate((el) => (el as HTMLInputElement).blur());
  await raiseKeyboard(page, 844);
  await expect(page.locator("html")).not.toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeVisible();
});

test("R8 addendum: the dock and allocated commit clear the editing area with the keyboard and return after Done", async ({ page }) => {
  await openOatsPortion(page);
  // Let the route transform finish before reading footer geometry.
  await page.waitForTimeout(350);
  const lane = page.getByTestId("portion-commit-lane");
  const commit = page.getByRole("button", { name: "Add to breakfast" });
  const commitDom = page.locator(".portion-commit-lane button");
  const resting = (await commit.boundingBox())!;
  expect(resting.y + resting.height).toBeLessThan(844);

  await page.getByLabel("Amount (g)").focus();
  await raiseKeyboard(page, 478);
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  // The allocated footer lives inside .phone-bottom, so the dock AND the one
  // commit leave the editing area together. The control stays mounted and
  // keeps its enabled state — it never jumps to a second button.
  await expect(page.locator(".phone-bottom")).toBeHidden();
  await expect(commitDom).toBeHidden();
  await expect(commitDom).toBeEnabled();
  const hit = await page.evaluate(() => document.elementFromPoint(20, 470)?.tagName ?? "");
  expect(hit).not.toBe("BUTTON");

  await page.getByLabel("Amount (g)").evaluate((el) => (el as HTMLInputElement).blur());
  await raiseKeyboard(page, 844);
  await expect(page.locator("html")).not.toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeVisible();
  const returned = (await commit.boundingBox())!;
  expect(Math.abs(returned.y - resting.y)).toBeLessThan(2);
  await expect(lane).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Round 8 · focused results and the native keyboard transition         */
/* ------------------------------------------------------------------ */

/** Focus a query with a synthetic keyboard covering the lower band. */
async function typeWithKeyboard(page: Page, query: string, keyboardTop = 478) {
  await page.getByLabel("Search foods").fill(query);
  await raiseKeyboard(page, keyboardTop);
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator("html")).toHaveClass(/mike-search-focused/);
}

test("focused search compacts the chrome and keeps one complete result above the accessory bar", async ({ page }) => {
  await setLargeText(page);
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();

  const keyboardTop = 478;
  await typeWithKeyboard(page, "banana", keyboardTop);

  // The heading, exit, destination, query, clear and first result stay; the
  // scanner, filters and secondary custom action do not.
  await expect(page.getByRole("heading", { name: "Add food", exact: true })).toBeVisible();
  await expect(page.getByTestId("search-destination")).toBeVisible();
  await expect(page.getByLabel("Search foods")).toHaveValue("banana");
  await expect(page.getByRole("button", { name: "Clear search" })).toBeVisible();
  await expect(page.locator(".barcode-open")).toBeHidden();
  await expect(page.locator(".chip-row")).toBeHidden();
  await expect(page.getByRole("button", { name: "Create a custom food" })).toHaveCount(0);

  const first = page.locator("[data-mike-focus-result]");
  await expect(first).toContainText("Banana");
  await expect(first).toContainText("USDA · SR Legacy");
  await expect(first).toContainText(/89\s*kcal/);
  // Hit-test geometry is confirmed BEFORE any tap: Playwright's action
  // auto-scroll must not be what brings the row into view.
  const box = (await first.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(keyboardTop);
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest("[data-result-row]")?.getAttribute("data-result-row") ?? "";
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(hit).toBeTruthy();

  // The rest of the list is still in the SAME scroll region (not a second
  // scroller), so it can be reached by an ordinary touch scroll.
  const rows = page.locator(".food-search-results .food-row");
  expect(await rows.count()).toBeGreaterThan(1);
  expect(await page.locator(".scroll-viewport .food-search-results").count()).toBe(1);

  // Done restores filters and custom-food without losing the query; the barcode
  // trigger stays removed while query text is present and returns once cleared.
  await page.getByLabel("Search foods").evaluate((el) => (el as HTMLInputElement).blur());
  await raiseKeyboard(page, 844);
  await expect(page.locator("html")).not.toHaveClass(/kb-open/);
  await expect(page.locator(".barcode-open")).toHaveCount(0);
  await expect(page.locator(".chip-row")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create a custom food" })).toBeVisible();
  await expect(page.getByLabel("Search foods")).toHaveValue("banana");
});

test("clearing the query restores the controls while the keyboard is still up", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  await typeWithKeyboard(page, "banana");
  await expect(page.locator(".barcode-open")).toBeHidden();

  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator("html")).not.toHaveClass(/mike-search-focused/);
  await expect(page.locator(".barcode-open")).toBeVisible();
  await expect(page.locator(".chip-row")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create a custom food" })).toBeVisible();
});

test("a no-match status stays above the keyboard and its alternatives return on dismissal", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  await typeWithKeyboard(page, "zzzznope");
  const status = page.getByText("No foods match this search.");
  await expect(status).toBeVisible();
  expect((await status.boundingBox())!.y).toBeLessThan(478);
  await expect(page.getByRole("button", { name: "Create a custom food" })).toHaveCount(0);

  await page.getByLabel("Search foods").evaluate((el) => (el as HTMLInputElement).blur());
  await raiseKeyboard(page, 844);
  await expect(page.getByRole("button", { name: "Create a custom food" })).toBeVisible();
});

test("a single physical tap opens only the touched row when the click is retargeted", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  await typeWithKeyboard(page, "banana");

  // Touch Banana, then deliver the synthesized click on the adjacent row —
  // the exact reflow/tap-through reported on the panned iPhone 17.
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-result-row]"));
    const banana = rows.find((row) => row.textContent?.includes("Banana"))!;
    const neighbour = rows.find((row) => row !== banana)!;
    const rect = banana.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    banana.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, pointerId: 7, pointerType: "touch", clientX: x, clientY: y,
    }));
    document.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true, pointerId: 7, pointerType: "touch", clientX: x, clientY: y,
    }));
    neighbour.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  await expect(page.getByTestId("portion")).toHaveText("Banana");
  // The native click can arrive after the search screen has unmounted.
  const lateClick = await page.getByRole("button", { name: "Close", exact: true }).evaluate((button) =>
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }))
  );
  expect(lateClick).toBe(false);
  await expect(page.getByTestId("portion")).toHaveText("Banana");
  // Done first: the commit lane deliberately retreats while the keyboard is
  // up, so it must be dismissed before using the ordinary commit control.
  await raiseKeyboard(page, 844);
  await expect(page.locator("html")).not.toHaveClass(/kb-open/);
  // Exactly one transition: the draft/entry carries one food, not two.
  await page.getByRole("button", { name: "Add to breakfast" }).click();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}"));
  expect(stored.diary).toHaveLength(1);
  expect(stored.diary[0].name).toBe("Banana");
});

test("dragging across result rows does not select one", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  await typeWithKeyboard(page, "banana");
  const row = page.locator("[data-mike-focus-result]");
  const box = (await row.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 60 }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await client.detach();
  }
  await expect(page.getByLabel("Search foods")).toHaveValue("banana");
  await expect(page.getByTestId("portion")).toHaveCount(0);
});

test("initial keypad focus keeps label and amount up, even when a late pan follows", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();

  const amount = page.getByLabel("Amount (g)");
  const label = page.locator(".amount-grid label.field-label").first();
  await expect(label).toHaveText("Amount (g)");
  await amount.focus();
  await raiseKeyboard(page, 478);
  await expect(page.locator("html")).toHaveClass(/kb-open/);

  const visible = async () => {
    const amountBox = (await amount.boundingBox())!;
    const labelBox = (await label.boundingBox())!;
    expect(labelBox.y).toBeGreaterThanOrEqual(0);
    expect(Math.max(amountBox.y + amountBox.height, labelBox.y + labelBox.height)).toBeLessThanOrEqual(478);
  };
  await visible();

  // A pan/resize delivered out of order after focus must not strand the
  // editor above the header band. Both rects stay in one coordinate system.
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { value: 398, configurable: true });
    Object.defineProperty(vv, "offsetTop", { value: 80, configurable: true });
    vv.dispatchEvent(new Event("scroll"));
    vv.dispatchEvent(new Event("resize"));
  });
  await visible();
  // Focus, caret and selection were never moved to another control.
  await expect(amount).toBeFocused();
});

/* ------------------------------------------------------------------ */
/* Round 9 · converged viewport heights and the native keyboard signal */
/* ------------------------------------------------------------------ */

test("R9: converged layout/visual heights keep the keypad state and reveal a late error", async ({ page }) => {
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();

  const amount = page.getByLabel("Amount (g)");
  await amount.focus();
  const keyboardTop = 538;
  // Reproduce the frozen capture: WebKit has already shortened AND panned the
  // viewport, so the layout and visual heights converge. The old height-delta
  // predicate reports the keyboard closed even though it covers the band.
  await page.evaluate((height) => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { value: height, configurable: true });
    Object.defineProperty(vv, "offsetTop", { value: 0, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
    (window as unknown as { __mikeKeyboardVisible: boolean }).__mikeKeyboardVisible = true;
    window.dispatchEvent(new CustomEvent("mike:keyboard", { detail: { visible: true } }));
  }, keyboardTop);

  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeHidden();
  const commit = page.locator(".portion-commit-lane button");
  await expect(commit).toBeHidden();
  await expect(commit).toBeEnabled();

  // The error arrives after the keypad rose: it must be revealed whole, with
  // its label and value, above the accessory bar, without a manual pan.
  await amount.fill("0");
  const error = page.getByText("Enter an amount greater than 0.");
  await expect(error).toBeVisible();
  const label = page.locator(".amount-grid label.field-label").first();
  const labelBox = (await label.boundingBox())!;
  const amountBox = (await amount.boundingBox())!;
  const errorBox = (await error.boundingBox())!;
  expect(labelBox.y).toBeGreaterThanOrEqual(0);
  expect(Math.max(amountBox.y + amountBox.height, errorBox.y + errorBox.height)).toBeLessThanOrEqual(keyboardTop);
  await expect(amount).toBeFocused();
  await expect(amount).toHaveAttribute("aria-invalid", "true");

  // Done on the native accessory bar: the lifecycle signal returns and the
  // dock plus the single commit come back with their original enabled state.
  await amount.evaluate((el) => (el as HTMLInputElement).blur());
  await page.evaluate(() => {
    (window as unknown as { __mikeKeyboardVisible: boolean }).__mikeKeyboardVisible = false;
    window.dispatchEvent(new CustomEvent("mike:keyboard", { detail: { visible: false } }));
  });
  await expect(page.locator("html")).not.toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeVisible();
  await expect(commit).toBeVisible();
  await expect(commit).toBeDisabled();
  await expect(error).toBeVisible();
});

test("R9: a hardware keyboard never clears the dock or the commit lane", async ({ page }) => {
  await openOatsPortion(page);
  await page.getByLabel("Amount (g)").focus();
  // A hardware keyboard raises the focus but no local software keyboard: the
  // visual band stays at its resting height and the native flag is false.
  await page.evaluate(() => {
    (window as unknown as { __mikeKeyboardVisible: boolean }).__mikeKeyboardVisible = false;
    window.dispatchEvent(new CustomEvent("mike:keyboard", { detail: { visible: false } }));
  });
  await expect(page.locator("html")).not.toHaveClass(/kb-open/);
  await expect(page.locator(".phone-bottom")).toBeVisible();
  await expect(page.locator(".portion-commit-lane button")).toBeVisible();
});

test("R9: the browser keeps its resting keyboard baseline while the viewport pans", async ({ page }) => {
  await openOatsPortion(page);
  await page.getByLabel("Amount (g)").focus();

  for (const innerHeight of [650, 420]) {
    await page.evaluate((height) => {
      const viewport = window.visualViewport!;
      Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
      Object.defineProperty(viewport, "height", { value: 420, configurable: true });
      Object.defineProperty(viewport, "offsetTop", { value: 80, configurable: true });
      viewport.dispatchEvent(new Event("resize"));
    }, innerHeight);

    await expect(page.locator("html")).toHaveClass(/kb-open/);
    await expect(page.locator(".phone-bottom")).toBeHidden();
  }
});
