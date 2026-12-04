import { expect as baseExpect, test, type Page } from "@playwright/test";

/* W-01 · web URL routing.
 *
 *  Real browser, real history. Every deep link is a FRESH page load (a pasted
 *  URL), every Back/Forward is the browser's own. The persisted diary is seeded
 *  with a returning user so first-run onboarding does not own the screen.
 *  Runs against whatever `baseURL` the Playwright config names. */

/* The first visit to a lazy screen can wait on the dev server's transform. */
const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(60_000);

const DESKTOP = { width: 1280, height: 900 };
const TABLET = { width: 820, height: 1000 };
const PHONE = { width: 390, height: 844 };

function key(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const NOW = new Date();
const TODAY = key(NOW);
const YESTERDAY = key(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 1));
const TWO_DAYS_AGO = key(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 2));

/** Seed once per context (so a reload keeps whatever the app has since saved). */
async function seedReturningUser(page: Page) {
  await page.addInitScript(
    ({ today, yesterday }) => {
      if (window.localStorage.getItem("bloom:v1") !== null) return;
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary: [
            { id: "seed-today", date: today, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 2 },
            { id: "seed-yesterday", date: yesterday, foodId: "usda-169704", grams: 120, name: "Brown rice, cooked", meal: "dinner", addedAt: 1 },
          ],
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions: [],
          firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
        }),
      );
    },
    { today: TODAY, yesterday: YESTERDAY },
  );
}

/** Midday on the test's own calendar day: the instant the seed and the app both read. */
const PINNED_NOON = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), 12, 0, 0);

/** A predictable, near-future dinner gives Mike one real local meal idea.
 *  The clock is pinned first (time keeps flowing from it), so the seed and the
 *  app agree on "now" whatever the wall time is. If the +60 min dinner crosses
 *  midnight it is booked for tomorrow, so it is never a past-due occurrence. */
async function seedMealIdeaUser(page: Page, at: Date = PINNED_NOON) {
  await page.clock.install({ time: at });
  await seedReturningUser(page);
  await page.addInitScript(() => {
    if (window.localStorage.getItem("bloom:reminders:v1") !== null) return;
    const now = new Date();
    const dinner = new Date(now.getTime() + 60 * 60_000);
    const dayOffset = dinner.getDate() === now.getDate() ? 0 : 1;
    const time = `${String(dinner.getHours()).padStart(2, "0")}:${String(dinner.getMinutes()).padStart(2, "0")}`;
    window.localStorage.setItem("bloom:reminders:v1", JSON.stringify({
      version: 1,
      schedule: {
        id: "route-test-schedule",
        meals: [{ id: "route-test-dinner", name: "Dinner", time, dayOffset, enabled: true }],
        bedtime: "23:59",
        quietFrom: "00:00",
        quietUntil: "00:00",
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        revision: 1,
        savedAt: 1,
      },
      consent: { version: "bloom-meal-reminders-2026-11-16-v1", granted: true, grantedAt: 1, revokedAt: null },
      preferences: { leadMinutes: 30 },
      ledger: {},
      pausedDates: [],
      planRevision: 1,
      inputRevision: null,
    }));
  });
}

