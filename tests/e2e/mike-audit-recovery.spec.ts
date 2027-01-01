import { expect, test, type Locator, type Page } from "@playwright/test";

/* Round 7 recovery · the five editable Figma states (149:510, 149:541,
 * 149:601, 149:658, 149:710). Every flow runs against the real app with the
 * first-meal walkthrough already finished so only ordinary logging is under
 * test. No screenshots or external artifacts are written. */

/** "Wed, Dec 30". Written out here: src/lib/dates pulls in Vite-only code that Playwright cannot load. */
const formatShort = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

const PHONE = { width: 390, height: 844 };
const OATS = "usda-173904";
const BANANA = "usda-173944";

function finishedFirstMeal() {
  return {
    onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
    draft: null,
    receipt: null,
  };
}

async function clearStorage(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

async function seed(page: Page, payload: Record<string, unknown>) {
  const today = await dateKey(page, 0);
  await page.evaluate(([p, key]) => {
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        ...p,
      }),
    );
    // The Streak commitment sheet opens once per day on the first save that grows the
    // streak, and it covers the Diary. Mark today as already committed: that sheet is
    // not part of these flows.
    window.localStorage.setItem("mike:streak-committed-date:v1", key);
  }, [payload, today] as const);
  await page.reload();
}

/** × on a food picked in the search closes its sheet and leaves the search open; × there goes back to Today. */
async function closePortionThenSearch(page: Page) {
  const sheet = page.getByTestId("search-portion-sheet");
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByLabel("Search foods")).toBeVisible();
  await page.getByRole("dialog", { name: "Add food", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
}

async function dateKey(page: Page, offset: number): Promise<string> {
  return page.evaluate((days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }, offset);
}

/* Clicks on notice, list and dialog controls. The helper waits until the control's own
 * ancestors have finished their non-looping entrance animations, then checks that the
 * control is the topmost element at its centre. Only after that is it clicked, with a
 * normal Playwright click (no `force`), so a real overlap still fails the test. Endless
 * decorative animations (the Mike wordmark walk) are skipped: they do not move these
 * controls. */
async function clickTopmost(target: Locator) {
  // While the log motion plays, the Undo stack is opacity 0 and pointer-events none
  // (log-ring-motion.css), so it cannot be used until the motion has ended.
  await expect(target.page().locator(".phone-shell")).not.toHaveAttribute("data-log-motion", "true");
  await expect(target).toBeVisible();
  // Let the entrance animations of the target and its ancestors finish first, so the
  // hit test sees the settled position. Endless animations are skipped.
  await target.scrollIntoViewIfNeeded();
  await target.evaluate(async (el) => {
    const pending: Promise<unknown>[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      for (const a of n.getAnimations()) {
        if (a.effect?.getComputedTiming().iterations !== Infinity) pending.push(a.finished.catch(() => undefined));
      }
    }
    await Promise.all(pending);
  });
  const topmost = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  expect(topmost).toBe(true);
  await target.click();
}

async function stored(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}"));
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
  // A controlled, one-shot write failure. Setting the flag just before an
  // action makes that action's next bloom:v1 write fail; the flag clears
  // itself so a retry writes normally.
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    const flags = window as unknown as { __failFoodLogWrite?: boolean };
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "bloom:v1" && flags.__failFoodLogWrite) {
        flags.__failFoodLogWrite = false;
        throw new Error("Injected storage failure");
      }
      return original.call(this, key, value);
    };
  });
});

async function failNextWrite(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __failFoodLogWrite: boolean }).__failFoodLogWrite = true;
  });
}

