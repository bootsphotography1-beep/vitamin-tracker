import { expect, test } from "@playwright/test";
import { openMike } from "./trainTrendsSeed";

/** The chart's dot sits on a full-width layer moved by transform, which made an open card scroll sideways and
 *  left its content 20 px off (Build 181). */
for (const id of ["charts-card-weight", "charts-card-sleep", "trends-lifts", "trends-consistency", "trends-muscle-focus"]) {
  test(`${id}: an open card never scrolls sideways`, async ({ page }) => {
    await openMike(page);
    await page.getByRole("button", { name: /^Trends$/ }).first().click();
    await page.getByTestId(id).click();
    const scroll = page.getByTestId(`${id}-expanded`).locator(".tt-scroll");
    await page.clock.runFor(900);
    await page.waitForTimeout(700);
    const moved = await scroll.evaluate((el) => {
      el.scrollLeft = 500;
      return { left: el.scrollLeft, extra: el.scrollWidth - el.clientWidth };
    });
    expect(moved).toEqual({ left: 0, extra: 0 });
  });
}
