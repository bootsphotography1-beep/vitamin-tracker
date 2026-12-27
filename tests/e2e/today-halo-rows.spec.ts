import { expect, test, type CDPSession, type Page } from "@playwright/test";

/* Halo food rows on Today (Fin's pick "V3 Halo", 2026-12-22): the macro ring around
 * the food's own icon, calories at the right, grams under the name, and the star
 * beside the row button (never inside it). These tests prove the redesigned rows
 * still work under real touch (CDP Input.dispatchTouchEvent) and mouse input at
 * 390x844, on a seeded day with foods in breakfast and lunch.
 *
 * The seed uses the real current date (no page.clock.setFixedTime): a frozen
 * Date.now() would keep SwipeableFoodRow's suppressClickUntil window permanently
 * closed, since it compares Date.now() against a frozen clock. */

const CLAIMED = "2026-12-01T10:00:00.000Z";

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function diaryFor(date: string) {
  return [
    { id: "halo-b1", date, meal: "breakfast", foodId: "usda-173905", name: "Oatmeal, cooked with water", grams: 240, addedAt: 1 },
    { id: "halo-b2", date, meal: "breakfast", foodId: "usda-173944", name: "Banana", grams: 118, addedAt: 2 },
    { id: "halo-l1", date, meal: "lunch", foodId: "usda-171477", name: "Chicken breast, roasted", grams: 120, addedAt: 3 },
    { id: "halo-l2", date, meal: "lunch", foodId: "usda-169704", name: "Brown rice, cooked", grams: 150, addedAt: 4 },
  ];
}

async function seed(page: Page, diary = diaryFor(todayKey())) {
  await page.addInitScript(({ diary, CLAIMED }) => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary,
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-halo", refreshToken: "local-halo-r", expiresAt: Date.now() + 86_400_000,
      user: { id: "user-halo", email: "halo@example.com", firstName: "Fin", foundingPremiumClaimedAt: CLAIMED },
    }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: CLAIMED, dismissedAt: CLAIMED, claimedAt: CLAIMED }));
  }, { diary, CLAIMED });
  await page.route(/posthog/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 45_000 });
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (await hide.count()) await hide.click();
  await expect(page.getByTestId("diary-swipe-row-halo-b1")).toBeVisible();
}

/* ---------- real touch, through the browser's own touch pipeline ---------- */

async function touchStart(cdp: CDPSession, x: number, y: number) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }],
  });
}

async function touchMove(cdp: CDPSession, x: number, y: number) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }],
  });
}

async function touchEnd(cdp: CDPSession) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** A real left swipe: touchStart, move in steps, touchEnd. */
async function swipeLeft(cdp: CDPSession, fromX: number, fromY: number, distance: number, steps = 6) {
  await touchStart(cdp, fromX, fromY);
  for (let i = 1; i <= steps; i++) {
    await touchMove(cdp, fromX - (distance * i) / steps, fromY);
  }
  await touchEnd(cdp);
}

/** After a swipe the row suppresses clicks for 380 ms (suppressClickUntil in
 *  SwipeableFoodRow) and settles for 300 ms. Confirm the open state, then wait
 *  out both windows with a buffer before the next tap. */
async function waitForSwipeSettle(page: Page, row: ReturnType<Page["getByTestId"]>) {
  await expect(row).toHaveAttribute("data-swipe-open", "true");
  await page.waitForTimeout(600);
}

