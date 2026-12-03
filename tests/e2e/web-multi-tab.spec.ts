import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type BrowserContext, type Page } from "@playwright/test";

/* W-02 · multi-tab diary safety.
 *
 *  Two real pages in ONE browser context share one localStorage, and the
 *  browser itself delivers the `storage` event between them. The seeded diary
 *  is a returning user (onboarding finished) so the Today screen owns the page. */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(90_000);

const DESKTOP = { width: 1280, height: 900 };
const NOTICE = "Changed in another tab";

function key(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const TODAY = key(new Date());

/** One init script for the whole context: it seeds only an EMPTY storage, so
 *  the second page (and every reload) keeps whatever the app has saved. */
async function seedContext(context: BrowserContext) {
  await context.addInitScript(({ today }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [{ id: "seed-lunch", date: today, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 2 }],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
  }, { today: TODAY });
}

async function openTab(context: BrowserContext, options?: { delayDiaryEvents: boolean }): Promise<Page> {
  const page = await context.newPage();
  if (options?.delayDiaryEvents) {
    await page.addInitScript(() => {
      window.addEventListener("storage", (event) => {
        if (event.key === "bloom:v1") event.stopImmediatePropagation();
      }, true);
    });
  }
  await page.setViewportSize(DESKTOP);
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible();
  await expect(page.getByTestId("today-meals").getByText("Chicken breast, roasted")).toBeVisible();
  return page;
}

const diaryIds = (page: Page) =>
  page.evaluate(() => (JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}").diary as { id: string }[]).map((e) => e.id).sort());

/** A real save: the desktop Add food dialog, keyboard only (as web-add-food.spec). */
async function addFoodThroughDialog(page: Page, query: string) {
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).focus();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill(query);
  await expect(dialog.locator("[data-result-row]").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
}

const diaryNames = (page: Page) =>
  page.evaluate(() => (JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}").diary as { name: string }[]).map((e) => e.name));
const revision = (page: Page) =>
  page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}").rev as number);

/** What another tab does: rewrite bloom:v1 with a changed diary. The real
 *  browser then fires `storage` in every OTHER page of the context. */
async function writeFromOtherTab(page: Page, change: { add?: { id: string; name: string; foodId: string; grams: number }; remove?: string }) {
  await page.evaluate(({ change, today }) => {
    const blob = JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}");
    if (change.remove) blob.diary = blob.diary.filter((e: { id: string }) => e.id !== change.remove);
    if (change.add) blob.diary.push({ ...change.add, date: today, meal: "breakfast", addedAt: 5 });
    window.localStorage.setItem("bloom:v1", JSON.stringify(blob));
  }, { change, today: TODAY });
}

test("a change made in one tab appears in the other, with a notice that does not block anything", async ({ context }) => {
  await seedContext(context);
  const tabA = await openTab(context);
  const tabB = await openTab(context);
  await expect(tabB.getByTestId("tab-change-notice")).toHaveText("");

  await writeFromOtherTab(tabA, { add: { id: "from-a", name: "Rolled oats, dry", foodId: "usda-173904", grams: 40 } });

  await expect(tabB.getByTestId("today-meals").getByText("Rolled oats, dry")).toBeVisible();
  await expect(tabB.getByTestId("tab-change-notice")).toHaveText(NOTICE);
  // The page under it stays usable: the notice takes no pointer events and no focus.
  expect(await tabB.getByTestId("tab-change-notice").evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  expect(await tabB.evaluate(() => document.activeElement === document.body || !document.activeElement?.closest('[data-testid="tab-change-notice"]'))).toBe(true);

  // Another tab removes a row: it leaves this tab too.
  await writeFromOtherTab(tabA, { remove: "seed-lunch" });
  await expect(tabB.getByTestId("today-meals").getByText("Chicken breast, roasted")).toBeHidden();
  await expect(tabB.getByTestId("today-meals").getByText("Rolled oats, dry")).toBeVisible();
  // It clears itself.
  await expect(tabB.getByTestId("tab-change-notice")).toHaveText("", { timeout: 12_000 });
});

test("a tab that has not heard yet still never drops the other tab's food when it saves", async ({ context }) => {
  await seedContext(context);
  const tabA = await openTab(context);
  // Tab B is deaf to the event, as in the instant before it is delivered.
  const tabB = await openTab(context, { delayDiaryEvents: true });

  await writeFromOtherTab(tabA, { add: { id: "from-a", name: "Rolled oats, dry", foodId: "usda-173904", grams: 40 } });
  await expect(tabB.getByTestId("today-meals").getByText("Rolled oats, dry")).toBeHidden();

  // A real save in tab B, through the Add food dialog.
  await addFoodThroughDialog(tabB, "banana");

  // Disk has all three; tab B shows all three and says why.
  const ids = await diaryIds(tabB);
  expect(ids).toHaveLength(3);
  expect(ids).toContain("from-a");
  expect(ids).toContain("seed-lunch");
  const meals = tabB.getByTestId("today-meals");
  await expect(meals.getByText("Rolled oats, dry")).toBeVisible();
  await expect(meals.getByText("Chicken breast, roasted")).toBeVisible();
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
  await expect(tabB.getByTestId("tab-change-notice")).toHaveText(NOTICE);
  // And tab A, hearing the event, shows the new food as well.
  await expect(tabA.getByTestId("today-meals").getByText("Banana", { exact: true })).toBeVisible();
});

test("a rewrite that keeps the stamped revision is still picked up by the other tab", async ({ context }) => {
  await seedContext(context);
  const tabA = await openTab(context);
  const tabB = await openTab(context);
  // A real stamped save first, so the blob carries a revision number.
  await addFoodThroughDialog(tabA, "banana");
  await expect(tabB.getByTestId("tab-change-notice")).toHaveText(NOTICE);
  const rev = await revision(tabA);
  expect(rev).toBeGreaterThan(0);
  // Then an older writer rewrites the diary and keeps `rev` exactly as it was.
  await writeFromOtherTab(tabA, { add: { id: "kept-rev", name: "Rolled oats, dry", foodId: "usda-173904", grams: 40 } });
  expect(await revision(tabA)).toBe(rev);
  await expect(tabB.getByTestId("today-meals").getByText("Rolled oats, dry")).toBeVisible();
  expect(await diaryIds(tabB)).toContain("kept-rev");
});

test("real saves from both tabs, in turn, lose nothing and each tab shows everything", async ({ context }) => {
  await seedContext(context);
  const tabA = await openTab(context);
  const tabB = await openTab(context);

  await addFoodThroughDialog(tabA, "banana");
  await expect(tabB.getByTestId("tab-change-notice")).toHaveText(NOTICE);
  const afterA = await revision(tabA);
  expect(afterA).toBeGreaterThan(0);

  await addFoodThroughDialog(tabB, "apple");
  await expect(tabA.getByTestId("tab-change-notice")).toHaveText(NOTICE);
  expect(await revision(tabB)).toBeGreaterThan(afterA);

  await addFoodThroughDialog(tabA, "egg");
  expect(await diaryIds(tabA)).toHaveLength(4);
  const names = await diaryNames(tabA);
  expect(names).toContain("Chicken breast, roasted");
  expect(names).toHaveLength(4);
  for (const page of [tabA, tabB]) {
    const meals = page.getByTestId("today-meals");
    for (const name of names) await expect(meals.getByText(name, { exact: true }).first()).toBeVisible();
  }
  // Both tabs end on the same revision: no save went unseen.
  expect(await revision(tabA)).toBe(await revision(tabB));
});

for (const scheme of ["light", "dark"] as const) {
  test(`the notice is readable and axe-clean in ${scheme}, with reduced motion`, async ({ context }) => {
    await seedContext(context);
    const tabA = await openTab(context);
    const tabB = await openTab(context);
    await tabB.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await writeFromOtherTab(tabA, { add: { id: "from-a", name: "Rolled oats, dry", foodId: "usda-173904", grams: 40 } });
    const notice = tabB.getByTestId("tab-change-notice");
    await expect(notice).toHaveText(NOTICE);
    // Notice colours come from the theme tokens: ink on surface, never the page colour.
    const [fg, bg] = await notice.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.color, s.backgroundColor];
    });
    expect(fg).not.toBe(bg);
    expect(await notice.evaluate((el) => getComputedStyle(el).fontSize)).toBe("13px");
    // `.mike-score-stage` has a pre-existing label-content-name-mismatch that this
    // ticket does not own (reported); everything else on the page is scanned.
    const result = await new AxeBuilder({ page: tabB })
      .exclude(".mike-score-stage")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    // Keyboard: Tab never lands on the notice.
    await tabB.keyboard.press("Tab");
    expect(await tabB.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="tab-change-notice"]')))).toBe(false);
  });
}
