import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

async function prepareDesktop(page: import("@playwright/test").Page, width = 1280, colorScheme: "light" | "dark" = "light") {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
  await page.addInitScript(() => {
    const now = new Date();
    localStorage.setItem("mike:streak-committed-date:v1", `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`);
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
}

test("desktop Add food uses a split modal and supports the result-to-portion keyboard flow", async ({ page }) => {
  await prepareDesktop(page);
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
  await opener.focus();
  await expect(opener).toBeFocused();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Results" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Recent" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Saved portions" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Mine" })).toBeVisible();
  await expect(dialog.getByRole("complementary", { name: "Portion details" })).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search foods" });
  await expect(search).toBeFocused();
  await search.fill("banana");
  const result = dialog.locator("[data-result-row]").first();
  await expect(result).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(result).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("complementary", { name: "Portion details" }).locator(".desktop-portion")).toBeVisible();
  await expect(dialog.getByRole("complementary", { name: "Portion details" }).getByRole("region", { name: "Daily total with this food" })).toBeVisible();
  await expect(dialog.locator(".portion-commit-lane button")).toHaveText(/Add to breakfast/);
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("streak-commitment-modal")).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page.getByTestId("today-meals").getByText("Banana", { exact: true })).toBeVisible();
});

test("desktop Add food restores a clicked opener or the table when its row disappears", async ({ page }) => {
  await prepareDesktop(page);
  const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("searchbox", { name: "Search foods" })).toBeFocused();
  await opener.evaluate((element) => element.remove());
  await dialog.getByRole("button", { name: "Close Add food" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("today-meals")).toBeFocused();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`tablet Add food scroll regions are keyboard accessible in ${colorScheme} mode`, async ({ page }) => {
    await prepareDesktop(page, 768, colorScheme);
    const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Add food" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Results" })).toBeVisible();
    const dialogBox = await dialog.boundingBox();
    const headingBox = await dialog.getByRole("heading", { name: "Add food" }).boundingBox();
    const modesBox = await dialog.locator(".desktop-add-modes").boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(headingBox).not.toBeNull();
    expect(modesBox).not.toBeNull();
    expect(headingBox!.y).toBeGreaterThanOrEqual(dialogBox!.y);
    expect(headingBox!.y + headingBox!.height).toBeLessThanOrEqual(dialogBox!.y + dialogBox!.height);
    expect(modesBox!.y).toBeGreaterThanOrEqual(dialogBox!.y);
    await expect(dialog.getByRole("tab", { name: "Recent" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))).toEqual([]);
  });
}
