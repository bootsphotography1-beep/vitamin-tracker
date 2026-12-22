import { expect, test } from "@playwright/test";

test("compare scanner, muscle and widget directions", async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 850 });
  await page.goto("/qa/mike-visuals/");
  for (const name of ["Scanner", "Train", "Widgets"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.locator(".choices article")).toHaveCount(3);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().map(animation => {
        if (animation.effect?.getTiming().iterations === Infinity) {
          animation.pause();
          animation.currentTime = 800;
          return;
        }
        return animation.finished.catch(() => {});
      }));
    });
    if (process.env.SHOTS_DIR) await page.locator(".review").screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
    if (name === "Scanner") {
      const torch = page.getByRole("button", { name: "Flashlight" }).first();
      await torch.click();
      await expect(torch).toHaveAttribute("aria-pressed", "true");
    }
    if (name === "Train") {
      const card = page.locator(".tr-mmap").first();
      await card.locator('[data-muscle="lats"]').first().press("Enter");
      await expect(card.locator(".tr-inspector-head strong")).toHaveText("Lats");
    }
  }
});
