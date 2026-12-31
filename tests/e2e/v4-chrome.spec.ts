import { expect, test, type Page } from "@playwright/test";

/* Behaviour checks for the v4 chrome, against the SHIPPED first-launch
 * design (docs/design/mike-daily-flow/README.md · editable board
 * EZYeeAQZ3xFsG8owT7WDih):
 *
 *   Welcome  102:2401  the first run opens with Log a meal, Personalize
 *                      nutrition and Do this later.
 *   Header   102:3593  ONE standing Mike replaces the text wordmark.
 *   Search   102:2962  the quiet search field over the curated rows and the
 *                      expanded USDA coverage.
 *
 * These assert what a user can observe, not how the stylesheet is written. */

/** Open the app the way a returning person finds it.
 *
 *  The first-run walkthrough (`FirstMealWelcome`, now "Get started" / "Sign in"
 *  only — the old "Do this later" button is gone) opens on a fresh install.
 *  Every check here is about the shell behind it, so the storage is seeded
 *  with a finished first-meal state (same seed as web-add-food.spec.ts). That
 *  records nothing and invents no diary. */
async function openApp(page: Page) {
  await page.addInitScript(() => {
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
    const claimedAt = new Date().toISOString();
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({
      variant: "claim", firstShownAt: claimedAt, dismissedAt: claimedAt, claimedAt,
    }));
  });
  await page.goto("/");
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
}

async function openSearch(page: Page) {
  await page.getByRole("button", { name: "Add food" }).first().click();
  await expect(page.getByLabel("Search foods")).toBeVisible();
}

/** The search field, reached the way a keyboard user reaches it. */
async function focusSearchWithKeyboard(page: Page) {
  await page.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Tab");
}

test("search filters as you type and the clear action empties the field", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await openSearch(page);

  const field = page.getByLabel("Search foods");
  const clear = page.getByRole("button", { name: "Clear search" });
  /* The curated row is the ONLY row named exactly "Banana". The expanded
     USDA coverage carries many names that merely CONTAIN the word — baby
     food among them — so the curated row is named exactly, never by a
     substring that would catch the rest. */
  const curatedBanana = page.getByText("Banana", { exact: true });
  const rows = page.locator("[data-result-row]");
  const ids = () => rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-result-row")));

  // Nothing typed: no clear action to reach for, and one short screen of foods.
  await expect(clear).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  const untyped = await ids();
  expect(untyped.length).toBeLessThanOrEqual(8);

  await field.fill("banana");
  await expect(curatedBanana).toBeVisible();

  await field.fill("oats");
  await expect(rows.filter({ has: page.locator(".afs-name", { hasText: /^Rolled oats, dry$/ }) })).toBeVisible();
  // The curated Banana is not an oats match. (A USDA oatmeal record that
  // mentions bananas IS one, and must not be mistaken for the curated row.)
  await expect(curatedBanana).toHaveCount(0);
  await expect(clear).toBeVisible();

  await clear.click();
  await expect(field).toHaveValue("");
  await expect(clear).toHaveCount(0);
  // The list from before typing is back.
  await expect.poll(ids).toEqual(untyped);
});

test("the search field is labelled and shows a visible keyboard focus ring", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await openSearch(page);

  const field = page.getByLabel("Search foods");
  await focusSearchWithKeyboard(page);
  await expect(field).toBeFocused();

  // The input's own outline is removed on purpose (`.search-input:focus`); the
  // visible ring is the 2px inset box-shadow drawn on its `.search-field`
  // container while focus is within it (`.search-row .search-field:focus-within`).
  // The ring eases in over 140ms (`transition: box-shadow`), so poll the
  // settled value rather than reading it the instant focus lands.
  const field$ = page.locator(".search-field:has(#food-search)");
  const readRing = () =>
    field$.evaluate((el) => {
      const shadow = getComputedStyle(el).boxShadow;
      // box-shadow lengths read: offset-x, offset-y, blur, spread.
      const lengths = [...shadow.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => parseFloat(m[1]));
      return { shadow, spread: lengths[3] ?? 0 };
    });
  await expect.poll(async () => (await readRing()).spread, { timeout: 2_000 }).toBeGreaterThanOrEqual(2);
  const ring = await readRing();
  expect(ring.shadow, "focused search field shows an inset ring").toMatch(/inset/);
});

