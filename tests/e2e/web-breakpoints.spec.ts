import { expect, test } from "@playwright/test";

async function openReturningApp(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await page.getByTestId("fm-do-this-later").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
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
  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  const search = page.getByLabel("Search foods");
  await search.fill("tablet draft");
  await search.evaluate((element) => { (element as HTMLElement).dataset.testIdentity = "before-breakpoint"; });
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(page.getByLabel("Search foods")).toHaveValue("tablet draft");
  await expect(page.getByLabel("Search foods")).toHaveAttribute("data-test-identity", "before-breakpoint");
});

