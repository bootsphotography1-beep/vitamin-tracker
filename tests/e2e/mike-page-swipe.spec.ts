import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function gesture(page: Page, from: Locator, dx: number, dy: number) {
  const bounds = await from.boundingBox();
  if (!bounds) throw new Error("The gesture target is not visible");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx / 3, y: y + dy / 3 }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await client.detach();
  }
}

test("page swipe advances one tab and leaves vertical, control and chart gestures alone", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("bloom:launch-intro:v1", "1"));
  await page.goto("/");
  await page.getByTestId("fm-do-this-later").click();
  const diary = page.getByRole("heading", { name: "Diary", exact: true });
  const nutrients = page.getByRole("heading", { name: "Daily nutrients", exact: true });
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(page.getByText("Swipe left or right to switch tabs")).toBeVisible();

  await gesture(page, diary, 100, 0);
  await expect(nav.getByRole("button", { name: "Diary", exact: true })).toHaveAttribute("aria-current", "page");
  await gesture(page, diary, -18, 94);
  await expect(nav.getByRole("button", { name: "Diary", exact: true })).toHaveAttribute("aria-current", "page");
  await gesture(page, page.getByRole("button", { name: "Next day" }), -105, 0);
  await expect(diary).toBeVisible();
  await gesture(page, diary, -105, 0);
  await expect(nav.getByRole("button", { name: "Nutrients", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(nutrients).toBeVisible();
  await expect(page.getByText("Swipe left or right to switch tabs")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-mike-page");
  await gesture(page, page.getByRole("heading", { name: "Macro split" }), -105, 0);
  await expect(nutrients).toBeVisible();
  await gesture(page, nutrients, 105, 0);
  await expect(diary).toBeVisible();
});

test("native VoiceOver status disables app swipes and leaves dock buttons usable", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("bloom:launch-intro:v1", "1"));
  await page.goto("/");
  await page.getByTestId("fm-do-this-later").click();
  await page.evaluate(() => document.documentElement.setAttribute("data-mike-voice-over", ""));

  const diary = page.getByRole("heading", { name: "Diary", exact: true });
  await expect(page.getByText("Swipe left or right to switch tabs")).toBeHidden();
  await gesture(page, diary, -105, 0);
  await expect(diary).toBeVisible();
  await page.getByRole("button", { name: "Nutrients", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Daily nutrients", exact: true })).toBeVisible();
});

for (const { button, heading } of [
  { button: "Eat better", heading: "A little more balance" },
  { button: "Diary", heading: "Diary" },
  { button: "Add food", heading: "Add food" },
  { button: "Your profile", heading: "You" },
]) {
  test(`${button} supersedes a pending tab transition`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => localStorage.setItem("bloom:launch-intro:v1", "1"));
    await page.goto("/");
    await page.getByTestId("fm-do-this-later").click();

    // Hold the first snapshot callback until after the next tap. A skipped
    // view transition can still call its update callback.
    await page.evaluate(() => {
      Object.defineProperty(document, "startViewTransition", {
        value: (update: () => void) => ({
          finished: new Promise<void>((resolve) => {
            window.addEventListener("test:finish-tab-transition", () => {
              update();
              resolve();
            }, { once: true });
          }),
          skipTransition() {},
        }),
      });
    });

    await page.getByRole("button", { name: "Nutrients", exact: true }).tap();
    await expect(page.locator("html")).toHaveAttribute("data-mike-page", "forward");
    await page.getByRole("button", { name: button, exact: true }).tap();
    await page.evaluate(() => window.dispatchEvent(new Event("test:finish-tab-transition")));

    await expect(page.locator("html")).not.toHaveAttribute("data-mike-page");
    await expect(page.getByRole("button", { name: "Nutrients", exact: true })).not.toHaveAttribute("aria-current", "page");
    await expect(page.locator(".tab-panel").getByText(heading, { exact: true })).toBeVisible();
  });
}
