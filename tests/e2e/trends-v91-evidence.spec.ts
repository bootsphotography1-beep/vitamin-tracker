import { test } from "@playwright/test";
import { seedSignedIn, tab } from "./boneMonoSeed";

/** Trends screenshots for the v9.1 green and lime accent (evidence/web). */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce" });

for (const scheme of ["light", "dark"] as const) {
  test.describe(`Trends ${scheme}`, () => {
    test.use({ colorScheme: scheme });
    test(`trends ${scheme}`, async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "cap", introDone: true, glp1: "no" }));
      });
      await seedSignedIn(page, { withDiary: false });
      await tab(page, "Trends");
      await page.getByTestId("charts-title").waitFor();
      await page.waitForTimeout(800);
      const accent = await page.locator(".mike-trends-v91").evaluate((el) => getComputedStyle(el).getPropertyValue("--mike-accent").trim());
      console.log(`accent ${scheme}: ${accent}`);
      await page.screenshot({ path: `evidence/web/trends-${scheme}.png` });
      await page.getByTestId("charts-connect-health").evaluate((node) => {
        const scroller = node.closest<HTMLElement>(".scroll-viewport");
        scroller?.scrollTo({ top: scroller.scrollHeight });
      });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `evidence/web/trends-${scheme}-bottom.png` });
    });
  });
}
