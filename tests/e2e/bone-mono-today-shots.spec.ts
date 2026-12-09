import { test, type Page } from "@playwright/test";
import { seedSignedIn } from "./boneMonoSeed";

/** Bone Mono Today captures (round 17). Stable frames: reduced motion, fixed clock. */
const OUT = "docs/design/round17-bone-mono/today";

/** Today as the owner uses it day to day: the one-time Get started card is hidden. */
async function seedToday(page: Page, opts: { withDiary?: boolean } = {}) {
  await seedSignedIn(page, opts);
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (await hide.count()) {
    await hide.click();
    await page.waitForTimeout(600);
  }
}

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce" });

for (const scheme of ["dark", "light"] as const) {
  test.describe(`Today · ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test(`today with diary (${scheme})`, async ({ page }) => {
      await seedToday(page);
      await page.screenshot({ path: `${OUT}/today-diary-${scheme}.png` });
    });

    test(`today scrolled to the calories and macros (${scheme})`, async ({ page }) => {
      await seedToday(page);
      await page.getByTestId("calories-macros").evaluate((node) => {
        const scroller = node.closest<HTMLElement>(".scroll-viewport");
        const top = node.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0);
        scroller?.scrollBy({ top: top - 70 });
      });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/today-macros-${scheme}.png` });
    });

    test(`today scrolled to the meals (${scheme})`, async ({ page }) => {
      await seedToday(page);
      await page.getByTestId("today-meals").evaluate((node) => {
        const scroller = node.closest<HTMLElement>(".scroll-viewport");
        const top = node.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0);
        scroller?.scrollBy({ top: top - 90 });
      });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/today-meals-${scheme}.png` });
    });

    test(`empty day (${scheme})`, async ({ page }) => {
      await seedToday(page, { withDiary: false });
      await page.screenshot({ path: `${OUT}/today-empty-${scheme}.png` });
      await page.getByTestId("today-meals").evaluate((node) => {
        const scroller = node.closest<HTMLElement>(".scroll-viewport");
        const top = node.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0);
        scroller?.scrollBy({ top: top - 160 });
      });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/today-empty-meals-${scheme}.png` });
    });
  });
}
