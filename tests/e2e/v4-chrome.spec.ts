import { expect, test, type Page } from "@playwright/test";

/* Behaviour checks for the v4 chrome: the quiet search field, the wordmark
   header, the two system colour schemes, the floating dock clearance and the
   narrow viewport. These assert what a user can observe, not how the
   stylesheet is written. */

async function clearDiary(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

async function openSearch(page: Page) {
  await page.getByRole("button", { name: "Add food" }).first().click();
  await expect(page.getByLabel("Search foods")).toBeVisible();
}

/** The search field, reached the way a keyboard user reaches it. */
async function focusSearchWithKeyboard(page: Page) {
  await page.getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.press("Tab");
}

test("search filters as you type and the clear action empties the field", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await openSearch(page);

  const field = page.getByLabel("Search foods");
  const clear = page.getByRole("button", { name: "Clear search" });

  // Nothing typed: no clear action to reach for.
  await expect(clear).toHaveCount(0);

  await field.fill("oats");
  await expect(page.getByText("Rolled oats, dry")).toBeVisible();
  await expect(page.getByText("Banana")).toHaveCount(0);
  await expect(clear).toBeVisible();

  await clear.click();
  await expect(field).toHaveValue("");
  await expect(clear).toHaveCount(0);
  // The unfiltered list is back.
  await expect(page.getByText("Banana")).toBeVisible();
});

test("the search field is labelled and shows a visible keyboard focus ring", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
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

test("the header carries the Mike wordmark and nothing else", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);

  const header = page.locator("header.app-header");
  await expect(header).toHaveText("Mike");
  await expect(header.locator("img")).toHaveCount(0);
  await expect(page.getByText("Preview", { exact: true })).toHaveCount(0);
});

test("the system colour scheme changes the page and keeps the search quiet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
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
  await clearDiary(page);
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
  await clearDiary(page);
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
