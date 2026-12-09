import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { seedSignedIn, tab } from "./boneMonoSeed";

const output = resolve("docs/design/round17-bone-mono/chrome");

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  reducedMotion: "reduce",
});

async function verifyDock(page: Page, name: "Today" | "Trends" | "Mike") {
  const dock = page.getByRole("navigation", { name: "Main" });
  const active = dock.getByRole("button", { name, exact: true });
  const pill = page.getByTestId("ms-dock-pill");
  const log = page.getByTestId("ms-add-button");
  await expect(active).toHaveAttribute("aria-current", "page");
  await expect(active.locator(".nav-label")).toHaveCSS("opacity", "1");
  await expect(dock.locator("button:not([aria-current]) .nav-label")).toHaveCount(2);
  for (const button of await dock.locator("button:not([aria-current])").all()) {
    await expect(button).toHaveCSS("width", "52px");
    await expect(button.locator(".nav-label")).toHaveCSS("opacity", "0");
  }
  await expect(dock).toHaveCSS("border-top-width", "1px");
  await expect(dock).toHaveCSS("backdrop-filter", "blur(24px)");
  await expect(log).toHaveCSS("width", "64px");
  await expect(pill).toHaveCSS("transition-duration", "0s");
  const [tabBox, pillBox, dockBox, logBox] = await Promise.all([
    active.boundingBox(), pill.boundingBox(), dock.boundingBox(), log.boundingBox(),
  ]);
  expect(pillBox).toEqual(tabBox);
  expect(dockBox!.x).toBe(20);
  expect(logBox!.x + logBox!.width).toBe(370);
  expect(logBox!.x - (dockBox!.x + dockBox!.width)).toBeGreaterThan(8);
}

for (const colorScheme of ["dark", "light"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test("Today dock and Trends chrome", async ({ page }) => {
      await seedSignedIn(page);
      const hideChecklist = page.getByRole("button", { name: "Hide Get started" });
      if (await hideChecklist.isVisible()) {
        await hideChecklist.click();
        await expect(hideChecklist).toBeHidden();
      }
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await verifyDock(page, "Today");
      await page.screenshot({ path: resolve(output, `today-${colorScheme}.png`) });

      await tab(page, "Trends");
      await verifyDock(page, "Trends");
      const charts = page.getByTestId("chart-bento");
      await expect(charts).toBeVisible();
      await expect(charts.locator(".chart-bento-glow")).toHaveCount(1);
      const card = charts.locator(".chart-bento-card").first();
      await expect(card).toHaveCSS("border-radius", "20px");
      await expect(card).toHaveCSS("background-image", "none");
      await expect(card).toHaveCSS("backdrop-filter", "none");
      await page.screenshot({ path: resolve(output, `trends-${colorScheme}.png`) });
    });
  });
}

test("Mike dock", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await seedSignedIn(page);
  await tab(page, "Mike");
  await verifyDock(page, "Mike");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: resolve(output, "mike-dark.png") });
});

test("the pill stretches in both directions", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
  await seedSignedIn(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  for (const { name, leading, trailing } of [
    { name: "Trends", leading: "right", trailing: "left" },
    { name: "Today", leading: "left", trailing: "right" },
  ] as const) {
    const dock = page.getByRole("navigation", { name: "Main" });
    const target = dock.getByRole("button", { name, exact: true });
    const sample = await target.evaluate(async (button) => {
      const nav = button.closest("nav")!;
      const pill = nav.querySelector<HTMLElement>(".ms-dock-pill")!;
      const oldLabel = nav.querySelector<HTMLElement>("[aria-current] .nav-label")!;
      const newLabel = button.querySelector<HTMLElement>(".nav-label")!;
      const before = pill.getBoundingClientRect();

      await new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          observer.disconnect();
          resolve();
        });
        observer.observe(pill, { attributes: true, attributeFilter: ["style"] });
        button.click();
      });

      const animations = [...pill.getAnimations(), ...oldLabel.getAnimations(), ...newLabel.getAnimations()];
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = 80;
      }
      const stretched = pill.getBoundingClientRect();
      const result = {
        edges: { left: stretched.left - before.left, right: stretched.right - before.right },
        oldLabelWidth: oldLabel.getBoundingClientRect().width,
        newLabelOpacity: getComputedStyle(newLabel).opacity,
      };
      for (const animation of animations) animation.finish();
      return result;
    });
    expect(Math.abs(sample.edges[leading])).toBeGreaterThan(10);
    expect(sample.edges[trailing]).toBeCloseTo(0);
    expect(sample.oldLabelWidth).toBeGreaterThan(0);
    expect(sample.newLabelOpacity).toBe("0");
    await expect(target).toHaveAttribute("aria-current", "page");
    await expect(target.locator(".nav-label")).toHaveCSS("opacity", "1");
  }
});

test("the dock follows a scrub and settles on the final tab", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await seedSignedIn(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const dock = page.getByRole("navigation", { name: "Main" });
  const pill = page.getByTestId("ms-dock-pill");
  const log = page.getByTestId("ms-add-button");
  const mike = dock.getByRole("button", { name: "Mike", exact: true });
  const start = (await pill.boundingBox())!;
  const end = (await log.boundingBox())!;
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 14, y);
  await expect(pill).toHaveClass(/ms-dock-pill--dragging/);
  expect((await pill.boundingBox())!.x).toBeCloseTo(start.x + 14);
  await page.mouse.move(end.x + end.width / 2, y, { steps: 12 });
  await page.mouse.up();

  await expect(mike).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("mike-add-sheet")).toBeHidden();
  expect(await pill.boundingBox()).toEqual(await mike.boundingBox());
});