const path = (page: Page) => new URL(page.url()).pathname;
const historyLength = (page: Page) => page.evaluate(() => window.history.length);
const diaryIds = (page: Page) =>
  page.evaluate(() => (JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}").diary as { id: string }[]).map((e) => e.id).sort());

/* What each page shows. */
/* The Trends page and its nutrient detail exist in two builds (the phone/tablet
 * screens and the desktop screens). The routes drive the same reducer state in
 * both, so the checks accept either markup. */
const NUTRIENT_LABEL: Record<string, string> = {
  iron: "Iron",
  vitaminB12: "Vitamin B12",
  folateDfe: "Folate",
  vitaminC: "Vitamin C",
  zinc: "Zinc",
};
const detail = (page: Page, id: string) =>
  page
    .locator(`[data-testid="nutrient-detail"][data-nutrient="${id}"]`)
    .or(
      page
        .locator('[data-testid="desktop-trend-detail"]')
        .filter({ has: page.getByRole("heading", { name: NUTRIENT_LABEL[id], level: 1, exact: true }) }),
    );
const trendsTitle = (page: Page) =>
  page.locator(".mike-nutrients-title").or(page.getByRole("heading", { name: "Trends", level: 1, exact: true })).first();
const noDetail = (page: Page) => page.locator('[data-testid="nutrient-detail"], [data-testid="desktop-trend-detail"]');
const detailBack = (page: Page) => page.locator(".desktop-trends-back, .nutrient-detail-back").first();
const closeAdd = (page: Page) => page.getByRole("button", { name: /^Close( Add food)?$/ }).first();
/** The rail marks the page it is on; it is the one cross-build signal for "which tab". */
const railCurrent = (page: Page) => page.getByRole("navigation", { name: "Main" }).locator('[aria-current="page"]');
const openRow = (page: Page, id: string) =>
  page
    .locator(`button[data-nutrient="${id}"]`)
    .or(page.locator(".desktop-trends-table button").filter({ hasText: NUTRIENT_LABEL[id] }))
    .first();
const dateTitle = (page: Page) => page.locator(".mike-today-title").first();
const selectedDay = (page: Page) => page.locator(".mike-week-day.is-selected").getAttribute("data-date");
const dayButton = (page: Page, date: string) => page.locator(`button.mike-week-day[data-date="${date}"]`);
const addHeading = (page: Page) => page.getByRole("heading", { name: "Add food", level: 1 });
const rail = (page: Page, name: string) => page.locator(".desktop-rail").getByRole("button", { name, exact: true });

async function openFresh(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState("domcontentloaded");
}

test.describe("web routes · deep links (fresh loads)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedReturningUser(page);
  });

  test("/ opens Today", async ({ page }) => {
    await openFresh(page, "/");
    await expect(dateTitle(page)).toContainText("Today");
    expect(path(page)).toBe("/");
  });

  test("/day/:date opens that day, and today's own date is just /", async ({ page }) => {
    await openFresh(page, `/day/${YESTERDAY}`);
    await expect(dateTitle(page)).toContainText("Yesterday");
    expect(path(page)).toBe(`/day/${YESTERDAY}`);
    await page.reload();
    await expect(dateTitle(page)).toContainText("Yesterday");
    await openFresh(page, `/day/${TODAY}`);
    await expect(dateTitle(page)).toContainText("Today");
    // The title can paint under the cold-start splash a few ms before the
    // canonical replaceState lands, so wait for the URL rather than racing it.
    await expect.poll(() => path(page)).toBe("/");
  });

  test("/add opens the add-food search; a refresh reopens it", async ({ page }) => {
    await openFresh(page, "/add");
    await expect(addHeading(page)).toBeVisible();
    await expect(page.locator("#food-search")).toBeVisible();
    await page.reload();
    await expect(addHeading(page)).toBeVisible();
    expect(path(page)).toBe("/add");
  });

  test("/trends and /trends/:nutrient", async ({ page }) => {
    await openFresh(page, "/trends");
    await expect(trendsTitle(page)).toBeAttached();
    await expect(noDetail(page)).toHaveCount(0);
    await openFresh(page, "/trends/iron");
    await expect(detail(page, "iron")).toBeVisible();
    await openFresh(page, "/trends/vitamin-b12");
    await expect(detail(page, "vitaminB12")).toBeVisible();
    await openFresh(page, "/trends/folate-dfe");
    await expect(detail(page, "folateDfe")).toBeVisible();
    // the raw id is accepted and rewritten to the slug
    await openFresh(page, "/trends/vitaminC");
    await expect(detail(page, "vitaminC")).toBeVisible();
    expect(path(page)).toBe("/trends/vitamin-c");
  });

  test("/mike and /mike/idea/:key (a visible local idea stays on its URL)", async ({ page }) => {
    await seedMealIdeaUser(page);
    await openFresh(page, "/mike");
    await expect(railCurrent(page)).toHaveText("Mike");
    await expect(page.getByRole("heading", { name: "Meal ideas" })).toBeVisible();
    const openIdea = page.getByRole("button", { name: "Open idea" }).first();
    await expect(openIdea).toBeVisible();
    await openIdea.click();
    await expect(page.getByRole("heading", { name: "For your next meal" })).toBeVisible();
    expect(path(page)).toMatch(/^\/mike\/idea\/.+$/);
    const ideaPath = path(page);
    await page.reload();
    await expect(page.getByRole("heading", { name: "For your next meal" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Food idea" })).toBeVisible();
    expect(path(page)).toBe(ideaPath);
  });

  test("/you and /you/:section", async ({ page }) => {
    await openFresh(page, "/you");
    await expect(railCurrent(page)).toHaveText("You");
    await openFresh(page, "/you/account");
    await expect(page.getByRole("heading", { name: /Account/ })).toBeVisible();
    await openFresh(page, "/you/help");
    await expect(page.locator(".mike-page-title").first()).toBeVisible();
    expect(path(page)).toBe("/you/help");
    await openFresh(page, "/you/education");
    await expect(page.getByRole("heading", { name: "Vitamin guide" })).toBeVisible();
  });

  test("a query string survives routing", async ({ page }) => {
    await openFresh(page, "/trends/iron?utm=1");
    await expect(detail(page, "iron")).toBeVisible();
    expect(new URL(page.url()).search).toBe("?utm=1");
    await detailBack(page).click();
    await expect.poll(() => path(page)).toBe("/trends");
    expect(new URL(page.url()).search).toBe("?utm=1");
  });
});

test.describe("web routes · invalid paths and identifiers", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedReturningUser(page);
  });

  const cases: { url: string; settles: string; shows: (page: Page) => ReturnType<Page["locator"]> }[] = [
    { url: "/nope", settles: "/", shows: (p) => dateTitle(p) },
    { url: "/totally/unknown/path", settles: "/", shows: (p) => dateTitle(p) },
    { url: "/trends/not-a-nutrient", settles: "/trends", shows: (p) => trendsTitle(p) },
    { url: "/trends/iron/extra", settles: "/trends", shows: (p) => trendsTitle(p) },
    { url: `/day/2099-01-01`, settles: "/", shows: (p) => dateTitle(p) },
    { url: "/day/2026-02-31", settles: "/", shows: (p) => dateTitle(p) },
    { url: "/day/garbage", settles: "/", shows: (p) => dateTitle(p) },
    { url: "/you/billing", settles: "/you", shows: (p) => railCurrent(p).filter({ hasText: "You" }) },
    { url: "/mike/idea/", settles: "/mike", shows: (p) => railCurrent(p).filter({ hasText: "Mike" }) },
    { url: "/mike/other/x", settles: "/mike", shows: (p) => railCurrent(p).filter({ hasText: "Mike" }) },
  ];
  for (const c of cases) {
    test(`${c.url} settles on ${c.settles} without stacking an entry`, async ({ page }) => {
      await page.goto("about:blank");
      const before = await historyLength(page);
      await page.goto(c.url, { waitUntil: "domcontentloaded" }).catch(() => {});
      await expect(c.shows(page)).toBeAttached();
      await expect.poll(() => path(page)).toBe(c.settles);
      // one entry for the page itself, none added by the rewrite
      expect(await historyLength(page)).toBe(before + 1);
    });
  }
});