test("the header carries only the profile avatar, at top right: no mascot, wordmark or streak", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Seeded rather than walked through: the first-run walkthrough is not the subject here.
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/");

  const header = page.locator("header.app-header");
  await expect(header).toHaveCount(1);

  // The standing mascot, the wordmark and the section context are gone.
  await expect(page.getByTestId("ms-header-mascot")).toHaveCount(0);
  await expect(header.locator("svg.ms-header-art")).toHaveCount(0);
  await expect(header.locator(".app-title")).toHaveCount(0);
  await expect(header.locator(".mike-header-section")).toHaveCount(0);
  await expect(page.getByTestId("tracking-streaks")).toHaveCount(0);

  // The profile avatar is the one control, pinned to the top right.
  await expect(header.locator("button")).toHaveCount(1);
  const avatar = page.getByTestId("header-profile-avatar");
  await expect(avatar).toBeVisible();
  const avatarBox = await avatar.boundingBox();
  const headerBox = await header.boundingBox();
  expect(avatarBox).not.toBeNull();
  expect(headerBox).not.toBeNull();
  expect(avatarBox!.x + avatarBox!.width).toBeGreaterThanOrEqual(390 - 24);
  expect(avatarBox!.y).toBeGreaterThanOrEqual(headerBox!.y);
  expect(avatarBox!.y + avatarBox!.height).toBeLessThanOrEqual(headerBox!.y + headerBox!.height);
  await expect(header.locator("img")).toHaveCount(0);
});

test("the system colour scheme changes the page and keeps the search quiet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await openSearch(page);

  const read = () =>
    page.evaluate(() => {
      const field = document.querySelector(".search-field");
      const input = document.getElementById("food-search");
      return {
        canvas: getComputedStyle(document.body).backgroundColor,
        search: field ? getComputedStyle(field).backgroundColor : "",
        text: input ? getComputedStyle(input).color : "",
      };
    });

  await page.emulateMedia({ colorScheme: "light" });
  const light = await read();
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await read();

  expect(dark.canvas).not.toBe(light.canvas);
  expect(dark.search).not.toBe(light.search);
  expect(dark.text).not.toBe(light.text);

  // A dark page must not fall back to a bright white search box.
  expect(dark.search).not.toBe("rgb(255, 255, 255)");
});

test("the last form control scrolls clear of the floating dock", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await openSearch(page);
  await page.getByRole("button", { name: "Create a custom food" }).click();
  await expect(page.getByText("Create a food")).toBeVisible();

  // The custom-food form lives in the Add-food sheet, which has its own
  // `.scroll-viewport` (the app shell's is the first match on the page), so
  // scroll the sheet's scroller that actually contains the Save button.
  await page.getByRole("button", { name: "Save food" }).evaluate((btn) => {
    const vp = btn.closest<HTMLElement>(".scroll-viewport");
    if (vp) vp.scrollTop = vp.scrollHeight;
  });

  const save = await page.getByRole("button", { name: "Save food" }).boundingBox();
  const dock = await page.locator(".bottom-nav").boundingBox();
  expect(save).not.toBeNull();
  expect(dock).not.toBeNull();
  expect(save!.y + save!.height).toBeLessThanOrEqual(dock!.y);
});

test("a 320px wide phone viewport has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openApp(page);
  // The first-run Today copy changed; the Meals section is the stable anchor
  // that Today has rendered at this width.
  await expect(page.getByTestId("today-meals")).toBeVisible();

  const widths = await page.evaluate(() => {
    const shell = document.querySelector(".phone-shell");
    const dock = document.querySelector(".bottom-nav");
    return {
      inner: window.innerWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      shell: shell ? shell.scrollWidth : 0,
      dockRight: dock ? dock.getBoundingClientRect().right : 0,
    };
  });

  expect(widths.document).toBeLessThanOrEqual(widths.inner);
  expect(widths.body).toBeLessThanOrEqual(widths.inner);
  expect(widths.shell).toBeLessThanOrEqual(widths.inner);
  expect(widths.dockRight).toBeLessThanOrEqual(widths.inner);
});