/* 149:510 · dirty search safe exit */
// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: a dirty search offers Keep editing / Save for later / Discard", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });
  const today = await dateKey(page, 0);

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");

  await page.getByRole("button", { name: "Close" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Leave this search?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Save your search to pick up here later.");
  const keep = dialog.getByTestId("foodlog-keep-editing");
  await expect(keep).toBeFocused();
  // Target size is the layout box. boundingBox() includes the dialog's pop-in
  // transform, which is still scaled while it plays, so read offsetHeight instead.
  expect(await keep.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);

  // Keep editing is primary and returns to the same input.
  await keep.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Search foods")).toHaveValue("banana");

  // Escape follows the same safe path.
  await page.getByRole("button", { name: "Close" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Search foods")).toHaveValue("banana");

  // Save for later closes only after the durable checkpoint.
  await page.getByRole("button", { name: "Close" }).click();
  await dialog.getByTestId("foodlog-save-later").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Search foods")).toHaveCount(0);
  await expect(page.getByTestId("foodlog-resume")).toBeVisible();
  await expect(page.getByTestId("foodlog-resume-status")).toContainText("banana");
  const saved = await stored(page);
  expect(saved.foodLogDraft.query).toBe("banana");
  expect(saved.foodLogDraft.date).toBe(today);
  expect(saved.foodLogDraft.quickLog).toBe(false);
  expect(saved.diary).toHaveLength(0);
});

/* 149:601 · Diary resume card, including a past-day Quick Log destination */
// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: cold resume keeps the search query, past day and Quick Log source", async ({ page }) => {
  await clearStorage(page);
  const yesterday = await dateKey(page, -1);
  await seed(page, {
    firstMeal: finishedFirstMeal(),
    foodLogDraft: {
      step: "search", query: "oats", tab: "all", food: null, amount: "", mode: "grams",
      servingLabel: "", servingGrams: 0, meal: "lunch", date: yesterday, quickLog: true, updatedAt: 1,
    },
  });

  await expect(page.getByTestId("foodlog-resume")).toBeVisible();
  await expect(page.getByTestId("foodlog-resume-status")).toContainText("oats");
  await expect(page.getByTestId("foodlog-resume-status")).toContainText("Lunch");
  await page.getByTestId("foodlog-resume-continue").click();

  // Back on the exact search step, with the original destination intact.
  await expect(page.getByLabel("Search foods")).toHaveValue("oats");
  await expect(page.getByText(/Log to Lunch ·/)).toBeVisible();

  // Choosing a food carries the past day through to the actual save.
  await page.getByText("Rolled oats, dry", { exact: true }).first().click();
  await expect(page.getByTestId("portion")).toHaveText("Rolled oats, dry");
  await expect(page.getByTestId("portion-meal-select")).toContainText("Lunch");
  await page.getByLabel("Amount (g)").fill("40");
  await page.getByRole("button", { name: "Add to lunch" }).click();

  const saved = await stored(page);
  expect(saved.diary).toHaveLength(1);
  expect(saved.diary[0].date).toBe(yesterday);
  expect(saved.diary[0].meal).toBe("lunch");
  expect(saved.foodLogDraft).toBeUndefined();
});

/* 149:541 · × on a dirty new portion closes at once and discards it: nothing is logged or left to resume */
test("R7: × on a dirty new portion closes at once with no prompt, and nothing is logged or resumable", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await expect(page.getByTestId("portion")).toBeVisible();
  await page.getByTestId("portion-amount-input").fill("60");

  await closePortionThenSearch(page);
  await expect(page.getByRole("alertdialog", { name: "Leave this portion?" })).toHaveCount(0);
  await expect(page.getByTestId("portion")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  expect((await stored(page)).diary).toHaveLength(0);
  expect((await stored(page)).foodLogDrafts).toBeUndefined();

  await page.reload();
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(0);
});

/* 149:658 · Save portion shortcut */
test("R7: Save portion pins the current amount without touching the diary", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("60");

  const savePortion = page.getByTestId("portion-save-portion");
  await savePortion.click();
  await expect(savePortion).toHaveText("Saved portion");
  let saved = await stored(page);
  expect(saved.diary).toHaveLength(0);
  expect(saved.savedPortions).toHaveLength(1);
  expect(saved.savedPortions[0].grams).toBe(60);
  expect(saved.savedPortions[0].date).toBeUndefined();
  expect(saved.savedPortions[0].meal).toBeUndefined();

  // The shortcut leaves the editor open and still allows the normal add.
  await expect(page.getByTestId("portion")).toBeVisible();
  await clickTopmost(page.getByRole("button", { name: "Add to breakfast" }));
  saved = await stored(page);
  expect(saved.diary).toHaveLength(1);
  expect(saved.foodLogDraft).toBeUndefined();

  // Quick Log has All / Favourites / Meals (no Saved tab). The pinned portion is folded into All, tagged "Saved portion".
  await page.getByTestId("ms-add-button").click();
  await page.getByTestId("log-menu-search").click();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.locator(".ql-row").filter({ hasText: "Banana" }).getByText("Saved portion", { exact: true }).first()).toBeVisible();
  // The saved portion is a row with its own Add button (owner feedback: Quick Log adds with a +).
  await expect(page.getByRole("button", { name: "Add Banana" }).first()).toBeVisible();
});