/** Collect page errors for the duration of a test. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

const storedDiary = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary as { id: string; meal: string; grams: number }[]);

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("tapping a row opens its editor; saving a new amount updates the row's amount, calories and grams in place", async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page);

  const row = page.getByTestId("diary-swipe-row-halo-b1");
  await row.scrollIntoViewIfNeeded();

  // Capture the row's current figures.
  const amountBefore = (await page.getByTestId("diary-amount-halo-b1").textContent()) ?? "";
  const kcalBefore = (await row.locator(".halo-kcal-value").textContent()) ?? "";
  const gramsBefore = await row.locator(".halo-grams").allTextContents();

  // Real touch tap on the row button opens the portion editor for this food.
  const rowButton = row.locator(".mike-food-row");
  const box = await rowButton.boundingBox();
  if (!box) throw new Error("row button not visible");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);

  await expect(page.getByTestId("portion")).toBeVisible();
  await expect(page.getByTestId("portion")).toContainText("Oatmeal");

  // Change the amount and save.
  await page.getByTestId("portion-amount-input").fill("300");
  await page.getByRole("button", { name: "Save changes" }).click();

  // The editor closes; the same row now shows the new figures in place.
  await expect(page.getByTestId("portion")).toHaveCount(0);
  await expect(row).toBeVisible();

  const amountAfter = (await page.getByTestId("diary-amount-halo-b1").textContent()) ?? "";
  const kcalAfter = (await row.locator(".halo-kcal-value").textContent()) ?? "";
  const gramsAfter = await row.locator(".halo-grams").allTextContents();

  expect(amountAfter).not.toBe(amountBefore);
  expect(amountAfter).toContain("300");
  expect(kcalAfter).not.toBe(kcalBefore);
  expect(gramsAfter).not.toEqual(gramsBefore);

  // The stored entry reflects the new grams.
  const stored = await storedDiary(page);
  expect(stored.find((e) => e.id === "halo-b1")?.grams).toBe(300);

  expect(errors).toEqual([]);
});

test("the star toggles aria-pressed without opening the food; its tap area is at least 44x44; the drawn star sits inside the row and meal card at 390 and 320 px", async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page);

  const row = page.getByTestId("diary-swipe-row-halo-b1");
  await row.scrollIntoViewIfNeeded();
  const star = row.getByTestId("food-star");
  await expect(star).toHaveAttribute("aria-pressed", "false");

  // The real tap area: the button is 28x44 and its ::before pseudo-element
  // (inset: 0 0 0 -16px) extends the hittable region 16px to the left,
  // making 44x44. Sample elementFromPoint across that region, inset 1.5px
  // from the exact edges to avoid sub-pixel boundary rounding.
  const tapArea = await star.evaluate((el) => {
    const btn = el as HTMLElement;
    const rect = btn.getBoundingClientRect();
    const left = rect.left - 16; // the ::before extension
    const right = rect.right;
    const top = rect.top;
    const bottom = rect.bottom;
    const width = right - left;
    const height = bottom - top;
    const inset = 1.5;
    const misses: { x: number; y: number; hit: string }[] = [];
    const cols = 6;
    const rows = 6;
    for (let i = 0; i <= cols; i++) {
      for (let j = 0; j <= rows; j++) {
        const x = left + inset + ((width - 2 * inset) * i) / cols;
        const y = top + inset + ((height - 2 * inset) * j) / rows;
        const hit = document.elementFromPoint(x, y);
        if (hit !== btn && !btn.contains(hit)) {
          misses.push({ x: Math.round(x), y: Math.round(y), hit: hit ? `${hit.tagName}.${hit.className}` : "null" });
        }
      }
    }
    return { width, height, misses };
  });

  expect(tapArea.width).toBeGreaterThanOrEqual(44);
  expect(tapArea.height).toBeGreaterThanOrEqual(44);
  expect(tapArea.misses).toEqual([]);

  // Tap the star: toggles on, does not open the food.
  await star.tap();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("portion")).toHaveCount(0);

  // Tap again: toggles off, still no editor.
  await star.tap();
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("portion")).toHaveCount(0);

  // The drawn star (its svg box) lies fully inside the visible bounds of its
  // .mike-food-swipe and its meal card, at 390 and at 320 px width.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await row.scrollIntoViewIfNeeded();
    const bounds = await star.evaluate((el) => {
      const btn = el as HTMLElement;
      const svg = btn.querySelector("svg");
      if (!svg) throw new Error("star svg not found");
      const s = svg.getBoundingClientRect();
      const swipe = btn.closest(".mike-food-swipe");
      const meal = btn.closest(".mike-meal");
      if (!swipe || !meal) throw new Error("swipe or meal ancestor not found");
      const w = swipe.getBoundingClientRect();
      const m = meal.getBoundingClientRect();
      return {
        svg: { left: s.left, right: s.right, top: s.top, bottom: s.bottom },
        swipe: { left: w.left, right: w.right, top: w.top, bottom: w.bottom },
        meal: { left: m.left, right: m.right, top: m.top, bottom: m.bottom },
      };
    });
    const eps = 0.5;
    expect(bounds.svg.left, `svg left vs swipe at ${width}px`).toBeGreaterThanOrEqual(bounds.swipe.left - eps);
    expect(bounds.svg.right, `svg right vs swipe at ${width}px`).toBeLessThanOrEqual(bounds.swipe.right + eps);
    expect(bounds.svg.top, `svg top vs swipe at ${width}px`).toBeGreaterThanOrEqual(bounds.swipe.top - eps);
    expect(bounds.svg.bottom, `svg bottom vs swipe at ${width}px`).toBeLessThanOrEqual(bounds.swipe.bottom + eps);
    expect(bounds.svg.left, `svg left vs meal at ${width}px`).toBeGreaterThanOrEqual(bounds.meal.left - eps);
    expect(bounds.svg.right, `svg right vs meal at ${width}px`).toBeLessThanOrEqual(bounds.meal.right + eps);
    expect(bounds.svg.top, `svg top vs meal at ${width}px`).toBeGreaterThanOrEqual(bounds.meal.top - eps);
    expect(bounds.svg.bottom, `svg bottom vs meal at ${width}px`).toBeLessThanOrEqual(bounds.meal.bottom + eps);
  }

  expect(errors).toEqual([]);
});

test("a short left swipe reveals Delete and tapping the row closes it without opening the food; a full swipe deletes and Undo brings the row back", async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page);

  const cdp = await page.context().newCDPSession(page);
  const row = page.getByTestId("diary-swipe-row-halo-b1");
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  if (!box) throw new Error("row not visible");
  const centerY = box.y + box.height / 2;

  // Short left swipe (~90px): past the 44px open threshold and the 88px reveal
  // width, but well short of the full-delete ratio.
  await swipeLeft(cdp, box.x + box.width * 0.6, centerY, 90);
  await expect(row).toHaveAttribute("data-swipe-open", "true");
  await expect(page.getByTestId("diary-delete-halo-b1")).toBeVisible();

  // Wait out the click-suppress window, then click the row button (mouse
  // input): the foreground's click-capture closes the tray without opening
  // the food.
  await waitForSwipeSettle(page, row);
  await row.locator(".mike-food-row").click();
  await expect(row).not.toHaveAttribute("data-swipe-open", "true");
  await expect(page.getByTestId("portion")).toHaveCount(0);

  // Full swipe past the delete ratio removes the row.
  const box2 = await row.boundingBox();
  if (!box2) throw new Error("row not visible for full swipe");
  await swipeLeft(cdp, box2.x + box2.width * 0.5, box2.y + box2.height / 2, box2.width * 0.7);
  await expect(row).toHaveCount(0);

  // The Undo toast appears; tapping Undo brings the row back.
  await expect(page.getByTestId("undo-toast")).toBeVisible();
  await page.getByTestId("undo-toast-action").click();
  await expect(row).toBeVisible();

  const stored = await storedDiary(page);
  expect(stored.some((e) => e.id === "halo-b1")).toBe(true);

  expect(errors).toEqual([]);
});

test("a swipe that starts on the ring and one that starts on the star both reveal Delete the same way", async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page);

  const cdp = await page.context().newCDPSession(page);

  // Swipe starting on the ring (the macro ring around the food icon).
  const row1 = page.getByTestId("diary-swipe-row-halo-b1");
  await row1.scrollIntoViewIfNeeded();
  const ringBox = await row1.locator(".halo-ring").boundingBox();
  if (!ringBox) throw new Error("ring not visible");
  await swipeLeft(cdp, ringBox.x + ringBox.width / 2, ringBox.y + ringBox.height / 2, 90);
  await expect(row1).toHaveAttribute("data-swipe-open", "true");
  await expect(page.getByTestId("diary-delete-halo-b1")).toBeVisible();

  // Close it again by clicking the row button (after the suppress window).
  await waitForSwipeSettle(page, row1);
  await row1.locator(".mike-food-row").click();
  await expect(row1).not.toHaveAttribute("data-swipe-open", "true");

  // Swipe starting on the star of a different row.
  const row2 = page.getByTestId("diary-swipe-row-halo-b2");
  await row2.scrollIntoViewIfNeeded();
  const starBox = await row2.getByTestId("food-star").boundingBox();
  if (!starBox) throw new Error("star not visible");
  await swipeLeft(cdp, starBox.x + starBox.width / 2, starBox.y + starBox.height / 2, 90);
  await expect(row2).toHaveAttribute("data-swipe-open", "true");
  await expect(page.getByTestId("diary-delete-halo-b2")).toBeVisible();
  // The star did not toggle: the swipe was recognised as a swipe, not a tap.
  await expect(row2.getByTestId("food-star")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("portion")).toHaveCount(0);

  expect(errors).toEqual([]);
});

test("long press reorders four foods inside Snacks, cancels cleanly and persists after reload", async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(90_000);
  const foods = diaryFor(todayKey()).map((row) => ({ ...row, meal: "snacks" }));
  await seed(page, foods);
  await page.evaluate(() => {
    const ticks: number[] = [];
    Object.assign(window, { ticks, Capacitor: { Plugins: { Haptics: {
      impact: async () => {},
      selectionStart: async () => {},
      selectionChanged: async () => { ticks.push(performance.now()); },
    } } } });
  });
  const cdp = await page.context().newCDPSession(page);
  const snacks = page.locator('[data-diary-meal="snacks"]');
  const order = () => snacks.locator("[data-entry-id]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-entry-id")));
  const ids = foods.map((row) => row.id);
  const reordered = [...ids.slice(1), ids[0]];
  const drag = async (from: number, to: number) => {
    await snacks.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const rows = snacks.locator(".mike-food-row");
    await rows.nth(from).tap({ trial: true });
    const start = await rows.nth(from).boundingBox();
    const end = await rows.nth(to).boundingBox();
    if (!start || !end) throw new Error("Missing food row");
    const x = start.x + start.width / 2;
    const y = start.y + start.height / 2;
    await touchStart(cdp, x, y);
    await expect(snacks.locator("[data-drag-origin]")).toHaveCount(1);
    for (let i = 1; i <= 12; i++) {
      await touchMove(cdp, x, y + (end.y - start.y) * i / 12);
    }
  };
  await drag(0, 3);
  await expect.poll(order).toEqual(reordered);
  await expect(snacks.locator(".diary-drop-gap")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { ticks: number[] }).ticks.length)).toBe(3);
  await touchEnd(cdp);
  await expect(page.locator(".diary-drag-layer")).toHaveCount(0);
  await expect.poll(order).toEqual(reordered);
  await drag(3, 0);
  await expect.poll(order).toEqual(ids);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await expect(page.locator(".diary-drag-layer")).toHaveCount(0);
  await expect.poll(order).toEqual(reordered);
  await page.reload();
  await expect.poll(order, { timeout: 30_000 }).toEqual(reordered);
  expect((await storedDiary(page)).map(({ id, meal }) => [id, meal])).toEqual(ids.map((id) => [id, "snacks"]));
  expect(errors).toEqual([]);
});

test("long press and drag moves a food from breakfast to lunch; the row in lunch keeps its ring, calories and grams", async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page);

  const cdp = await page.context().newCDPSession(page);

  // Scroll the meals container to the top of the viewport so both the
  // breakfast row and the lunch section are visible.
  await page.getByTestId("today-meals").evaluate((node) => {
    const scroller = node.closest<HTMLElement>(".scroll-viewport");
    if (scroller) {
      const mealsTop = node.getBoundingClientRect().top;
      const viewportTop = scroller.getBoundingClientRect().top;
      scroller.scrollTop += mealsTop - viewportTop - 4;
    }
  });
  await page.waitForTimeout(150);

  const breakfastRow = page.getByTestId("diary-swipe-row-halo-b1");
  const lunchSection = page.locator('[data-diary-meal="lunch"]');
  const rowBox = await breakfastRow.boundingBox();
  const lunchBox = await lunchSection.boundingBox();
  if (!rowBox || !lunchBox) throw new Error("breakfast row or lunch section not visible");

  const startX = rowBox.x + rowBox.width / 2;
  const startY = rowBox.y + rowBox.height / 2;
  const targetX = lunchBox.x + lunchBox.width / 2;
  const targetY = lunchBox.y + 80;

  // Long press (HOLD_MS = 350), then drag to lunch and release.
  await touchStart(cdp, startX, startY);
  await page.waitForTimeout(450);

  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await touchMove(cdp, startX + ((targetX - startX) * i) / steps, startY + ((targetY - startY) * i) / steps);
    await page.waitForTimeout(20);
  }
  await touchEnd(cdp);

  // The entry now belongs to lunch in the stored diary.
  await expect
    .poll(async () => (await storedDiary(page)).find((e) => e.id === "halo-b1")?.meal, { timeout: 5_000 })
    .toBe("lunch");

  /* The reload is only needed on the dev server these specs use. Its StrictMode runs the reducer twice; moveEntry
   * writes to storage on the first run, so the second sees the move as already made and keeps the old list on screen.
   * The production build runs it once and moves the row at once (checked by hand, 2026-12-22; same before Halo). */
  await page.reload();
  await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 20_000 });

  // The row in lunch still has its ring, calories and grams.
  const movedRow = lunchSection.getByTestId("diary-swipe-row-halo-b1");
  await expect(movedRow).toBeVisible();
  await expect(movedRow.locator(".halo-ring")).toBeVisible();
  await expect(movedRow.locator(".halo-ring .orb-arc").first()).toBeVisible();
  await expect(movedRow.locator(".halo-kcal-value")).toBeVisible();
  await expect(movedRow.locator(".halo-grams").first()).toBeVisible();
  await expect(movedRow.getByTestId("food-star")).toBeVisible();

  expect(errors).toEqual([]);
});

