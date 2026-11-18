import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* v4 evidence. Every image is a fresh viewport capture taken after the
   scroll position is reset and any toast has gone, so the chrome can be
   compared against the design board. Nothing here overwrites the earlier
   v2/v3 evidence, which lives in its own directories.

   v5 (2026-11-16): the accepted, primary-inspected v4 screenshots live in
   docs/verification/v4/*.png and must never be regenerated. This spec now
   writes its own runs directory (docs/verification/v4-capture/), mirroring
   how v2-capture.spec.ts already writes to docs/verification/v3-capture/. */
const VER = runDir("v4-capture");

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

async function clearDiary(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

async function loadSample(page: Page) {
  await clearDiary(page);
  const tab = page.getByRole("button", { name: "You", exact: true }).or(page.getByRole("button", { name: "Preferences", exact: true }));
  await tab.first().click();
  await page.getByRole("button", { name: "Load sample diary" }).click();
  await page.getByText("Sample diary loaded").waitFor();
}

async function resetView(page: Page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const vp = document.querySelector(".scroll-viewport") || document.querySelector(".desktop-main-inner");
    if (vp) (vp as HTMLElement).scrollTop = 0;
  });
}

/** Wait until the page has settled and the browser has painted a frame, so
 *  an icon that is still decoding is not missing from the capture. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function noToast(page: Page) {
  await expect(page.locator(".toast")).not.toBeVisible({ timeout: 8000 });
}

async function capture(page: Page, name: string) {
  await resetView(page);
  await noToast(page);
  await settle(page);
  await page.screenshot({ path: `${VER}/${name}.png` });
}

async function openSearchWithQuery(page: Page, query: string) {
  await page.getByRole("button", { name: "Add food" }).first().click();
  const field = page.getByLabel("Search foods");
  await field.fill(query);
  await expect(page.getByText("Rolled oats, dry")).toBeVisible();
  // The filled state is shown at rest; the focus ring has its own capture.
  await field.blur();
  return field;
}

async function openCustomFood(page: Page) {
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByRole("button", { name: "Create a custom food" }).click();
  await expect(page.getByText("Create a food")).toBeVisible();
}

test("v4 diary, light", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByText("5 foods logged")).toBeVisible();
  await capture(page, "v4-diary-light");
});

test("v4 diary, dark", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByText("5 foods logged")).toBeVisible();
  await capture(page, "v4-diary-dark");
});

test("v4 search, light", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await clearDiary(page);
  await openSearchWithQuery(page, "oats");
  await capture(page, "v4-search-light");
});

test("v4 search, dark", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await clearDiary(page);
  await openSearchWithQuery(page, "oats");
  await capture(page, "v4-search-dark");
});

test("v4 custom food, light", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await clearDiary(page);
  await openCustomFood(page);
  await capture(page, "v4-custom-food-light");
});

test("v4 custom food, dark", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await clearDiary(page);
  await openCustomFood(page);
  await capture(page, "v4-custom-food-dark");
});

test("v4 nutrients, light", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await loadSample(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByText("Your nutrients")).toBeVisible();
  await capture(page, "v4-nutrients-light");
});

test("v4 nutrients, dark", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await loadSample(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByText("Your nutrients")).toBeVisible();
  await capture(page, "v4-nutrients-dark");
});

test("v4 focused search, light", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await clearDiary(page);
  const field = await openSearchWithQuery(page, "oats");
  await page.getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.press("Tab");
  await expect(field).toBeFocused();
  await page.keyboard.press("End");
  await capture(page, "v4-search-focus-light");
});

test("v4 focused search, dark", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await clearDiary(page);
  const field = await openSearchWithQuery(page, "oats");
  await page.getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.press("Tab");
  await expect(field).toBeFocused();
  await page.keyboard.press("End");
  await capture(page, "v4-search-focus-dark");
});

test("v4 narrow phone, 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
  await clearDiary(page);
  await expect(page.getByText("Start with your next meal")).toBeVisible();
  await capture(page, "v4-narrow-320-light");
});

test("v4 desktop, light", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.emulateMedia({ colorScheme: "light" });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByText("Your diary")).toBeVisible();
  await capture(page, "v4-desktop-light");
});

test("v4 desktop, dark", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.emulateMedia({ colorScheme: "dark" });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByText("Your diary")).toBeVisible();
  await capture(page, "v4-desktop-dark");
});

test("v4 end of scroll, the last form control sits above the dock", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await clearDiary(page);
  await openCustomFood(page);
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport");
    if (vp) (vp as HTMLElement).scrollTop = (vp as HTMLElement).scrollHeight;
  });
  await expect(page.getByRole("button", { name: "Save custom food" })).toBeVisible();
  await noToast(page);
  await settle(page);
  await page.screenshot({ path: `${VER}/v4-end-of-scroll-form-light.png` });
});

test("v4 end of scroll, dark", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await clearDiary(page);
  await openCustomFood(page);
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport");
    if (vp) (vp as HTMLElement).scrollTop = (vp as HTMLElement).scrollHeight;
  });
  await expect(page.getByRole("button", { name: "Save custom food" })).toBeVisible();
  await noToast(page);
  await settle(page);
  await page.screenshot({ path: `${VER}/v4-end-of-scroll-form-dark.png` });
});
