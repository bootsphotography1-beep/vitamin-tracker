import { expect, test, type Page } from "@playwright/test";

const landing = "/landing/index.html";

/* Scroll the story to progress p (0..1) and wait until the page has drawn that frame. */
async function scrollToProgress(page: Page, p: number) {
  await page.evaluate((target) => {
    const story = document.querySelector<HTMLElement>("[data-story]")!;
    const stage = story.querySelector<HTMLElement>(".story-stage")!;
    const top = story.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + (story.offsetHeight - stage.clientHeight) * target, behavior: "instant" });
  }, p);
  await expect.poll(() => page.evaluate(() => Number(document.querySelector<HTMLElement>("[data-story]")!.dataset.p))).toBeCloseTo(p, 2);
}

async function openStory(page: Page) {
  await page.goto(landing);
  await expect(page.locator("html")).toHaveClass(/story-on/);
  await expect(page.locator(".story")).toHaveClass(/is-ready/, { timeout: 20_000 });
  await expect(page.locator(".story-canvas")).toHaveCount(1);
}

/* Which caption is on screen: the words must match the beat. */
async function visibleCaption(page: Page) {
  return page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".beat"))
    .filter((beat) => Number(getComputedStyle(beat.querySelector(".beat-copy")!).opacity) > 0.9)
    .map((beat) => beat.querySelector("h1, h2")!.textContent!.replace(/\s+/g, " ").trim()));
}

