import { expect, test, type Page } from "@playwright/test";

/* R5-SCROLL · the desktop and tablet shell scrolls.
 *
 *  html, body and #root are overflow:hidden for the phone shell (it scrolls an inner
 *  .scroll-viewport). The desktop shell had no scroller of its own, so content taller
 *  than the window was unreachable by wheel, trackpad, touch or keyboard. The fix
 *  (desktop.css) makes the document itself scroll when a .desktop-shell is mounted;
 *  the phone rules are untouched. Checked here at 1024×768, 1280×720, 1440×700. */

test.setTimeout(120_000);

const CLOCK = new Date(2026, 11, 3, 12, 0, 0);

async function seed(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1") != null) return;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const entry = (id: string, foodId: string, name: string, grams: number, meal: string, addedAt: number) =>
      ({ id, date: today, foodId, name, grams, meal, addedAt });
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [
        entry("e-oats", "usda-173904", "Rolled oats, dry", 60, "breakfast", 1),
        entry("e-banana", "usda-173944", "Banana", 120, "breakfast", 2),
        entry("e-chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
        entry("e-apple", "usda-171688", "Apple, with skin", 100, "snacks", 5),
        entry("e-rice", "usda-169704", "Brown rice, cooked", 150, "dinner", 6),
      ],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
}

async function open(page: Page, width: number, height: number, ready: string) {
  await page.clock.setSystemTime(CLOCK);
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seed(page);
  await page.goto("/");
  await expect(page.locator(ready)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("today-meals")).toBeVisible();
  await page.waitForTimeout(300);
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const totalsBox = (page: Page) => page.locator("tr.is-totals").boundingBox();

/** The Totals row's bottom edge is inside the window. */
async function expectTotalsInView(page: Page, height: number) {
  const box = await totalsBox(page);
  expect(box, "Totals row exists").not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(height + 0.5);
  expect(box!.y).toBeGreaterThanOrEqual(0);
}

const SIZES = [[1024, 768], [1280, 720], [1440, 700]] as const;

for (const [width, height] of SIZES) {
  test(`R5SC: a wheel reaches the Totals row at ${width}×${height}`, async ({ page }) => {
    await open(page, width, height, ".desktop-rail");
    const docHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(docHeight, "content is taller than the window").toBeGreaterThan(height);
    // The bottom of the content column starts below the fold.
    const bottomOfContent = () => page.locator(".desktop-main-inner").evaluate((el) => el.getBoundingClientRect().bottom);
    expect(await bottomOfContent()).toBeGreaterThan(height);

    await page.mouse.move(width / 2, height / 2);
    for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 400);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
    await page.waitForTimeout(200);
    await expectTotalsInView(page, height);
    expect(await bottomOfContent(), "the end of the content is reachable").toBeLessThanOrEqual(height + 0.5);

    // The page ends where its content ends: nothing is scrollable past the bottom, and no sideways scroll.
    const metrics = await page.evaluate(() => ({
      max: document.documentElement.scrollHeight - window.innerHeight,
      y: window.scrollY,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(metrics.y).toBeLessThanOrEqual(metrics.max + 0.5);
    expect(metrics.sideways).toBeLessThanOrEqual(0);

    // The rail stays on screen the whole way (sticky, full height).
    const rail = await page.locator(".desktop-rail").boundingBox();
    expect(rail!.y).toBeGreaterThanOrEqual(-0.5);
    expect(rail!.y).toBeLessThanOrEqual(0.5);
    expect(rail!.height).toBeGreaterThanOrEqual(height - 1);
    await expect(page.locator(".desktop-rail").getByRole("button", { name: "Today", exact: true })).toBeInViewport();
  });
}

test("R5SC: PageDown and Space scroll the page, Home returns to the top (1280×720)", async ({ page }) => {
  await open(page, 1280, 720, ".desktop-rail");
  // Click the padding corner of the content column: it focuses the page without activating a control or the panel's own scroller.
  await page.locator(".desktop-main-inner").click({ position: { x: 3, y: 3 } });
  await page.keyboard.press("PageDown");
  await expect.poll(() => scrollY(page)).toBeGreaterThan(100);
  const afterPageDown = await scrollY(page);
  await page.keyboard.press("Space");
  await expect.poll(() => scrollY(page)).toBeGreaterThan(afterPageDown);
  await page.keyboard.press("End");
  await expect.poll(async () => {
    const m = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY);
    return m <= 1;
  }).toBe(true);
  await expectTotalsInView(page, 720);
  // Keyboard scrolling is animated: let End's scroll finish so Home isn't overridden by its last frame.
  let lastY = Number.NaN;
  await expect.poll(async () => {
    const y = await page.evaluate(() => window.scrollY);
    const still = y === lastY;
    lastY = y;
    return still;
  }, { intervals: [120, 120, 120, 200, 200, 400] }).toBe(true);
  await page.keyboard.press("Home");
  await expect.poll(() => scrollY(page)).toBe(0);
});

test("R5SC: tabbing to the last meal's + scrolls it into view (1024×768)", async ({ page }) => {
  await open(page, 1024, 768, ".desktop-rail");
  const last = page.getByRole("button", { name: /^Add food to /i }).last();
  expect((await last.boundingBox())!.y, "starts below the fold").toBeGreaterThan(768 - 20);
  // Forward from the page's start until focus lands on the last "+" button.
  await page.locator(".desktop-rail").getByRole("button", { name: "Today", exact: true }).focus();
  let reached = false;
  for (let i = 0; i < 80 && !reached; i += 1) {
    await page.keyboard.press("Tab");
    reached = await last.evaluate((el) => el === document.activeElement);
  }
  expect(reached, "Tab reaches the last Add food button").toBe(true);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
  await expect(last).toBeInViewport({ ratio: 1 });
  const box = (await last.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(768 + 0.5);
});

test("R5SC: the page behind a modal does not scroll (Add food, 1280×720)", async ({ page }) => {
  await open(page, 1280, 720, ".desktop-rail");
  await page.mouse.wheel(0, 200);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
  const before = await scrollY(page);
  await page.keyboard.press("a");
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await page.mouse.move(40, 360);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(250);
  expect(await scrollY(page)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Closing releases the lock, and the earlier position is kept.
  await page.mouse.move(640, 360);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(before);
});

test("R5SC: the drawer is the only thing a wheel scrolls while it is open (1024×768)", async ({ page }) => {
  await open(page, 1024, 768, ".desktop-rail");
  await page.locator(".tablet-context-toggle").click();
  await expect(page.locator("#desktop-context")).toBeVisible();
  await page.waitForTimeout(300);
  const before = await scrollY(page); // the click may have scrolled the pill into view
  await page.mouse.move(1024 - 100, 300); // over the drawer
  await page.mouse.wheel(0, 800);
  await page.waitForTimeout(250);
  expect(await scrollY(page), "the page behind the drawer stays put").toBe(before);
});

test("R5SC: the sticky drawer pill sticks below the top of the window while the page scrolls (768×1024)", async ({ page }) => {
  await open(page, 768, 1024, ".desktop-rail");
  const pill = page.locator(".tablet-context-toggle");
  await page.mouse.move(400, 500);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
  await page.waitForTimeout(200);
  const box = (await pill.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(7.5);
  expect(box.y).toBeLessThanOrEqual(8.5);
  await expect(pill).toBeInViewport();
});

test("R5SC: the phone shell is unchanged: the window never scrolls, its inner viewport does (402×874)", async ({ page }) => {
  await open(page, 402, 874, ".scroll-viewport");
  const styles = await page.evaluate(() => {
    const read = (el: Element) => {
      const cs = getComputedStyle(el);
      return { overflow: cs.overflow, height: cs.height, overscroll: cs.overscrollBehavior };
    };
    return { html: read(document.documentElement), body: read(document.body), root: read(document.getElementById("root")!) };
  });
  for (const key of ["html", "body", "root"] as const) {
    expect(styles[key].overflow, key).toBe("hidden");
    expect(styles[key].overscroll, key).toBe("none");
    expect(styles[key].height, key).toBe("874px");
  }
  const viewport = page.locator(".scroll-viewport").first();
  expect(await viewport.evaluate((el) => el.scrollHeight - el.clientHeight), "the phone page is taller than its viewport").toBeGreaterThan(0);
  await page.mouse.move(200, 500);
  // The phone screen is still settling right after load (entry motion), so keep wheeling until it moves.
  await expect.poll(async () => {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(150);
    return viewport.evaluate((el) => el.scrollTop);
  }, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await scrollY(page)).toBe(0);
});