/* 149:710 · removal confirmation, scoped toast, restore and dismiss */
// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: a confirmed Diary removal offers Undo that restores receipt and rows", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  const receiptEntry = {
    id: "receipt-banana", date: today, meal: "lunch", foodId: BANANA,
    name: "Banana", grams: 60, addedAt: 1,
  };
  const unrelated = {
    id: "unrelated-oats", date: today, meal: "breakfast", foodId: OATS,
    name: "Rolled oats, dry", grams: 40, addedAt: 2,
  };
  await seed(page, {
    diary: [receiptEntry, unrelated],
    firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
      draft: null,
      receipt: {
        draftId: "d-r7", date: today, meal: "lunch", entryIds: [receiptEntry.id],
        rows: [{
          rowId: "r1", entryId: receiptEntry.id, foodId: BANANA, name: "Banana",
          amount: 60, basis: { kind: "grams" }, grams: 60, per100g: {},
        }],
        savedAt: 1, staleChoice: null, undone: false, undoneAt: null,
      },
    },
  });

  await page.getByRole("button", { name: "Remove first lunch" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Remove first lunch?" });
  await expect(confirm.getByRole("button", { name: "Keep logged" })).toBeFocused();
  await confirm.getByRole("button", { name: "Remove first lunch" }).click();

  const toast = page.getByTestId("toast-meal-removal");
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("Banana · 60 g was removed from today’s log.");
  const restore = toast.getByTestId("toast-restore");
  await expect(restore).toBeVisible();
  await expect(toast.getByRole("button", { name: "Dismiss" })).toBeVisible();
  expect((await stored(page)).diary.map((e: { id: string }) => e.id)).toEqual(["unrelated-oats"]);

  // Undo restores the exact rows AND the receipt in one durable write.
  await restore.click();
  await expect(toast).toHaveCount(0);
  let saved = await stored(page);
  expect(saved.diary).toHaveLength(2);
  const restored = saved.diary.find((e: { id: string }) => e.id === receiptEntry.id);
  expect(restored).toEqual(receiptEntry);
  expect(saved.firstMeal.receipt.undone).toBe(false);
  expect(saved.firstMeal.receipt.undoneAt).toBeNull();
  expect(await page.getByTestId("undo-confirmation")).toHaveCount(0);

  // A reload keeps the restore; a deliberate dismissal keeps a removal.
  await page.reload();
  expect((await stored(page)).diary).toHaveLength(2);
  await page.getByRole("button", { name: "Remove first lunch" }).click();
  await confirm.getByRole("button", { name: "Remove first lunch" }).click();
  await page.getByTestId("toast-meal-removal").getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("toast-meal-removal")).toHaveCount(0);
  saved = await stored(page);
  expect(saved.diary).toHaveLength(1);
  expect(saved.firstMeal.receipt.undone).toBe(true);
});

/* The walkthrough result is the other removal entry point. */
// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: the saved result's Undo also offers a scoped restore", async ({ page }) => {
  await clearStorage(page);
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
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("60");
  await page.getByRole("button", { name: "Add to lunch" }).click();
  await page.getByTestId("fm-review-meal").click();
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();

  await page.getByTestId("fm-undo").click();
  const confirm = page.getByRole("alertdialog", { name: "Undo lunch?" });
  await confirm.getByRole("button", { name: "Undo save" }).click();
  const toast = page.getByTestId("toast-meal-removal");
  await expect(toast).toBeVisible();
  await toast.getByTestId("toast-restore").click();
  await expect(toast).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toHaveCount(0);
  const saved = await stored(page);
  expect(saved.diary).toHaveLength(1);
  expect(saved.firstMeal.receipt.undone).toBe(false);
  expect(saved.diary[0].grams).toBe(60);
});

test("R35: guided onboarding requires sign-up, keeps logged food & exclusions, removes sample diary, and walks through Essential Nutrients", async ({ page }) => {
  // This flow is a full onboarding run: about 25 s on a healthy machine (measured alone, 24.7 s after the
  // Guide re-open step was added), so the 30 s default is too tight under host load. Not a hang guard.
  test.setTimeout(60_000);
  await page.route(/\/auth\/v1\/signup(?:\?|$)/, (route) => route.fulfill({
    json: {
      access_token: "local-playwright-signup",
      refresh_token: "local-playwright-refresh",
      expires_in: 3600,
      user: { id: "playwright-user", email: "alex@example.com" },
    },
  }));
  await clearStorage(page);
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await expect(page.getByTestId("fm-do-this-later")).toHaveCount(0);

  await page.getByTestId("fm-get-started").click();
  await page.getByTestId("fm-first-name-input").fill("Alex");
  await page.getByTestId("fm-name-continue").click();
  await page.getByTestId("fm-journey-begin").click();
  await expect(page.getByRole("heading", { name: "Make it yours" })).toBeVisible();
  await page.getByTestId("ns-skip-for-now").click();
  await page.getByTestId("ns-activity-skip").click();

  await expect(page.getByRole("heading", { name: "Foods to leave out", level: 1 })).toBeVisible();
  await page.getByTestId("ns-exclusions-select").click();
  const exclusions = page.getByTestId("ns-exclusions-select-listbox");
  await exclusions.getByRole("option", { name: "Dairy", exact: true }).click();
  await exclusions.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByTestId("ns-exclusions-continue").click();

  await expect(page.getByRole("heading", { name: /Let’s log your first meal/i })).toBeVisible();
  await page.getByTestId("fm-meal-lunch").click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("118");
  await page.getByRole("button", { name: "Add to lunch" }).click();
  await page.getByTestId("fm-review-meal").click();
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("fm-result").locator(".mike-fleck")).toHaveCount(0);
  await page.getByTestId("fm-skip-account").click();
  await page.getByTestId("signin-use-email").click();
  await expect(page.getByTestId("signin-continue-guest")).toHaveCount(0);
  await page.getByLabel("Email address").fill("alex@example.com");
  await page.getByLabel("Password").fill("mikeapp123");
  await page.getByRole("button", { name: "Create account" }).click();
  // The journey moment already played right after the name step, so account
  // creation closes the walkthrough straight onto the Diary.

  // Diary opens with the onboarding food ALREADY logged and exclusions preserved
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Banana, .*118 g$/ })).toHaveCount(1);
  const saved = await stored(page);
  expect(saved.diary).toHaveLength(1);
  expect(saved.diary[0].name).toBe("Banana");
  expect(saved.preferences.exclusions).toContain("dairy");

  // Finishing onboarding lands on Diary with no spotlight tour (Round 13). Trends opens cleanly.
  await expect(page.getByTestId("spotlight-tutorial")).toHaveCount(0);
  const paywall = page.locator(".pw-sheet");
  await paywall.waitFor({ state: "visible", timeout: 2_000 }).catch(() => undefined);
  if (await paywall.isVisible().catch(() => false)) {
    await paywall.locator(".pw-close").click();
    await expect(paywall).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Trends", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Trends", exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("nutrients-tutorial")).toHaveCount(0);
  // Round 14: the Vitamins tab became the Micros card's detail page.
  await page.getByTestId("charts-card-micros").click();
  await page.getByTestId("charts-card-micros-details").click();
  await expect(page.getByTestId("micros-detail-page")).toBeVisible();
  await expect(page.getByTestId("open-nutrients-tutorial")).toHaveCount(0);
  await expect(page.getByTestId("nutrients-tutorial")).toHaveCount(0);
  await page.locator('[data-testid="micros-detail-page"] .chart-detail-back').click();
  await page.keyboard.press("Escape"); // close the Micros card too
  await expect(page.getByTestId("charts-card-micros-expanded")).toHaveCount(0);

  // You tab has zero Load sample diary, shows signed-in email, and hides redundant Sign in row
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await expect(page.getByRole("button", { name: /Load sample diary/i })).toHaveCount(0);
  await expect(page.getByText("alex@example.com")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Sign in,/ })).toHaveCount(0);
});