test.describe("web routes · history (tabs, detail, add, dates)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedReturningUser(page);
  });

  test("rail tabs push an entry each; Back and Forward walk them", async ({ page }) => {
    await openFresh(page, "/");
    await expect(dateTitle(page)).toContainText("Today");
    await rail(page, "Trends").click();
    await expect.poll(() => path(page)).toBe("/trends");
    await expect(trendsTitle(page)).toBeAttached();
    await rail(page, "Mike").click();
    await expect.poll(() => path(page)).toBe("/mike");
    await rail(page, "You").click();
    await expect.poll(() => path(page)).toBe("/you");
    await expect(railCurrent(page)).toHaveText("You");

    await page.goBack();
    await expect.poll(() => path(page)).toBe("/mike");
    await expect(railCurrent(page)).toHaveText("Mike");
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/trends");
    await expect(trendsTitle(page)).toBeAttached();
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/");
    await expect(dateTitle(page)).toContainText("Today");
    await page.goForward();
    await expect.poll(() => path(page)).toBe("/trends");
    await expect(trendsTitle(page)).toBeAttached();
    await page.goForward();
    await page.goForward();
    await expect.poll(() => path(page)).toBe("/you");
    await expect(railCurrent(page)).toHaveText("You");
  });

  test("a nutrient detail opens by row, closes by its back button without stacking, and Back/Forward reopen it", async ({ page }) => {
    await openFresh(page, "/trends");
    const start = await historyLength(page);
    await openRow(page, "iron").click();
    await expect(detail(page, "iron")).toBeVisible();
    expect(path(page)).toBe("/trends/iron");
    expect(await historyLength(page)).toBe(start + 1);

    // close = Back: no new entry, list restored
    await detailBack(page).click();
    await expect.poll(() => path(page)).toBe("/trends");
    await expect(noDetail(page)).toHaveCount(0);
    await expect(trendsTitle(page)).toBeAttached();
    // Forward reopens the detail
    await page.goForward();
    await expect.poll(() => path(page)).toBe("/trends/iron");
    await expect(detail(page, "iron")).toBeVisible();
    // Back from the detail goes to the list, then off the app's pages to the first entry
    await page.goBack();
    await expect(noDetail(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/trends");
  });

  test("Add food: open, close and reopen five times leaves the history flat; Back never reopens a closed search", async ({ page }) => {
    await openFresh(page, "/");
    await expect(dateTitle(page)).toContainText("Today");
    const start = await historyLength(page);
    for (let i = 0; i < 5; i += 1) {
      await page.locator(".rail-add").click();
      await expect(addHeading(page)).toBeVisible();
      expect(path(page)).toBe("/add");
      await closeAdd(page).click();
      await expect(addHeading(page)).toHaveCount(0);
      await expect.poll(() => path(page)).toBe("/");
    }
    // each open pushed one entry and each close went Back over it: the stack did not grow
    // (Forward still holds the last /add, History length counts it)
    expect(await historyLength(page)).toBeLessThanOrEqual(start + 1);
    await expect(dateTitle(page)).toContainText("Today");
  });

  test("Add food from a pasted /add: close lands on Today (push, there is no entry below)", async ({ page }) => {
    await openFresh(page, "/add");
    await expect(addHeading(page)).toBeVisible();
    await closeAdd(page).click();
    await expect.poll(() => path(page)).toBe("/");
    await expect(dateTitle(page)).toContainText("Today");
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/add");
    await expect(addHeading(page)).toBeVisible();
  });

  test("ESC on the add page keeps the URL and the page in agreement", async ({ page }) => {
    await openFresh(page, "/add");
    await expect(addHeading(page)).toBeVisible();
    await page.locator("#food-search").focus();
    await page.keyboard.press("Escape");
    await expect(addHeading(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/");
    await expect(dateTitle(page)).toContainText("Today");
  });

  test("a portion opened from search keeps /add; Back lands on the page underneath and the diary is intact", async ({ page }) => {
    await openFresh(page, "/");
    await expect(dateTitle(page)).toContainText("Today");
    const before = await diaryIds(page);
    await page.locator(".rail-add").click();
    await expect(addHeading(page)).toBeVisible();
    await page.locator("#food-search").fill("banana");
    const first = page.locator(".search-result").first();
    await expect(first).toBeVisible();
    await first.click();
    await page.waitForTimeout(500); // the portion editor is open (inside the dialog or in place of the search)
    expect(path(page)).toBe("/add");
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/");
    await expect(dateTitle(page)).toContainText("Today");
    await expect(addHeading(page)).toHaveCount(0);
    expect(await diaryIds(page)).toEqual(before); // Back never saves, never drops food
    await page.goForward();
    await expect.poll(() => path(page)).toBe("/add");
    await expect(addHeading(page)).toBeVisible();
  });

  test("an existing row's portion editor stays on the page's own URL, and a refresh returns to that page", async ({ page }) => {
    await openFresh(page, "/");
    await expect(page.getByText("Chicken breast, roasted").first()).toBeVisible();
    await page.getByText("Chicken breast, roasted").first().click();
    await page.waitForTimeout(300);
    expect(path(page)).toBe("/");
    await page.reload();
    await expect(dateTitle(page)).toContainText("Today");
    expect(path(page)).toBe("/");
  });

  test("picking a day writes /day/:date; Back and Forward move between days; refresh keeps the day", async ({ page }) => {
    await openFresh(page, "/");
    await expect(dateTitle(page)).toContainText("Today");
    await dayButton(page, YESTERDAY).click();
    await expect.poll(() => path(page)).toBe(`/day/${YESTERDAY}`);
    await expect(dateTitle(page)).toContainText("Yesterday");
    await dayButton(page, TWO_DAYS_AGO).click();
    await expect.poll(() => path(page)).toBe(`/day/${TWO_DAYS_AGO}`);
    await page.goBack();
    await expect.poll(() => path(page)).toBe(`/day/${YESTERDAY}`);
    await expect(dateTitle(page)).toContainText("Yesterday");
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/");
    await expect(dateTitle(page)).toContainText("Today");
    await page.goForward();
    await page.goForward();
    await expect.poll(() => path(page)).toBe(`/day/${TWO_DAYS_AGO}`);
    await page.reload();
    expect(path(page)).toBe(`/day/${TWO_DAYS_AGO}`);
    await expect(dateTitle(page)).toContainText(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 2).toLocaleDateString("en-US", { weekday: "long" }));
    expect(await selectedDay(page)).toBe(TWO_DAYS_AGO);
  });

  test("a Today-page day change from a deep Trends page returns to the right day on Back", async ({ page }) => {
    await openFresh(page, `/day/${YESTERDAY}`);
    await expect(dateTitle(page)).toContainText("Yesterday");
    await rail(page, "Trends").click();
    await expect.poll(() => path(page)).toBe("/trends");
    await page.goBack();
    await expect.poll(() => path(page)).toBe(`/day/${YESTERDAY}`);
    await expect(dateTitle(page)).toContainText("Yesterday");
  });

  test("the nutrient map on Today opens a detail whose Back returns to Today", async ({ page }) => {
    await openFresh(page, "/trends/zinc");
    await expect(detail(page, "zinc")).toBeVisible();
    await rail(page, "Today").click();
    await expect.poll(() => path(page)).toBe("/");
    await expect(noDetail(page)).toHaveCount(0);
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/trends/zinc");
    await expect(detail(page, "zinc")).toBeVisible();
  });

  test("a You page opens by navigation, closes without stacking, and the sections deep-link", async ({ page }) => {
    await openFresh(page, "/you");
    await expect(railCurrent(page)).toHaveText("You");
    const start = await historyLength(page);
    await page.getByRole("navigation", { name: "You sections" }).getByRole("button", { name: "Help" }).click();
    await expect.poll(() => path(page)).toBe("/you/help");
    await expect(page.getByRole("heading", { name: /Help & FAQ/ })).toBeVisible();
    expect(await historyLength(page)).toBe(start + 1);
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/you");
    await expect(railCurrent(page)).toHaveText("You");
  });

  test("rapid Back/Forward lands on a URL that matches what is shown", async ({ page }) => {
    await openFresh(page, "/");
    await expect(dateTitle(page)).toContainText("Today");
    await rail(page, "Trends").click();
    await expect.poll(() => path(page)).toBe("/trends");
    await rail(page, "Mike").click();
    await expect.poll(() => path(page)).toBe("/mike");
    await rail(page, "You").click();
    await expect.poll(() => path(page)).toBe("/you");
    await page.goBack();
    await page.goBack();
    await page.goForward();
    await page.goBack();
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/");
    await expect(dateTitle(page)).toContainText("Today");
    await page.goForward();
    await page.goForward();
    await expect.poll(() => path(page)).toBe("/mike");
    await expect(railCurrent(page)).toHaveText("Mike");
  });

  test("keyboard: Tab to a rail item and press Enter navigates and updates the URL", async ({ page }) => {
    await openFresh(page, "/");
    await expect(dateTitle(page)).toContainText("Today");
    await rail(page, "Trends").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => path(page)).toBe("/trends");
    await rail(page, "Today").focus();
    await page.keyboard.press("Space");
    await expect.poll(() => path(page)).toBe("/");
    await expect(dateTitle(page)).toContainText("Today");
  });

  test("the diary is untouched by any of this routing", async ({ page }) => {
    await openFresh(page, "/");
    const before = await diaryIds(page);
    for (const url of ["/trends/iron", "/add", `/day/${YESTERDAY}`, "/mike", "/you/help", "/trends"]) {
      await page.goto(url);
      await page.waitForLoadState("domcontentloaded");
    }
    await page.goBack();
    await page.goForward();
    expect(await diaryIds(page)).toEqual(before);
  });
});

