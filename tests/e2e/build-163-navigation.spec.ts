import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

for (const premium of [false, true]) {
  test(`Quick Log returns to its tab and Coach stays hidden (${premium ? "founder" : "free"})`, async ({ page }) => {
    await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
    await page.addInitScript(paid => {
      const user = { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "tester@example.invalid" };
      localStorage.setItem("mike:auth-session:v1", JSON.stringify({
        accessToken: "local-test", refreshToken: "local-test", expiresAt: Date.now() + 3600000, user,
      }));
      if (paid) localStorage.setItem("mike:entitlements:v1", JSON.stringify({
        userId: user.id, rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }],
        fetchedAt: Date.now(),
      }));
      localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
      localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no" }));
      localStorage.setItem("bloom:v1", JSON.stringify({
        version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }));
    }, premium);
    await page.goto("/");
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });
    const plus = page.getByTestId("ms-add-button");
    const dialog = page.locator(".tr-full:not(.mike-exit-ghost)");
    const shell = page.locator(".phone-shell");
    const close = async (label: string, route: string) => {
      await expect(dialog).toHaveCSS("animation-name", "tr-push");
      await expect(shell).toHaveAttribute("data-route", route);
      await expect(dialog.locator(".tr-back")).toContainText(label);
      await dialog.locator(".tr-back").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator(".tr-full.mike-exit-ghost")).toHaveCount(0);
      await expect(shell).toHaveAttribute("data-route", route);
    };
    // Exercise the WebKit compositor path as well as the resulting routes.
    await page.evaluate(() => {
      document.addEventListener("transitionrun", event => {
        if (event.propertyName === "transform" && (event.target as Element).matches(".tr-full.mike-exit-ghost")) {
          document.body.dataset.sawExit = "true";
        }
      });
    });
    // Coach chat is hidden (Fin, 2027-01-01): no button on Today or Train.
    await expect(page.getByTestId("today-screen").getByRole("button", { name: "Coach", exact: true })).toHaveCount(0);
    await page.getByTestId("nav-tab-recommendations").click();
    await expect(page.getByTestId("log-menu")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Coach", exact: true })).toHaveCount(0);
    await expect(page.locator(".tr-avatar")).toHaveCount(0);
    for (const [route, label] of [["recommendations", "Train"], ["nutrients", "Trends"], ["diary", "Today"]]) {
      await page.getByTestId("nav-tab-" + route).click();
      await plus.click();
      await expect(page.getByTestId("log-menu-scan")).toContainText("Scan barcode");
      await page.getByTestId("log-menu-quick-log").click();
      await expect(page.getByTestId("log-menu")).toHaveCount(0);
      await expect(dialog.locator(".note-dictation")).toHaveCount(premium ? 1 : 0);
      await expect(dialog.locator('[aria-label="Take photo"], [aria-label="Library"]')).toHaveCount(premium ? 2 : 0); // Photo logging is Mike Pro only.
      await close(label, route);
      await expect(plus).toHaveAttribute("aria-expanded", "false");
    }
    await expect(page.locator("body")).toHaveAttribute("data-saw-exit", "true");
    // Drive WebKit through the real React touch handlers. After direction
    // lock, the pane and pill should track the finger without layout reads.
    const pager = page.locator(".scroll-viewport[data-page-swipe]");
    const drag = await pager.evaluate(el => {
      const fire = (type: string, clientX: number) => {
        const touch = { identifier: 1, clientX, clientY: 280 };
        el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), {
          touches: type === "touchend" ? [] : [touch], changedTouches: [touch],
        }));
      };
      const pane = el.querySelector<HTMLElement>(".mike-pager-current")!;
      const pill = document.querySelector<HTMLElement>(".ms-dock-pill")!;
      const start = pill.getBoundingClientRect().left;
      fire("touchstart", 320);
      fire("touchmove", 300);
      const measure = Element.prototype.getBoundingClientRect;
      let reads = 0;
      Element.prototype.getBoundingClientRect = function () { reads++; return measure.call(this); };
      try {
        for (let x = 290; x >= 130; x -= 10) fire("touchmove", x);
      } finally {
        Element.prototype.getBoundingClientRect = measure;
      }
      const dx = new DOMMatrix(getComputedStyle(pane).transform).m41;
      const advance = pill.getBoundingClientRect().left - start;
      fire("touchend", 130);
      return { dx, advance, reads };
    });
    expect(drag.reads).toBe(0);
    expect(drag.dx).toBeCloseTo(-190, 0);
    expect(drag.advance).toBeGreaterThan(0);
    await expect(shell).toHaveAttribute("data-route", "nutrients");
    await page.getByTestId("nav-tab-recommendations").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await plus.click();
    await page.getByTestId("log-menu-quick-log").click();
    await expect(dialog).toHaveCSS("animation-name", "tr-fade");
    await dialog.locator(".tr-back").click();
    await expect(shell).toHaveAttribute("data-route", "recommendations");
  });
}