/* Corrections: raw invalid input, independent sessions, truthful writes. */
// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: blank, zero and too-large amounts resume verbatim with submission disabled", async ({ page }) => {
  await clearStorage(page);
  const yesterday = await dateKey(page, -1);
  const raw = ["", "0", "20000"];
  await seed(page, {
    firstMeal: finishedFirstMeal(),
    foodLogDrafts: raw.map((amount, i) => ({
      id: `invalid-${i}`, step: "portion", query: "", tab: "all",
      food: { foodId: OATS, name: "Rolled oats, dry", per100g: { energy: 379 } },
      amount, mode: "grams", servingLabel: "", servingGrams: 0,
      meal: "lunch", date: yesterday, quickLog: true, updatedAt: i + 1,
    })),
  });
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(3);

  for (let i = 0; i < raw.length; i++) {
    // A cold relaunch resets transient state; the drafts stay on disk.
    await page.reload();
    await page.getByTestId("foodlog-resume").nth(i).getByTestId("foodlog-resume-continue").click();
    await expect(page.getByTestId("portion")).toBeVisible();
    await expect(page.getByLabel("Amount (g)")).toHaveValue(raw[i]);
    await expect(page.getByRole("button", { name: "Add to lunch" })).toBeDisabled();
    await expect(page.getByTestId("portion-meal-select")).toContainText("Lunch");
    expect((await stored(page)).diary).toHaveLength(0);
  }
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: an earlier draft survives a later discard and a later successful add", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  // A is a deferred search for banana.
  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("alertdialog", { name: "Leave this search?" }).getByTestId("foodlog-save-later").click();
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(1);

  // B is independently started later: a portion of oats. × discards B at once; A is untouched.
  await page.getByRole("button", { name: "Add food to Lunch" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("oats");
  await page.getByText("Rolled oats, dry", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("60");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("alertdialog", { name: "Leave this portion?" })).toHaveCount(0);
  expect((await stored(page)).foodLogDrafts).toHaveLength(1);

  // A remains discoverable and resumable.
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(1);
  await expect(page.getByTestId("foodlog-resume-status")).toContainText("banana");
  await page.getByTestId("foodlog-resume-continue").click();
  await expect(page.getByLabel("Search foods")).toHaveValue("banana");

  // Complete a NEW independent draft; A must still survive the add.
  await page.reload();
  await page.getByRole("button", { name: "Add food to Lunch" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("oats");
  await page.getByText("Rolled oats, dry", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("80");
  await page.getByRole("button", { name: "Add to lunch" }).click();
  const saved = await stored(page);
  expect(saved.diary).toHaveLength(1);
  expect(saved.diary[0].grams).toBe(80);
  expect(saved.foodLogDrafts).toHaveLength(1);
  expect(saved.foodLogDrafts[0].query).toBe("banana");
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: a failed search checkpoint keeps the dialog and the retry closes it", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: "Close" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Leave this search?" });

  await failNextWrite(page);
  await dialog.getByTestId("foodlog-save-later").click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("couldn't be saved");
  await expect(page.getByLabel("Search foods")).toHaveValue("banana");

  await dialog.getByTestId("foodlog-save-later").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("foodlog-resume-status")).toContainText("banana");
  expect((await stored(page)).foodLogDrafts?.[0].query).toBe("banana");
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: a failed search discard keeps the draft recoverable until the retry", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByRole("button", { name: "Close" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Leave this search?" });

  await failNextWrite(page);
  await dialog.getByTestId("foodlog-discard").click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("couldn't be saved");

  await dialog.getByTestId("foodlog-discard").click();
  await expect(dialog).toBeHidden();
  expect((await stored(page)).foodLogDrafts).toBeUndefined();
});

