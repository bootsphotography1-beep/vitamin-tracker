import { expect, test, type Page } from "@playwright/test";

const landing = "/landing/index.html";

async function scrollTo(page: Page, y: number) {
  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
}

async function scrollToEnd(page: Page) {
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
}

async function readScene(page: Page) {
  return page.evaluate(() => {
    const tour = document.querySelector<HTMLElement>("[data-phone-tour]")!;
    const scene = tour.querySelector<HTMLElement>(".hero-scene")!;
    const screens = tour.querySelector<HTMLElement>(".phone-screens")!;
    const camera = tour.querySelector<HTMLElement>(".phone-camera")!;
    const depth = tour.querySelector<HTMLElement>(".camera-depth")!;
    const canvas = depth.querySelector(".phone-render");
    const position = new DOMMatrixReadOnly(getComputedStyle(screens).transform);
    const lift = new DOMMatrixReadOnly(getComputedStyle(depth).transform);
    return {
      sceneTop: scene.getBoundingClientRect().top,
      headingTop: tour.querySelector("h1")!.getBoundingClientRect().top,
      nextTop: document.querySelector("#nutrients")!.getBoundingClientRect().top,
      signupTop: document.querySelector("#beta-signup-card")!.getBoundingClientRect().top,
      travel: tour.offsetHeight - scene.offsetHeight,
      shot: Math.round(Math.abs(position.m41) / screens.offsetWidth),
      lift: lift.m42,
      phoneBottom: Math.max(camera.getBoundingClientRect().bottom, canvas?.getBoundingClientRect().bottom ?? -Infinity),
      camera: getComputedStyle(camera).transform,
    };
  });
}

const tileState = (page: Page) => page.locator("[data-tile]").getAttribute("data-tile");

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 664 }]) {
  test(`scroll scrubs the pinned phone, and TestFlight waits at the end of the page at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(landing);
    await expect(page.locator(".hero.is-pinned")).toBeVisible();
    await expect(page.locator("body > header")).toHaveCount(0);
    await expect(page.locator(".masthead")).toHaveCount(0);
    await expect(page.locator("#mike-demo")).toHaveCount(0);
    const start = await readScene(page);
    expect(start.travel).toBeGreaterThan(300);
    expect(start.shot).toBe(0);
    expect(start.signupTop).toBeGreaterThan(viewport.height);
    await expect(page.getByRole("button", { name: "Join TestFlight" })).not.toBeInViewport();
    expect(await tileState(page)).toBe("waiting");

    for (const [progress, shot] of [[.45, 1], [.70, 2], [.1, 0], [.70, 2]]) {
      await scrollTo(page, start.travel * progress);
      await expect.poll(async () => (await readScene(page)).shot).toBe(shot);
      const current = await readScene(page);
      expect(current.sceneTop).toBeCloseTo(0, 0);
      expect(current.headingTop).toBeCloseTo(start.headingTop, 0);
      expect(current.nextTop).toBeGreaterThanOrEqual(viewport.height - 1);
      expect(current.camera).not.toBe(start.camera);
      expect(current.lift).toBe(0);
      await expect(page.locator(".hero")).toHaveAttribute("data-shot", String(shot));
    }

    await scrollTo(page, start.travel * .88);
    await expect.poll(async () => (await readScene(page)).lift).toBeLessThan(-100);
    const exiting = await readScene(page);
    expect(exiting.sceneTop).toBeCloseTo(0, 0);
    expect(exiting.headingTop).toBeCloseTo(start.headingTop, 0);
    expect(exiting.shot).toBe(2);

    await scrollTo(page, start.travel);
    await expect.poll(async () => (await readScene(page)).phoneBottom).toBeLessThan(0);
    expect((await readScene(page)).sceneTop).toBeCloseTo(0, 0);
    await scrollTo(page, start.travel * .70);
    await expect.poll(async () => (await readScene(page)).lift).toBe(0);

    await scrollTo(page, start.travel + 75);
    await expect.poll(async () => (await readScene(page)).sceneTop).toBeLessThan(-60);
    expect(await tileState(page)).toBe("waiting");

    // At the end of the page the tile flies up like a micronutrient tile, then settles.
    await scrollToEnd(page);
    await expect.poll(() => tileState(page)).not.toBe("waiting");
    await expect.poll(() => tileState(page)).toBe("landed");
    await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
    const tile = page.locator("[data-tile]");
    expect(await tile.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
    expect(await tile.evaluate((element) => getComputedStyle(element).transform)).toBe("none");
  });
}

test("the tile flight uses the nutrient tile timing", async ({ page }) => {
  await page.goto(landing);
  await page.evaluate(() => {
    const tile = document.querySelector<HTMLElement>("[data-tile]")!;
    const animate = tile.animate.bind(tile);
    (window as unknown as { tileFlights: unknown[] }).tileFlights = [];
    tile.animate = (keyframes, options) => {
      const frames = keyframes as Keyframe[];
      (window as unknown as { tileFlights: unknown[] }).tileFlights.push({
        duration: (options as KeyframeAnimationOptions).duration,
        first: frames[0],
        faceUp: frames.find((frame) => (frame.offset as number) >= .4),
        last: frames.at(-1),
      });
      return animate(keyframes, options);
    };
  });
  await scrollToEnd(page);
  await expect.poll(() => tileState(page)).toBe("landed");
  const [flight] = await page.evaluate(() => (window as unknown as { tileFlights: Array<Record<string, any>> }).tileFlights);
  expect(flight.duration).toBe(420);
  expect(flight.first.opacity).toBeCloseTo(.4, 5);
  expect(flight.first.transform).toContain("rotateY(55.00deg)");
  expect(flight.faceUp.transform).toContain("rotateY(0.00deg)");
  expect(flight.last.transform).toBe("translate3d(0, 0.00px, 0) scale(1.0000) rotateY(0.00deg)");
});

test("reduced motion keeps the tour static and shows the tile without a flight", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(landing);
  const start = await readScene(page);
  expect(start.travel).toBe(0);
  await expect(page.locator(".phone-render")).toHaveCount(0);
  await scrollTo(page, 150);
  const current = await readScene(page);
  expect(current.sceneTop).toBeLessThan(0);
  expect(current.camera).toBe(start.camera);
  expect(await tileState(page)).toBe("landed");
  await scrollToEnd(page);
  await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
  expect(await page.locator("[data-tile]").evaluate((element) => element.getAnimations().length)).toBe(0);
});

test("the skip link brings keyboard users straight to the tile", async ({ page }) => {
  await page.goto(landing);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to TestFlight signup" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => tileState(page)).toBe("landed");
  await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
});

test("the pinned phone tour still works when WebGL is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(getContext, canvas, args) {
        return args[0] === "webgl2" ? null : Reflect.apply(getContext, canvas, args);
      },
    });
  });
  await page.goto(landing);
  const start = await readScene(page);
  expect(start.travel).toBeGreaterThan(0);
  await scrollTo(page, start.travel * .45);
  await expect.poll(async () => (await readScene(page)).shot).toBe(1);
  await expect(page.locator(".phone-camera")).toBeVisible();
  await expect(page.locator(".phone-render")).toHaveCount(0);
  await scrollTo(page, start.travel);
  await expect.poll(async () => (await readScene(page)).phoneBottom).toBeLessThan(0);
  await scrollToEnd(page);
  await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
});
