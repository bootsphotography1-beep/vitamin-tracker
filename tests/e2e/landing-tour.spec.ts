import { expect, test, type Page } from "@playwright/test";

const landing = "/landing/index.html";

async function scrollTo(page: Page, y: number) {
  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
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
      dockBottom: document.querySelector("#signup-dock")!.getBoundingClientRect().bottom,
      demoTop: document.querySelector("#interactive")!.getBoundingClientRect().top,
      travel: tour.offsetHeight - scene.offsetHeight,
      shot: Math.round(Math.abs(position.m41) / screens.offsetWidth),
      lift: lift.m42,
      phoneBottom: Math.max(camera.getBoundingClientRect().bottom, canvas?.getBoundingClientRect().bottom ?? -Infinity),
      camera: getComputedStyle(camera).transform,
    };
  });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 664 }]) {
  test(`scroll scrubs the pinned phone before entering the demo at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(landing);
    await expect(page.locator(".hero.is-pinned")).toBeVisible();
    await expect(page.locator("body > header")).toHaveCount(0);
    const start = await readScene(page);
    expect(start.travel).toBeGreaterThan(300);
    expect(start.shot).toBe(0);
    expect(start.dockBottom).toBeCloseTo(viewport.height, 0);

    for (const [progress, shot] of [[.45, 1], [.70, 2], [.1, 0], [.70, 2]]) {
      await scrollTo(page, start.travel * progress);
      await expect.poll(async () => (await readScene(page)).shot).toBe(shot);
      const current = await readScene(page);
      expect(current.sceneTop).toBeCloseTo(0, 0);
      expect(current.headingTop).toBeCloseTo(start.headingTop, 0);
      expect(current.dockBottom).toBeCloseTo(start.dockBottom, 0);
      expect(current.demoTop).toBeGreaterThanOrEqual(viewport.height - 1);
      expect(current.camera).not.toBe(start.camera);
      expect(current.lift).toBe(0);
    }

    await scrollTo(page, start.travel * .88);
    await expect.poll(async () => (await readScene(page)).lift).toBeLessThan(-100);
    const exiting = await readScene(page);
    expect(exiting.sceneTop).toBeCloseTo(0, 0);
    expect(exiting.headingTop).toBeCloseTo(start.headingTop, 0);
    expect(exiting.dockBottom).toBeCloseTo(start.dockBottom, 0);
    expect(exiting.shot).toBe(2);

    await scrollTo(page, start.travel);
    await expect.poll(async () => (await readScene(page)).phoneBottom).toBeLessThan(0);
    expect((await readScene(page)).sceneTop).toBeCloseTo(0, 0);
    await scrollTo(page, start.travel * .70);
    await expect.poll(async () => (await readScene(page)).lift).toBe(0);

    await scrollTo(page, start.travel + 75);
    await expect.poll(async () => (await readScene(page)).sceneTop).toBeLessThan(-60);
    await scrollTo(page, 0);
    await page.getByRole("link", { name: "Try the demo" }).click();
    await expect(page.getByRole("button", { name: "Log this lunch" })).toBeInViewport();
    await page.getByRole("button", { name: "Log this lunch" }).click();
    await expect(page.locator("#sim-score")).toHaveText("34");
    await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
  });
}

test("reduced motion keeps the tour static and leaves a direct path to the demo", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(landing);
  const start = await readScene(page);
  expect(start.travel).toBe(0);
  await expect(page.locator(".phone-render")).toHaveCount(0);
  await scrollTo(page, 150);
  const current = await readScene(page);
  expect(current.sceneTop).toBeLessThan(0);
  expect(current.camera).toBe(start.camera);
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Log this lunch" })).toBeInViewport();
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
  await expect(page.getByRole("button", { name: "Join TestFlight" })).toBeInViewport();
});