test("R7: a failed portion discard keeps the editor open with its error, and the retry closes it", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("60");

  await failNextWrite(page);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("portion")).toBeVisible();
  await expect(page.getByTestId("mike-add-sheet").locator(".foodlog-error")).toContainText("couldn't be saved");
  await expect(page.getByLabel("Amount (g)")).toHaveValue("60");

  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("portion")).toHaveCount(0);
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(0);
  expect((await stored(page)).foodLogDrafts).toBeUndefined();
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: a failed restore keeps the removal retryable and restores exact rows", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  const receiptEntry = {
    id: "receipt-banana", date: today, meal: "lunch", foodId: BANANA,
    name: "Banana", grams: 60, addedAt: 1,
  };
  const unrelated = {
    id: "unrelated-oats", date: today, meal: "breakfast", foodId: OATS,
    name: "Rolled oats, dry", grams: 40, addedAt: 2,
  };
  await seed(page, {
    diary: [receiptEntry, unrelated],
    foodLogDrafts: [{
      id: "keep", step: "search", query: "banana", tab: "all", food: null,
      amount: "", mode: "grams", servingLabel: "", servingGrams: 0,
      meal: "lunch", date: today, quickLog: false, updatedAt: 3,
    }],
    firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
      draft: null,
      receipt: {
        draftId: "d-r7-fail", date: today, meal: "lunch", entryIds: [receiptEntry.id],
        rows: [{
          rowId: "r1", entryId: receiptEntry.id, foodId: BANANA, name: "Banana",
          amount: 60, basis: { kind: "grams" }, grams: 60, per100g: {},
        }],
        savedAt: 1, staleChoice: null, undone: false, undoneAt: null,
      },
    },
  });

  await page.getByRole("button", { name: "Remove first lunch" }).click();
  await page.getByRole("alertdialog", { name: "Remove first lunch?" }).getByRole("button", { name: "Remove first lunch" }).click();
  const toast = page.getByTestId("toast-meal-removal");
  await expect(toast).toBeVisible();
  expect((await stored(page)).diary.map((e: { id: string }) => e.id)).toEqual(["unrelated-oats"]);

  await failNextWrite(page);
  await toast.getByTestId("toast-restore").click();
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("couldn't be saved");
  expect((await stored(page)).diary.map((e: { id: string }) => e.id)).toEqual(["unrelated-oats"]);

  await toast.getByTestId("toast-restore").click();
  await expect(toast).toHaveCount(0);
  let saved = await stored(page);
  expect(saved.diary.find((e: { id: string }) => e.id === receiptEntry.id)).toEqual(receiptEntry);
  expect(saved.firstMeal.receipt.undone).toBe(false);
  expect(saved.foodLogDrafts?.[0].query).toBe("banana");

  await page.reload();
  saved = await stored(page);
  expect(saved.diary).toHaveLength(2);
  expect(saved.diary.find((e: { id: string }) => e.id === receiptEntry.id)).toEqual(receiptEntry);
  expect(saved.foodLogDrafts?.[0].query).toBe("banana");
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R7: a resumed, changed input closes at once and discards the resumed portion", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("60");
  // The amount is checkpointed as it changes, so a reload leaves a resumable portion.
  await page.reload();

  await page.getByTestId("foodlog-resume-continue").click();
  await expect(page.getByLabel("Amount (g)")).toHaveValue("60");
  // The restored values are the clean baseline: editing makes the portion dirty.
  await page.getByLabel("Amount (g)").fill("75");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("alertdialog", { name: "Leave this portion?" })).toHaveCount(0);
  await expect(page.getByTestId("portion")).toHaveCount(0);
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(0);
  expect((await stored(page)).foodLogDrafts).toBeUndefined();
});

/* Round 8 addendum · a clean preview creates no artifact; real work carries
 * its search identity, filter and destination all the way through. */

test("R8 addendum: choosing from a blank search and closing unchanged is browsing", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  // No query is typed; a food is chosen straight from the blank search.
  await page.locator("[data-result-row]").first().click();
  await expect(page.getByTestId("portion")).toBeVisible();
  await closePortionThenSearch(page);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();

  const saved = await stored(page);
  expect(saved.diary).toHaveLength(0);
  expect(saved.foodLogDrafts).toBeUndefined();
  expect(saved.foodLogDraft).toBeUndefined();

  // A cold launch stays clean: no completed card and no resume card.
  await page.reload();
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(0);
  await expect(page.locator(".mike-food-row")).toHaveCount(0);
});