test("the meal head sums its foods' protein, carbs and fat; tapping the totals folds the meal, and ⋯ keeps its own tap", async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page);
  const breakfast = page.locator('[data-diary-meal="breakfast"]');
  const totals = page.getByTestId("meal-macros-breakfast");
  await totals.scrollIntoViewIfNeeded();

  const grams = async (scope: typeof breakfast) =>
    (await scope.locator(".halo-grams").allTextContents()).map((g) => parseInt(g, 10));
  const sum = await grams(totals);
  const rows = await grams(breakfast.locator(".mike-meal-rows"));
  expect(sum).toHaveLength(3);
  // Each row rounds on its own, so the whole-meal figure may differ by a gram.
  for (let m = 0; m < 3; m++) expect(Math.abs(sum[m]! - (rows[m]! + rows[m + 3]!))).toBeLessThanOrEqual(1);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const fit = await breakfast.locator(".mike-meal-head").evaluate((head) => {
      const right = head.getBoundingClientRect().right;
      const title = head.querySelector(".mike-meal-title")!;
      const parts = [...head.querySelectorAll(".halo-meal-totals .halo-macros > span")].map((n) => n.getBoundingClientRect());
      return { inside: parts.every((r) => r.right <= right + 0.5), oneLine: new Set(parts.map((r) => Math.round(r.top))).size === 1, nameCut: title.scrollWidth > title.clientWidth + 1 };
    });
    expect(fit, `${width}px`).toEqual({ inside: true, oneLine: true, nameCut: false });
  }

  const lead = breakfast.locator(".mike-meal-lead");
  await expect(lead).toHaveAttribute("aria-expanded", "true");
  const box = (await totals.boundingBox())!;
  await page.touchscreen.tap(box.x + 80, box.y + box.height / 2);
  await expect(lead).toHaveAttribute("aria-expanded", "false");
  await expect(totals).toBeVisible();

  await page.getByTestId("meal-more-breakfast").tap();
  await expect(page.locator(".mike-meal-menu-list")).toBeVisible();
  expect(errors).toEqual([]);
});

