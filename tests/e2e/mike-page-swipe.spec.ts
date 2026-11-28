import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function gesture(page: Page, from: Locator, dx: number, dy: number) {
  await page.waitForFunction(() => document.querySelector(".mike-pager-current")?.getAnimations().every((animation) => animation.playState !== "running"));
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
  const swipeSurface = page.locator(".mike-pager-current :is(h1, h2, h3):not(.sr-only)").first();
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
    const frames: { frame: Keyframe; duration: number }[] = [];
    Object.assign(window, { mikePageFrames: frames });
    Element.prototype.animate = function (keyframes, options) {
      if (this.classList.contains("page-content") && Array.isArray(keyframes)) {
        const duration = typeof options === "number" ? options : Number(options?.duration ?? 0);
        frames.push({ frame: keyframes[0], duration });
      }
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
  const frames = await page.evaluate(() => (window as Window & { mikePageFrames?: { frame: Keyframe; duration: number }[] }).mikePageFrames);
  expect(frames).toHaveLength(2);
  expect(frames![0].frame).toMatchObject({ transform: "translate3d(16%, 0, 0) scale(0.985)", opacity: 0 });
  expect(frames![1].frame).toMatchObject({ transform: "translate3d(-16%, 0, 0) scale(0.985)", opacity: 0 });
  // The incoming route now blends in over the slower 460 ms.
  expect(frames!.map((entry) => entry.duration)).toEqual([460, 460]);
});

test("tab taps blend the outgoing and incoming pages without exposing duplicate selectors", async ({ page }) => {
  await openDiary(page);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const animation = animate.call(this, keyframes, options);
      if (this.matches(".mike-blend-outgoing, .mike-pager-current")) animation.pause();
      return animation;
    };
  });
  await page.getByRole("button", { name: "Eat better", exact: true }).tap();
  const outgoing = page.locator(".mike-blend-outgoing");
  await expect(outgoing.locator("h1")).toHaveText("Diary");
  await expect(outgoing).toHaveAttribute("aria-hidden", "true");
  await expect(outgoing).toHaveAttribute("inert", "");
  await expect(outgoing.locator("[id], [data-testid], [role], [aria-label]")).toHaveCount(0);
  await expect(page.getByTestId("ask-mike-recipes")).toHaveCount(1);
  const properties = await page.getByTestId("ms-dock-pill").evaluate((pill) => getComputedStyle(pill).transitionProperty);
  expect(properties).toBe("transform");
  await outgoing.evaluate((overlay) => overlay.getAnimations()[0].finish());
  await expect(outgoing).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Diary", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Diary", exact: true })).toBeVisible();
  await expect(outgoing).toHaveCount(0);
});

test("the two swipe panes follow the finger and the preview cannot open the nutrients guide", async ({ page }) => {
  await openDiary(page);
  await page.evaluate(() => localStorage.removeItem("mike:nutrients-tutorial-seen:v1"));
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 270, y: 230 }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 174, y: 230 }] });
    const neighbor = page.locator(".mike-pager-neighbor");
    await expect(neighbor.locator("h1")).toHaveText("Daily nutrients");
    await expect(neighbor).toHaveAttribute("inert", "");
    await expect(neighbor.locator("[id], [data-testid], [role], [aria-label]")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const styles = await page.evaluate(() => {
      const current = document.querySelector<HTMLElement>(".mike-pager-current")!;
      const next = document.querySelector<HTMLElement>(".mike-pager-neighbor")!;
      return { current: current.style.transform, next: next.style.transform };
    });
    expect(styles.current).toContain("translate3d(-96px");
    expect(styles.next).toContain("translate3d(294px");
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.getByRole("button", { name: "Nutrients", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("dialog")).toHaveCount(1);
  } finally {
    await client.detach();
  }
});

test("stack pushes and pops cross-blend the correct pages", async ({ page }) => {
  await openDiary(page);
  await page.getByRole("button", { name: "You", exact: true }).tap();
  await expect(page.getByTestId("open-nutrition-profile")).toBeVisible();
  expect(await page.locator("[id]").evaluateAll((nodes) => new Set(nodes.map((node) => node.id)).size === nodes.length)).toBe(true);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    const snapshots: string[] = [];
    Object.assign(window, { snapshots });
    Element.prototype.animate = function (keyframes, options) {
      if (this.classList.contains("mike-blend-outgoing")) snapshots.push(this.querySelector("h1")?.textContent ?? "");
      return animate.call(this, keyframes, options);
    };
  });

  await page.getByTestId("open-nutrition-profile").tap();
  await expect(page.getByRole("heading", { name: "Nutrition profile", exact: true })).toBeVisible();
  await page.getByTestId("ns-profile-close").tap();
  await expect(page.getByTestId("open-nutrition-profile")).toBeVisible();
  await page.getByTestId("open-help-faq").tap();
  await expect(page.getByRole("heading", { name: "Help & FAQ", exact: true })).toBeVisible();
  await page.getByTestId("help-faq-screen").getByRole("button", { name: "Close", exact: true }).tap();
  await expect(page.getByTestId("open-nutrition-profile")).toBeVisible();
  const snapshots = await page.evaluate(() => (window as Window & { snapshots?: string[] }).snapshots);
  expect(snapshots).toEqual(["Settings", "Nutrition profile", "Settings", "Help & FAQ"]);
});