test("R8 addendum: × on an edited blank preview (zero or empty) closes at once and keeps no draft", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  for (const invalid of ["0", ""]) {
    await page.getByRole("button", { name: "Add food to Breakfast" }).click();
    await page.getByTestId("log-menu-search").click();
    await page.locator("[data-result-row]").first().click();
    await expect(page.getByTestId("portion")).toBeVisible();
    await page.getByTestId("portion-amount-input").fill(invalid);
    await closePortionThenSearch(page);
    await expect(page.getByRole("alertdialog", { name: "Leave this portion?" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  }

  expect((await stored(page)).foodLogDrafts).toBeUndefined();
  expect((await stored(page)).diary).toHaveLength(0);
  await page.reload();
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(0);
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R8 addendum: a typed search carries its id, query, filter and destination through edits, and × discards only that session", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  await seed(page, {
    firstMeal: finishedFirstMeal(),
    customFoods: [{
      id: "custom-berry", name: "Berry mix", servingGrams: 100, servingLabel: "1 cup",
      perServing: { energy: 100 }, createdAt: 1,
    }],
    foodLogDrafts: [{
      id: "earlier", step: "search", query: "oats", tab: "all", food: null,
      amount: "", mode: "grams", servingLabel: "", servingGrams: 0,
      meal: "lunch", date: today, quickLog: false, updatedAt: 5,
    }],
  });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByTestId("search-tab-custom").click();
  await page.getByLabel("Search foods").fill("berry");
  const row = page.locator(".food-search-results .food-row").first();
  await row.click();
  await expect(page.getByTestId("portion")).toBeVisible();
  await page.getByLabel("Amount (g)").fill("75");

  let saved = await stored(page);
  expect(saved.foodLogDrafts).toHaveLength(2);
  const session = saved.foodLogDrafts.find((d: { id: string }) => d.id !== "earlier");
  expect(session.query).toBe("berry");
  expect(session.tab).toBe("my");
  expect(session.meal).toBe("breakfast");
  expect(session.date).toBe(today);
  expect(session.quickLog).toBe(false);
  expect(session.amount).toBe("75");

  // × discards this session's portion at once; the earlier independent draft is untouched.
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Leave this portion?" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  saved = await stored(page);
  expect(saved.foodLogDrafts.map((d: { id: string }) => d.id)).toEqual(["earlier"]);
  expect(saved.diary).toHaveLength(0);

  await page.reload();
  await expect(page.getByTestId("foodlog-resume").filter({ hasText: "Berry mix" })).toHaveCount(0);
  await expect(page.getByTestId("foodlog-resume-status")).toContainText("oats");
});

test("R8 addendum: Save portion pins the amount but keeps the edited draft and editor open", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.locator(`[data-result-row="${BANANA}"]`).first().click();
  await page.getByLabel("Amount (g)").fill("60");
  await page.getByTestId("portion-save-portion").click();

  await expect(page.getByTestId("portion")).toBeVisible();
  let saved = await stored(page);
  expect(saved.savedPortions).toHaveLength(1);
  expect(saved.savedPortions[0].grams).toBe(60);
  expect(saved.foodLogDrafts).toHaveLength(1);
  expect(saved.foodLogDrafts[0].query).toBe("banana");
  expect(saved.foodLogDrafts[0].amount).toBe("60");

  await page.getByRole("button", { name: "Add to breakfast" }).click();
  saved = await stored(page);
  expect(saved.diary).toHaveLength(1);
  expect(saved.foodLogDrafts).toBeUndefined();
});

/* Round 8 · filter browsing, the Quick Log reuse hint, and exact removal. */

test("R8: switching a filter on a blank search is browsing, not an unfinished log", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  await seed(page, {
    firstMeal: finishedFirstMeal(),
    foodLogDrafts: [{
      id: "deferred", step: "search", query: "oats", tab: "all", food: null,
      amount: "", mode: "grams", servingLabel: "", servingGrams: 0,
      meal: "lunch", date: today, quickLog: false, updatedAt: 5,
    }],
  });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByTestId("search-chip-my").click();
  await expect(page.getByTestId("search-chip-my")).toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("alertdialog", { name: "Leave this search?" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const saved = await stored(page);
  expect(saved.foodLogDrafts).toHaveLength(1);
  expect(saved.foodLogDrafts[0].id).toBe("deferred");
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R8: a real query keeps the chosen filter in its checkpoint", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByTestId("search-tab-custom").click();
  await page.getByRole("button", { name: "Close" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Leave this search?" });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("foodlog-save-later").click();

  const saved = await stored(page);
  expect(saved.foodLogDrafts[0].query).toBe("banana");
  expect(saved.foodLogDrafts[0].tab).toBe("my");
});

test("R8: Save portion is followed by its Quick Log reuse hint", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });
  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();

  const save = page.getByTestId("portion-save-portion");
  const note = page.getByTestId("portion-reuse-note");
  await expect(save).toBeVisible();
  await expect(note).toHaveText("Reuse this amount from Quick Log › Saved.");
  const saveBox = (await save.boundingBox())!;
  const noteBox = (await note.boundingBox())!;
  expect(noteBox.y).toBeGreaterThanOrEqual(saveBox.y + saveBox.height);
});