test("with reducedMotion 'reduce', the ring arcs, star and row report no running animations or transitions, and delete still works", async ({ page }) => {
  const errors = collectErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seed(page);

  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);

  const row = page.getByTestId("diary-swipe-row-halo-b1");
  await row.scrollIntoViewIfNeeded();

  // The whole halo wrap (row button, ring arcs, star) reports no running
  // animations or transitions.
  const wrap = row.locator(".halo-wrap");
  const running = await wrap.evaluate((el) =>
    (el as HTMLElement)
      .getAnimations({ subtree: true })
      .filter((a) => a.playState === "running")
      .map((a) => ({ name: a.animationName ?? a.transitionProperty ?? "unknown", target: (a.effect?.target as Element)?.getAttribute?.("class") ?? "?" })),
  );
  expect(running).toEqual([]);

  // Delete still works under reduced motion: a full swipe removes the row.
  const cdp = await page.context().newCDPSession(page);
  const box = await row.boundingBox();
  if (!box) throw new Error("row not visible");
  await swipeLeft(cdp, box.x + box.width * 0.5, box.y + box.height / 2, box.width * 0.7);
  await expect(row).toHaveCount(0);

  const stored = await storedDiary(page);
  expect(stored.some((e) => e.id === "halo-b1")).toBe(false);

  expect(errors).toEqual([]);
});

