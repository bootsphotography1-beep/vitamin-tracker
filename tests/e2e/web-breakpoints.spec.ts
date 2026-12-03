import { expect, test, type Page } from "@playwright/test";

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

test("tablet context drawer is touch and keyboard dismissible", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openReturningApp(page);
  const panel = page.getByRole("complementary", { name: "Today so far" });
  await expect(panel).toBeHidden();
  const toggle = page.getByRole("button", { name: "Today so far" });
  await toggle.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.getByRole("button", { name: "Close Today so far" }).click();
  await expect(panel).toBeHidden();
});

test("screen tree and its search draft survive crossing 1024px", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openReturningApp(page);
  await page.locator(".desktop-rail").getByRole("button", { name: "Add food", exact: true }).click();
  const search = page.getByLabel("Search foods");
  await search.fill("tablet draft");
  await search.evaluate((element) => { (element as HTMLElement).dataset.testIdentity = "before-breakpoint"; });
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(page.getByLabel("Search foods")).toHaveValue("tablet draft");
  await expect(page.getByLabel("Search foods")).toHaveAttribute("data-test-identity", "before-breakpoint");
});