// R5-PHONE: "Remove entry" is 44px (the later .portion-remove-entry rule no longer overrides it).
// The height check and the flow below it both run live.
test("R8: Remove entry is at least 44px tall (PRODUCT BUG)", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  await seed(page, {
    firstMeal: finishedFirstMeal(),
    diary: [
      { id: "banana-60", date: today, meal: "lunch", foodId: BANANA, name: "Banana", grams: 60, addedAt: 1 },
      { id: "banana-118", date: today, meal: "dinner", foodId: BANANA, name: "Banana", grams: 118, addedAt: 2 },
    ],
  });

  await page.getByRole("button", { name: /^Banana, .*60 g$/ }).click();
  const remove = page.getByTestId("portion-remove-entry");
  expect(await remove.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R8: removal confirms the exact entry and restores only that row", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  await seed(page, {
    firstMeal: finishedFirstMeal(),
    diary: [
      { id: "banana-60", date: today, meal: "lunch", foodId: BANANA, name: "Banana", grams: 60, addedAt: 1 },
      { id: "banana-118", date: today, meal: "dinner", foodId: BANANA, name: "Banana", grams: 118, addedAt: 2 },
    ],
  });

  await page.getByRole("button", { name: /^Banana, .*60 g$/ }).click();
  const remove = page.getByTestId("portion-remove-entry");
  await remove.click();
  const confirm = page.getByRole("alertdialog", { name: "Remove this entry?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByTestId("foodlog-remove-detail")).toHaveText(`Banana · 60 g · Lunch · ${formatShort(today)}`);
  await expect(confirm.getByTestId("portion-remove-keep")).toBeFocused();

  // Cancellation keeps both identically named rows.
  await confirm.getByTestId("portion-remove-keep").click();
  expect((await stored(page)).diary).toHaveLength(2);

  // Confirming removes only the exact row, with its scoped Undo.
  await remove.click();
  await confirm.getByTestId("portion-remove-confirm-delete").click();
  expect((await stored(page)).diary.map((e: { id: string }) => e.id)).toEqual(["banana-118"]);
  await page.getByRole("button", { name: "Restore entry", exact: true }).click();
  const saved = await stored(page);
  expect(saved.diary.map((e: { id: string }) => e.id).sort()).toEqual(["banana-118", "banana-60"]);
  expect(saved.diary.find((e: { id: string }) => e.id === "banana-60").grams).toBe(60);
});

/* ------------------------------------------------------------------ */
/* Round 9 · Diary recovery actions (Figma 160:453 / 160:488 / 160:519)  */
/* ------------------------------------------------------------------ */

