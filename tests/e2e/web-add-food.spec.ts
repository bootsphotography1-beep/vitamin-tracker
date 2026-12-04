import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

async function prepareDesktop(page: import("@playwright/test").Page, width = 1280, colorScheme: "light" | "dark" = "light") {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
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
}

test("desktop Add food returns keyboard focus after a fresh streak-day log", async ({ page }) => {
  await prepareDesktop(page);
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  const opener = page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" });
  await opener.focus();
  await expect(opener).toBeFocused();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("mike:streak-committed-date:v1"))).toBeNull();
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

for (const width of [1440, 1024, 768]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`desktop Add food mode row and portion summary fit at ${width}px in ${colorScheme} mode`, async ({ page }) => {
      await prepareDesktop(page, width, colorScheme);
      await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
      const dialog = page.getByRole("dialog", { name: "Add food" });
      await expect(dialog).toBeVisible();
      const modeNav = dialog.locator(".desktop-add-modes");
      const modeButtons = modeNav.locator("button");
      await expect(modeButtons).toHaveCount(6);
      const navBox = await modeNav.boundingBox();
      expect(navBox).not.toBeNull();
      for (let index = 0; index < await modeButtons.count(); index += 1) {
        const button = modeButtons.nth(index);
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(navBox!.y);
        expect(box!.y + box!.height).toBeLessThanOrEqual(navBox!.y + navBox!.height);
        expect(box!.x).toBeGreaterThanOrEqual(navBox!.x);
        expect(box!.x + box!.width).toBeLessThanOrEqual(navBox!.x + navBox!.width);
      }
      expect(await modeNav.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await page.screenshot({ path: `test-results/web-m2/review/R1R2-tabs-${width}-${colorScheme}-after.png` });

      await dialog.getByRole("searchbox", { name: "Search foods" }).fill("banana");
      await dialog.locator("[data-result-row]").first().click();
      const panel = dialog.getByRole("complementary", { name: "Portion details" });
      const ring = panel.locator(".portion-ring-wrap");
      const labels = panel.locator(".food-macros .food-macro-name");
      await expect(ring).toBeVisible();
      await expect(labels).toHaveCount(3);
      const panelBox = await panel.boundingBox();
      const ringBox = await ring.boundingBox();
      expect(panelBox).not.toBeNull();
      expect(ringBox).not.toBeNull();
      expect(ringBox!.x).toBeGreaterThanOrEqual(panelBox!.x);
      expect(ringBox!.x + ringBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width);
      const labelBoxes = [];
      for (let index = 0; index < 3; index += 1) {
        const box = await labels.nth(index).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(panelBox!.x);
        expect(box!.x + box!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width);
        labelBoxes.push(box!);
      }
      for (let index = 1; index < labelBoxes.length; index += 1) {
        expect(labelBoxes[index].x).toBeGreaterThanOrEqual(labelBoxes[index - 1].x + labelBoxes[index - 1].width);
      }
      const strong = panel.locator(".portion-ring-center strong");
      const strongBox = await strong.boundingBox();
      expect(strongBox).not.toBeNull();
      expect(strongBox!.x).toBeGreaterThanOrEqual(ringBox!.x);
      expect(strongBox!.x + strongBox!.width).toBeLessThanOrEqual(ringBox!.x + ringBox!.width);
      expect(strongBox!.y).toBeGreaterThanOrEqual(ringBox!.y);
      expect(strongBox!.y + strongBox!.height).toBeLessThanOrEqual(ringBox!.y + ringBox!.height);
      expect(labelBoxes[0].x).toBeGreaterThanOrEqual(ringBox!.x + ringBox!.width);
      await panel.locator(".food-hero").evaluate((element) => element.scrollIntoView({ block: "center" }));
      await panel.locator(".food-hero").screenshot({ path: `test-results/web-m2/review/R1R2-portion-${width}-${colorScheme}-after.png` });
    });
  }
}
