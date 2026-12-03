import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** Desktop and tablet shell: rail parent highlight, context panel, Add food
 *  keyboard flow, width fit and persisted appearance (plan W-11). */

async function openReturningApp(page: Page) {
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
  });
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible();
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("rail highlights the parent section for its sub-pages", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openReturningApp(page);
  const rail = page.getByRole("navigation", { name: "Main" });
  await expect(rail.getByRole("button", { name: "Today" })).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "You" }).click();
  await expect(rail.getByRole("button", { name: "You" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("main", { name: "You" })).toBeVisible();
  await expect(page.locator("#desktop-context")).toHaveAttribute("aria-label", "This browser");
  await rail.getByRole("button", { name: "Trends" }).click();
  await expect(rail.getByRole("button", { name: "Trends" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#desktop-context")).toHaveAttribute("aria-label", "Trends filters");
  await expectNoHorizontalScroll(page);
});

test("A opens Add food, Escape closes it and returns focus to the invoker", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openReturningApp(page);
  await page.locator(".desktop-rail").getByRole("button", { name: "Today", exact: true }).focus();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".desktop-rail").getByRole("button", { name: "Today", exact: true })).toBeFocused();
});

test("typing a letter in a field does not open Add food", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openReturningApp(page);
  await page.locator(".desktop-rail").getByRole("button", { name: "Add food", exact: true }).click();
  const search = page.getByLabel("Search foods");
  await search.fill("");
  await search.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeHidden();
  await page.locator(".desktop-rail").getByRole("button", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Create food" }).focus();
  await page.keyboard.press("a");
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("tablet context drawer keeps the Today so far name and closes on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openReturningApp(page);
  const toggle = page.getByRole("button", { name: "Today so far", exact: true });
  await toggle.click();
  await expect(page.getByRole("complementary", { name: "Today so far" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
});

test("shell fits 1024, 1280 and 1440 without horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await openReturningApp(page);
  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalScroll(page);
  }
});

test("saved desktop appearance applies on load and never on the phone", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("mike:web-appearance", "dark"));
  await page.setViewportSize({ width: 1280, height: 900 });
  await openReturningApp(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
});

test("Today shell has no serious or critical accessibility violations", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await openReturningApp(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.length} nodes`)).toEqual([]);
});