async function addBanana60(page: Page) {
  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await page.getByTestId("portion-unit-select").click();
  await page.getByRole("menuitemradio", { name: "Grams" }).click();
  await page.getByTestId("portion-amount-input").fill("60");
  await page.getByRole("button", { name: "Add to breakfast" }).click();
  // The search stays open after a log; Close goes back to Today.
  await expect(page.getByTestId("search-portion-sheet")).toHaveCount(0);
  await page.getByRole("dialog", { name: "Add food", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByLabel("Search foods")).toHaveCount(0);
}

test("R9: an add shows no notice, no Undo and no inline card on Today", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await addBanana60(page);
  await expect(page.getByTestId("undo-confirmation")).toHaveCount(0);
  await expect(page.getByTestId("inline-last-addition")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo last add" })).toHaveCount(0);
  await expect(page.locator(".toast")).toHaveCount(0);

  const before = (await stored(page)).diary;
  expect(before).toHaveLength(1);
  expect(before[0].grams).toBe(60);

  // A reload never recreates one.
  await page.reload();
  await expect(page.getByTestId("inline-last-addition")).toHaveCount(0);
  await expect(page.getByTestId("undo-confirmation")).toHaveCount(0);
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R9: a single-row removal never times out and keeps an exact Restore entry", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  const keep = {
    id: "keep-oats", date: today, meal: "breakfast", foodId: OATS,
    name: "Rolled oats, dry", grams: 40, addedAt: 1,
  };
  const target = {
    id: "banana-60", date: today, meal: "lunch", foodId: BANANA,
    name: "Banana", grams: 60, addedAt: 2,
  };
  await seed(page, { firstMeal: finishedFirstMeal(), diary: [keep, target] });

  await page.getByRole("button", { name: /^Banana, .*60 g$/ }).click();
  await page.getByTestId("portion-remove-entry").click();
  const confirm = page.getByRole("alertdialog", { name: "Remove this entry?" });
  await expect(confirm.getByTestId("portion-remove-keep")).toBeFocused();
  await confirm.getByTestId("portion-remove-confirm-delete").click();

  const toast = page.getByTestId("toast-entry-removal");
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("Entry removed");
  await expect(toast).toContainText("Banana · 60 g · Lunch");
  const restore = toast.getByTestId("toast-restore");
  await expect(restore).toHaveText("Restore entry");
  await expect(toast.getByRole("button", { name: "Dismiss" })).toBeVisible();
  const noticeBox = (await toast.boundingBox())!;
  const scrollerBox = (await page.locator(".scroll-viewport").boundingBox())!;
  const dockBox = (await page.locator(".phone-bottom .bottom-nav").boundingBox())!;
  // The notice floats over the Diary scroller by design (removal-toast-motion.css).
  // The scroller reserves clearance for it (App.tsx: --mike-removal-toast-clearance),
  // so the last rows stay reachable above the notice.
  const clearance = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>('[style*="--mike-removal-toast-clearance"]');
    return host ? parseFloat(host.style.getPropertyValue("--mike-removal-toast-clearance")) : 0;
  });
  expect(clearance).toBeGreaterThanOrEqual(noticeBox.height);
  expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(dockBox.y + 1);
  expect((await stored(page)).diary.map((e: { id: string }) => e.id)).toEqual(["keep-oats"]);

  // There is no countdown for a notice that can put the food back.
  await page.waitForTimeout(7000);
  await expect(toast).toBeVisible();
  await restore.click();
  const restored = await stored(page);
  expect(restored.diary).toHaveLength(2);
  expect(restored.diary.find((e: { id: string }) => e.id === target.id)).toEqual(target);

  // An explicit Dismiss of a fresh removal leaves the removal in place.
  await page.getByRole("button", { name: /^Banana, .*60 g$/ }).click();
  await page.getByTestId("portion-remove-entry").click();
  await confirm.getByTestId("portion-remove-confirm-delete").click();
  await page.getByTestId("toast-entry-removal").getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("toast-entry-removal")).toHaveCount(0);
  expect((await stored(page)).diary.map((e: { id: string }) => e.id)).toEqual(["keep-oats"]);
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R9: a mixed first-meal batch names its scope and spares later additions", async ({ page }) => {
  const today = await dateKey(page, 0);
  const lunch = {
    id: "fm-lunch", date: today, meal: "lunch", foodId: BANANA,
    name: "Banana", grams: 60, addedAt: 1,
  };
  const dinner = {
    id: "fm-dinner", date: today, meal: "dinner", foodId: OATS,
    name: "Rolled oats, dry", grams: 40, addedAt: 2,
  };
  const later = {
    id: "later-lunch", date: today, meal: "lunch", foodId: BANANA,
    name: "Banana", grams: 118, addedAt: 3,
  };
  await clearStorage(page);
  await seed(page, {
    diary: [lunch, dinner, later],
    firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
      draft: null,
      receipt: {
        draftId: "d-r9", date: today, meal: "lunch", entryIds: ["fm-lunch", "fm-dinner"],
        rows: [
          { rowId: "r1", entryId: "fm-lunch", foodId: BANANA, name: "Banana", amount: 60, basis: { kind: "grams" }, grams: 60, per100g: {} },
          { rowId: "r2", entryId: "fm-dinner", foodId: OATS, name: "Rolled oats, dry", amount: 40, basis: { kind: "grams" }, grams: 40, per100g: {} },
        ],
        savedAt: 1, staleChoice: null, undone: false, undoneAt: null,
      },
    },
  });

  const remove = page.getByRole("button", { name: "Remove first logged meal" });
  await expect(remove).toBeVisible();
  await remove.click();
  const dialog = page.getByRole("alertdialog", { name: "Remove first logged meal?" });
  await expect(dialog.getByRole("button", { name: "Keep logged" })).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Remove first logged meal" })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove first logged meal" }).click();

  await expect(page.getByTestId("toast-meal-removal").getByTestId("toast-restore")).toHaveText("Restore meal");
  expect((await stored(page)).diary.map((e: { id: string }) => e.id)).toEqual(["later-lunch"]);
});

// Skipped: Mike no longer asks before leaving, discarding, removing or undoing in logging (no prompts, no drafts).
test.skip("R9: a failed single-row restore leaves the removal retryable and exact", async ({ page }) => {
  await clearStorage(page);
  const today = await dateKey(page, 0);
  const target = {
    id: "banana-60", date: today, meal: "lunch", foodId: BANANA,
    name: "Banana", grams: 60, addedAt: 1,
  };
  await seed(page, { firstMeal: finishedFirstMeal(), diary: [target] });

  await page.getByRole("button", { name: /^Banana, .*60 g$/ }).click();
  await page.getByTestId("portion-remove-entry").click();
  await page.getByTestId("portion-remove-confirm-delete").click();
  const toast = page.getByTestId("toast-entry-removal");
  await expect(toast).toBeVisible();

  await failNextWrite(page);
  await toast.getByTestId("toast-restore").click();
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("couldn't be saved");
  // The failed write changed neither the diary nor its totals.
  expect((await stored(page)).diary).toHaveLength(0);

  await toast.getByTestId("toast-restore").click();
  await expect(toast).toHaveCount(0);
  expect((await stored(page)).diary).toEqual([target]);
});

test("R13: closing a freshly searched portion unchanged closes at once and leaves no draft", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.locator(`[data-result-row="${BANANA}"]`).first().click();
  await expect(page.getByTestId("portion")).toBeVisible();

  await closePortionThenSearch(page);
  await expect(page.getByRole("alertdialog", { name: "Leave this portion?" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(0);
  expect((await stored(page)).foodLogDrafts).toBeUndefined();
});
