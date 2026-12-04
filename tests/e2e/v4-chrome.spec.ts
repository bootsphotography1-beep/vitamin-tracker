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
 *  A fresh install opens on the first-run walkthrough (Welcome, 102:2401),
 *  so every check here first leaves it the way the design offers: "Do this
 *  later". That records nothing and invents no diary — the shell behind the
 *  walkthrough is simply the app's normal returning state. */
async function openApp(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await page.getByTestId("fm-do-this-later").click();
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

  // Nothing typed: no clear action to reach for.
  await expect(clear).toHaveCount(0);
  await expect(curatedBanana).toBeVisible();

  await field.fill("oats");
  await expect(page.getByText("Rolled oats, dry", { exact: true })).toBeVisible();
  // The curated Banana is not an oats match. (A USDA oatmeal record that
  // mentions bananas IS one, and must not be mistaken for the curated row.)
  await expect(curatedBanana).toHaveCount(0);
  await expect(clear).toBeVisible();

  await clear.click();
  await expect(field).toHaveValue("");
  await expect(clear).toHaveCount(0);
  // The unfiltered list is back.
  await expect(curatedBanana).toBeVisible();
});

test("the search field is labelled and shows a visible keyboard focus ring", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await openSearch(page);

  const field = page.getByLabel("Search foods");
  await focusSearchWithKeyboard(page);
  await expect(field).toBeFocused();

  const focus = await page.evaluate(() => {
    const el = document.getElementById("food-search");
    if (!el) return null;
    const style = getComputedStyle(el);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
  });
  expect(focus).not.toBeNull();
  expect(focus!.style).not.toBe("none");
  expect(focus!.width).toBeGreaterThanOrEqual(2);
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

  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport");
    if (vp) (vp as HTMLElement).scrollTop = (vp as HTMLElement).scrollHeight;
  });

  const save = await page.getByRole("button", { name: "Save custom food" }).boundingBox();
  const dock = await page.locator(".bottom-nav").boundingBox();
  expect(save).not.toBeNull();
  expect(dock).not.toBeNull();
  expect(save!.y + save!.height).toBeLessThanOrEqual(dock!.y);
});

test("a 320px wide phone viewport has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openApp(page);
  await expect(page.getByText("Start with your next meal")).toBeVisible();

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
