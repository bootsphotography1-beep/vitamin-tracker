import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
for (const colorScheme of ["dark", "light"] as const) {
  test(`Trends and Train share one canvas during a swipe in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
    await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
    await page.addInitScript(() => {
      localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
      localStorage.setItem("bloom:v1", JSON.stringify({
        version: 1, diary: [], firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null, receipt: null,
        },
      }));
    });
    await page.goto("/");
    await page.getByTestId("nav-tab-nutrients").click();
    const pager = page.locator(".scroll-viewport[data-page-swipe]");
    const fire = (type: string, x: number) => pager.evaluate((el, { type, x }) => {
      const touch = { identifier: 1, clientX: x, clientY: 300 };
      el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), {
        touches: type === "touchend" ? [] : [touch], changedTouches: [touch],
      }));
    }, { type, x });
    await expect(page.locator(".phone-shell")).toHaveAttribute("data-route", "nutrients");
    await expect(page.locator(".mike-blend-outgoing")).toHaveCount(0);
    await page.locator(".ms-dock-pill").evaluate(el =>
      Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await fire("touchstart", 320);
    await fire("touchmove", 290);
    await fire("touchmove", 125);
    const neighbor = page.locator(".mike-pager-neighbor");
    await expect(neighbor.locator(".tab-panel")).toHaveCount(1);
    await expect(neighbor).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const dx = await pager.locator(".mike-pager-current").evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41);
    expect(dx).toBeCloseTo(-195, 0);
    await expect(page.locator(".ms-dock")).toHaveAttribute("data-tab-swipe", "next");
    const cells = page.locator(".ms-dock .nav-item");
    await expect(cells).toHaveCount(3);
    for (const cell of await cells.all()) {
      await expect(cell).toHaveCSS("mix-blend-mode", "difference");
      await expect(cell.locator(".nav-label")).toHaveCSS("opacity", "1");
      await expect(cell.locator(".nav-icon")).toHaveCSS("opacity", "1");
    }
    if (process.env.SHOTS_DIR) {
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/swipe-${colorScheme}.png` });
    }
    await fire("touchend", 125);
    await expect(page.locator(".phone-shell")).toHaveAttribute("data-route", "recommendations");
    await expect(neighbor).toHaveCount(0);
    await expect(page.locator(".mike-blend-outgoing")).toHaveCount(0);
    await fire("touchstart", 100);
    await fire("touchmove", 295);
    await fire("touchend", 295);
    await expect(page.locator(".phone-shell")).toHaveAttribute("data-route", "nutrients");
    await expect(page.locator(".mike-blend-outgoing")).toHaveCount(0);
    await fire("touchstart", 90);
    await fire("touchmove", 285);
    await expect(neighbor.locator(".tab-panel")).toHaveCount(1);
    await expect(neighbor).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await fire("touchend", 285);
    await expect(page.locator(".phone-shell")).toHaveAttribute("data-route", "diary");
    await expect(page.locator(".mike-blend-outgoing")).toHaveCount(0);
    await fire("touchstart", 310);
    await fire("touchmove", 115);
    await fire("touchend", 115);
    await expect(page.locator(".phone-shell")).toHaveAttribute("data-route", "nutrients");
  });
}