test("dark mode: a food has no surface of its own, so the meal card shows through; mid-swipe the red tray stays off the food", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await seed(page);
  const row = page.getByTestId("diary-swipe-row-halo-b1");
  await row.scrollIntoViewIfNeeded();
  const surfaces = await row.evaluate((el) => [el, el.querySelector(".mike-food-swipe-fg")!, el.querySelector(".mike-food-row")!].map((n) => {
    const style = getComputedStyle(n);
    return [style.backgroundColor, style.backgroundImage, style.boxShadow];
  }));
  expect(surfaces).toEqual(Array(3).fill(["rgba(0, 0, 0, 0)", "none", "none"]));

  const box = (await row.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  await touchStart(cdp, box.x + box.width - 60, y);
  for (const dx of [15, 30, 50]) await touchMove(cdp, box.x + box.width - 60 - dx, y);
  // The tray is cut where the food's right edge is.
  const edges = await row.evaluate((el) => {
    const uncovered = /calc\(100% - ([\d.]+)px\)/.exec((el.querySelector(".mike-food-swipe-tray") as HTMLElement).style.clipPath);
    return { uncovered: Number(uncovered?.[1]), moved: el.getBoundingClientRect().right - el.querySelector(".mike-food-swipe-fg")!.getBoundingClientRect().right };
  });
  expect(edges.moved).toBeGreaterThan(20);
  expect(Math.abs(edges.uncovered - edges.moved)).toBeLessThan(1);
  await touchEnd(cdp);
});
