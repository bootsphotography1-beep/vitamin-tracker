import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function gesture(page: Page, from: Locator, dx: number, dy: number) {
  await from.scrollIntoViewIfNeeded();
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

async function openDiary(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }));
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Diary", exact: true })).toBeVisible();
}

test("full-zone swipes navigate all four tabs while chart and vertical gestures stay local", async ({ page }) => {
  await openDiary(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  const current = (name: string) => expect(nav.getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page");
  const swipeSurface = page.locator(".page-content h1").first();
  const diary = page.getByRole("heading", { name: "Diary", exact: true });

  await gesture(page, diary, 100, 0);
  await current("Diary");
  await gesture(page, diary, -18, 94);
  await current("Diary");
  await gesture(page, page.getByTestId("diary-nutrient-preview"), -105, 0);
  await current("Diary");
  await expect(page.getByTestId("diary-slide-micros")).toBeVisible();

  // Begin on an actionable meal row to cover the full-zone path and ensure
  // the release does not also activate the add button.
  await gesture(page, page.getByRole("button", { name: "Add food to Lunch" }), -105, 0);
  await current("Nutrients");
  await expect(page.getByRole("heading", { name: "Daily nutrients", exact: true })).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveCount(0);

  await gesture(page, swipeSurface, -105, 0);
  await current("Eat better");
  await gesture(page, swipeSurface, -105, 0);
  await current("You");
  await gesture(page, swipeSurface, 105, 0);
  await current("Eat better");
  await gesture(page, swipeSurface, 105, 0);
  await current("Nutrients");
  await gesture(page, swipeSurface, 105, 0);
  await current("Diary");
});

test("native VoiceOver status disables app swipes and leaves dock buttons usable", async ({ page }) => {
  await openDiary(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-mike-voice-over", ""));

  const diary = page.getByRole("heading", { name: "Diary", exact: true });
  await gesture(page, diary, -105, 0);
  await expect(diary).toBeVisible();
  await page.getByRole("button", { name: "Nutrients", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Daily nutrients", exact: true })).toBeVisible();
});

test("a tab keeps its scroll position and enters once, using a readable directional fade", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openDiary(page);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    const frames: unknown[] = [];
    Object.assign(window, { mikePageFrames: frames });
    Element.prototype.animate = function (keyframes, options) {
      if (this.classList.contains("page-content") && Array.isArray(keyframes)) frames.push(keyframes[0]);
      return animate.call(this, keyframes, options);
    };
    document.querySelector(".scroll-viewport")!.scrollTop = 180;
  });
  const viewport = page.locator(".scroll-viewport");
  const saved = await viewport.evaluate((el) => el.scrollTop);
  expect(saved).toBeGreaterThan(0);
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "Nutrients" }).tap();
  await expect(page.getByRole("heading", { name: "Daily nutrients", exact: true })).toBeVisible();
  await nav.getByRole("button", { name: "Diary", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Diary", exact: true })).toBeVisible();
  expect(await viewport.evaluate((el) => el.scrollTop)).toBe(saved);
  const frames = await page.evaluate(() => (window as Window & { mikePageFrames?: Keyframe[] }).mikePageFrames);
  expect(frames).toHaveLength(2);
  expect(String((frames![0] as { transform?: string }).transform)).toMatch(/translate3d\(\d+px, 0, 0\)/);
  expect(String((frames![1] as { transform?: string }).transform)).toMatch(/translate3d\(-\d+px, 0, 0\)/);
});