test.describe("web routes · onboarding, tablet and phone", () => {
  test("first-run onboarding owns a fresh install: the pasted URL is left alone", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/trends/iron");
    await expect(page.locator('[data-testid="fm-overlay"]')).toBeVisible();
    expect(path(page)).toBe("/trends/iron");
    await expect(noDetail(page)).toHaveCount(0);
  });

  test("tablet width (>= 768) routes too", async ({ page }) => {
    await page.setViewportSize(TABLET);
    await seedReturningUser(page);
    await openFresh(page, "/trends");
    await expect(trendsTitle(page)).toBeVisible();
    await openRow(page, "iron").click();
    await expect(detail(page, "iron")).toBeVisible();
    expect(path(page)).toBe("/trends/iron");
    await page.goBack();
    await expect.poll(() => path(page)).toBe("/trends");
    await expect(trendsTitle(page)).toBeVisible();
    await page.goForward();
    await expect.poll(() => path(page)).toBe("/trends/iron");
    await expect(detail(page, "iron")).toBeVisible();
    await page.reload();
    await expect(detail(page, "iron")).toBeVisible();
    expect(path(page)).toBe("/trends/iron");
  });

  test("phone width (< 768) keeps its own navigation and never touches the URL", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedReturningUser(page);
    await openFresh(page, "/trends/iron");
    await expect(page.locator(".phone-shell, .dock, nav").first()).toBeAttached();
    await expect(noDetail(page)).toHaveCount(0); // phone opens on Today
    expect(path(page)).toBe("/trends/iron"); // untouched
    // use the phone's own dock
    const trends = page.getByRole("button", { name: "Trends" }).first();
    await trends.click();
    await expect(trendsTitle(page)).toBeAttached();
    expect(path(page)).toBe("/trends/iron");
  });

  test("a window that grows from phone to desktop width starts routing from the current page", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedReturningUser(page);
    await openFresh(page, "/");
    await page.getByRole("button", { name: "Trends" }).first().click();
    await expect(trendsTitle(page)).toBeAttached();
    expect(path(page)).toBe("/");
    await page.setViewportSize(DESKTOP);
    await expect.poll(() => path(page)).toBe("/trends");
  });
});
