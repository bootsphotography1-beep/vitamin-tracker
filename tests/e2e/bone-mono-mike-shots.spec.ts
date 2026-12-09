import { expect, test, type Page } from "@playwright/test";
import { seedSignedIn, tab } from "./boneMonoSeed";

/** Bone Mono · Mike tab captures (round 17). Not a behaviour test: it writes
 *  PNGs to docs/design/round17-bone-mono/mike/ for visual review.
 *  The recipe reply, detail and logging states of the Mike notes design are
 *  captured by round14-mike-chat-shots.spec.ts (MIKE_SHOTS_DIR). */

const OUT = "docs/design/round17-bone-mono/mike";

async function openMike(page: Page) {
  await seedSignedIn(page, { hour: 18, minute: 40, withDiary: true });
  await tab(page, "Mike");
  await expect(page.getByTestId("mike-chat-page")).toBeVisible();
  await page.waitForTimeout(600);
}

for (const scheme of ["dark", "light"] as const) {
  test.describe(`Mike · ${scheme}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce", colorScheme: scheme });

    test(`empty state · ${scheme}`, async ({ page }) => {
      await openMike(page);
      await page.screenshot({ path: `${OUT}/mike-empty-${scheme}.png` });
    });

    test(`composer with text · ${scheme}`, async ({ page }) => {
      await openMike(page);
      await page.getByTestId("mc-input").fill("Greek yogurt with berries and a handful of walnuts");
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/mike-composer-${scheme}.png` });
    });
  });
}
