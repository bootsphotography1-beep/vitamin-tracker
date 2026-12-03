import { expect, test } from "@playwright/test";

test("desktop Add food uses a split modal and supports the result-to-portion keyboard flow", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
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
  const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
  await opener.focus();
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
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(page.getByTestId("today-meals").getByText("Banana", { exact: true })).toBeVisible();
});