const tileState = (page: Page, i: number) => page.evaluate((index) => {
  const tile = document.querySelectorAll<HTMLElement>(".nt")[index];
  return {
    opacity: Number(getComputedStyle(tile).opacity),
    pct: tile.querySelector(".nt-pct")!.textContent,
    word: tile.querySelector(".nt-word")!.textContent,
    color: tile.style.getPropertyValue("--nm-c"),
    launch: Number(tile.dataset.launch),
    transform: tile.style.transform,
  };
}, i);

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`the words follow the story, beat by beat, at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStory(page);
    await expect(page.locator(".masthead")).toHaveCount(0);
    await expect(page.locator("#mike-demo")).toHaveCount(0);
    const beats: Array<[number, string]> = [
      [0.02, "See what’s in your food."],
      [0.16, "Or just tell Mike what you ate."],
      [0.28, "Every food counts toward 28 nutrients."],
      [0.44, "28 vitamins and minerals."],
      [0.6, "Watch each one fill as you log."],
      [0.8, "Meet Mike."],
      [0.98, "Join the iPhone beta."],
    ];
    for (const [p, words] of beats) {
      await scrollToProgress(page, p);
      await expect.poll(() => visibleCaption(page)).toEqual([words]);
    }
  });

  test(`the ring throws out the 28 tiles, red, and they fill to green as you scroll at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStory(page);
    const first = await tileState(page, 0);
    const lastTile = await tileState(page, 27);
    expect(first.launch).toBeLessThan(lastTile.launch);

    // before the throw, no tile is out
    await scrollToProgress(page, first.launch - 0.01);
    expect((await tileState(page, 0)).opacity).toBe(0);

    // one at a time, in ring order
    await scrollToProgress(page, (first.launch + lastTile.launch) / 2);
    expect((await tileState(page, 0)).opacity).toBeGreaterThan(0.9);
    expect((await tileState(page, 27)).opacity).toBe(0);

    // every tile starts red at 0%
    await scrollToProgress(page, 0.515);
    for (const i of [0, 9, 27]) {
      const s = await tileState(page, i);
      expect(s.pct).toBe("0%");
      expect(s.word).toBe("Missing");
    }

    // each one climbs as you scroll, at its own pace
    const seen: number[][] = [];
    for (const p of [0.56, 0.62, 0.66]) {
      await scrollToProgress(page, p);
      seen.push(await Promise.all([0, 3, 14, 27].map(async (i) => Number((await tileState(page, i)).pct!.replace("%", "")))));
    }
    for (let k = 0; k < 4; k += 1) expect(seen[1][k]).toBeGreaterThanOrEqual(seen[0][k]);
    expect(new Set(seen[1]).size).toBeGreaterThan(1);

    // and all end green and covered
    await scrollToProgress(page, 0.695);
    for (const i of [0, 9, 27]) {
      const s = await tileState(page, i);
      expect(s.pct).toBe("100%");
      expect(s.word).toBe("Covered");
      expect(s.color).toBe("rgb(31 146 84)");
    }

    // scrolling back runs it in reverse
    await scrollToProgress(page, first.launch - 0.01);
    expect((await tileState(page, 27)).opacity).toBe(0);
  });

  test(`Mike brings the signup up at the end, and it works at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStory(page);
    await expect(page.getByRole("button", { name: "Join TestFlight" })).not.toBeInViewport();
    await scrollToProgress(page, 0.8);
    await expect(page.getByRole("button", { name: "Join TestFlight" })).not.toBeInViewport();
    await scrollToProgress(page, 1);
    await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
    await expect(page.locator(".story")).toHaveClass(/is-signup/);
    const rise = await page.locator("[data-tile]").evaluate((el) => Number(/translate3d\(0(?:px)?, ([-\d.]+)px/.exec(el.style.transform)?.[1] ?? NaN));
    expect(Math.abs(rise)).toBeLessThan(1);
    await page.getByLabel("Email address").fill("not-an-email");
    await page.getByRole("button", { name: "Join TestFlight" }).click();
    await expect(page.locator("#beta-error")).toBeVisible();
  });
}

test("everything renders behind a loader before the story shows", async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/story3d.js*", async (route) => { await gate; await route.continue(); });
  await page.goto(landing);
  await expect(page.locator(".story-loader")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("hidden");
  await page.mouse.wheel(0, 2000);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  release();
  await expect(page.locator("html")).toHaveClass(/story-ready/, { timeout: 20_000 });
  await expect(page.locator(".story-loader")).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
  await page.mouse.wheel(0, 1200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

test("the tile flight uses the nutrient map's timing", async ({ page }) => {
  await openStory(page);
  const { launch } = await tileState(page, 0);
  const flight = 0.035; // T.flight in landing/story3d.js
  await scrollToProgress(page, launch + 0.0005);
  const early = await tileState(page, 0);
  expect(early.opacity).toBeGreaterThan(0.35);
  expect(early.opacity).toBeLessThan(0.6);
  expect(Number(/rotateY\(([-\d.]+)deg\)/.exec(early.transform)![1])).toBeGreaterThan(45);
  await scrollToProgress(page, launch + flight + 0.002);
  const landed = await tileState(page, 0);
  expect(landed.opacity).toBe(1);
  expect(Number(/rotateY\(([-\d.]+)deg\)/.exec(landed.transform)![1])).toBeCloseTo(0, 3);
  expect(Number(/scale\(([-\d.]+)\)/.exec(landed.transform)![1])).toBeCloseTo(1, 3);
});

test("the skip link goes straight to the signup", async ({ page }) => {
  await openStory(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to TestFlight signup" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Email address")).toBeFocused();
  await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
});

test("reduced motion shows the story as a plain page", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(landing);
  await expect(page.locator("html")).not.toHaveClass(/story-on/);
  await expect(page.locator(".story-canvas")).toHaveCount(0);
  await expect(page.locator(".beat-phone img").first()).toBeVisible();
  await expect(page.locator(".nt")).toHaveCount(28);
  await expect(page.locator(".nt").first()).toBeVisible();
  await expect(page.locator(".beat-mike img")).toBeVisible();
  await page.getByRole("button", { name: "Join TestFlight" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
});

test("without WebGL the story falls back to the plain page", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(getContext, canvas, args) {
        return args[0] === "webgl2" ? null : Reflect.apply(getContext, canvas, args);
      },
    });
  });
  await page.goto(landing);
  await expect(page.locator("html")).not.toHaveClass(/story-on/);
  await expect(page.locator(".beat-phone img").first()).toBeVisible();
  await expect(page.locator(".nt").first()).toBeVisible();
  await page.getByRole("button", { name: "Join TestFlight" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
});
