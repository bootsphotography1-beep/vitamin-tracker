import { expect, test, type Locator, type Page } from "@playwright/test";

/* Mike portion reachability · Build 162.
 *
 * Preserves the R8 PRODUCT BUG portion coverage that the Build 162 diary spec
 * (tests/e2e/mike-audit-regressions.spec.ts) no longer carries — see
 * `git show HEAD:tests/e2e/mike-audit-regressions.spec.ts`: the long-title
 * portion editor's close target must measure at least 44x44 and be hittable at
 * its own centre, at 390 and 320 px with Accessibility Extra Large text in
 * light and dark, and the bottom scroll must reach the actions without overlap
 * or excess gap — for a new add and for editing a stored entry.
 *
 * The current phone UI is the v7 portion layout (PortionScreen v7Phone): the
 * close target is the .ins-detail-head .ins-icon-btn ("Back to search" on a new
 * add, "Close" when editing), a new add lives in the Add food sheet whose
 * .mike-add-sheet-footer floats over the .mike-add-sheet-scroll list, and
 * editing a stored entry is a pushed route whose .scroll-viewport ends at the
 * allocated [data-testid="phone-route-footer"] above the dock.
 *
 * Onboarding is seeded offline exactly like tests/e2e/mike-next-log.spec.ts:
 * every non-localhost request is aborted, the app boots once, localStorage is
 * seeded, and the page reloads into a fully onboarded device. No sleeps: route
 * and sheet transitions are awaited by waiting for their animations to finish
 * plus frame-sampled box stability, and every assertion is single-shot against
 * the settled layout.
 */

test.use({ hasTouch: true, isMobile: true });

const NOON = new Date(2026, 10, 20, 12); // Fri, Nov 20 2026, 12:00 local
const TODAY = "2026-11-20";
const OATS = "usda-173905";
const LONG_NAME = "Oatmeal, cooked with water";

/** The portion editor header's dismiss control (v7 phone layout). */
const CLOSE_SEL = ".food-detail .ins-detail-head .ins-icon-btn";
/** New add: the Add food sheet's scroll list and its floating action bar. */
const SHEET_SCROLLER_SEL = ".mike-add-sheet-scroll";
const SHEET_FOOTER_SEL = '[data-testid="mike-add-sheet-footer"]';
/** Edit: the pushed route's scroll viewport and its allocated action footer. */
const ROUTE_SCROLLER_SEL = '.phone-shell[data-route="portion"] .mike-refresh-surface > .scroll-viewport';
const ROUTE_FOOTER_SEL = '[data-testid="phone-route-footer"]';

function commitSel(footerSel: string) {
  return `${footerSel} [data-testid="portion-commit-lane"] button`;
}

/** The commit action inside a footer, pinned by its accessible name. */
function commitButton(page: Page, footerSel: string, name: string) {
  return page.locator(footerSel).getByTestId("portion-commit-lane").getByRole("button", { name, exact: true });
}

/** Seeds a fully onboarded device offline, per tests/e2e/mike-next-log.spec.ts. */
async function seedOnboardedOffline(page: Page, diary: Array<Record<string, unknown>>) {
  await page.clock.setFixedTime(NOON);
  // Offline: nothing but the local dev server may be reached.
  await page.route(/^https?:\/\/(?!localhost:)/, (route) => route.abort());
  // Accessibility Extra Large on every navigation.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
  });
  await page.goto("/");
  await page.evaluate(({ diary, TODAY }) => {
    localStorage.clear();
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("mike:streak-committed-date:v1", TODAY);
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary,
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, { diary, TODAY });
  await page.reload();
  // The first navigation after a cold dev-server start compiles the app.
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
}

/** Opens the long-title portion editor for a new add: per-meal Add food → search → result. */
async function openLongTitlePortionFromSearch(page: Page) {
  const add = page.getByRole("button", { name: "Add food to Breakfast", exact: true });
  await add.scrollIntoViewIfNeeded();
  await add.tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("Oatmeal");
  const result = page.locator(`[data-result-row="${OATS}"]`).first();
  await expect(result).toBeVisible();
  await result.tap();
  await expect(page.getByTestId("portion")).toContainText(LONG_NAME);
}

/** Opens the long-title portion editor for the stored Oatmeal entry on Today. */
async function openStoredLongTitlePortion(page: Page) {
  const row = page.locator(".mike-food-row").first();
  await expect(row).toContainText("Oatmeal");
  await row.scrollIntoViewIfNeeded();
  await row.tap();
  await expect(page.getByTestId("portion")).toContainText(LONG_NAME);
}

/**
 * Waits until the portion layout is truly at rest. A bare box comparison is not
 * enough, in either direction: the first frames of a route push and a spring's
 * zero-velocity instant can look identical while the pane is still transformed
 * (the route blend slides and scales the incoming pane from 98.5%, so the close
 * target measures ~43.3-43.99 mid-flight and exactly 44 once finished), and the
 * window after render but before the blend starts (it plays only after Suspense
 * reveals the screen) shows the final boxes while the transition is still about
 * to run. The predicate therefore runs synchronously once per animation frame —
 * waitForFunction awaits a returned promise only once instead of polling it —
 * tracks on window whether a finite animation on the measured subtree has been
 * SEEN running, waits for all of them to finish (ambient infinite loops such as
 * the body::after depth-drift are ignored), and requires every measured box to
 * be identical across consecutive frames. Condition-based, never a fixed sleep.
 */
async function waitForSettledLayout(page: Page, selectors: string[]) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => { delete (window as unknown as Record<string, unknown>).__portionSettle; });
  await page.waitForFunction((sels) => {
    const w = window as unknown as {
      __portionSettle?: { seen: boolean; stable: number; last: number[][] | null };
    };
    const state = (w.__portionSettle ??= { seen: false, stable: 0, last: null });
    const found = sels.map((s) => document.querySelector(s));
    if (found.some((el) => el === null)) {
      state.stable = 0;
      state.last = null;
      return false;
    }
    const roots = found as Element[];
    const finiteRunning = document.getAnimations().filter((a) => {
      if (a.playState !== "running") return false;
      const effect = a.effect as KeyframeEffect | null;
      const timing = effect?.getTiming();
      if (timing && timing.iterations === Infinity) return false;
      const target = effect?.target;
      if (!(target instanceof Element)) return false;
      return roots.some((r) => r === target || r.contains(target) || target.contains(r));
    });
    if (finiteRunning.length > 0) {
      state.seen = true;
      state.stable = 0;
      state.last = null;
      return false;
    }
    const now = roots.map((el) => {
      const b = el.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height];
    });
    const same = state.last !== null && now.every((b, i) => b.every((v, j) => v === (state.last as number[][])[i][j]));
    state.stable = same ? state.stable + 1 : 0;
    state.last = now;
    // If a transition has been seen, a few still frames after it finished are
    // enough; if none has ever been seen, allow a late-starting transition a
    // longer stillness window before accepting (reduced motion never animates).
    const needed = state.seen ? 3 : 30;
    return state.stable >= needed;
  }, selectors, { timeout: 20_000, polling: "raf" });
}

async function boxOf(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error(`element has no box: ${locator}`);
  return b;
}

/** A centre-coordinate hit test: the topmost element at the centre must be the target or its descendant. */
async function expectHittableAtCenter(page: Page, locator: Locator, what: string) {
  const b = await boxOf(locator);
  const handle = await locator.elementHandle();
  expect(handle, `${what} element handle`).not.toBeNull();
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  const hit = await page.evaluate(([el, px, py]) => {
    const target = document.elementFromPoint(px, py);
    return target !== null && (target === el || el.contains(target));
  }, [handle, x, y] as const);
  expect(hit, `${what} is hittable at its centre (${x.toFixed(1)}, ${y.toFixed(1)})`).toBe(true);
}

/** The close target: 44x44 or larger, fully on screen, above the long title, hittable at its centre. */
async function expectCloseTarget(page: Page, viewportWidth: number, label: string) {
  const close = page.locator(CLOSE_SEL);
  await expect(close).toHaveCount(1);
  await expect(close).toHaveAttribute("aria-label", label);
  const c = await boxOf(close);
  expect(c.width, "close target width").toBeGreaterThanOrEqual(44);
  expect(c.height, "close target height").toBeGreaterThanOrEqual(44);
  expect(c.x, "close target left edge").toBeGreaterThanOrEqual(0);
  expect(c.y, "close target top edge").toBeGreaterThanOrEqual(0);
  expect(c.x + c.width, "close target right edge").toBeLessThanOrEqual(viewportWidth);
  const title = page.getByTestId("portion");
  const t = await boxOf(title);
  expect(c.y + c.height, "close target owns its row above the long title").toBeLessThanOrEqual(t.y + 1);
  expect(t.x, "long title left edge").toBeGreaterThanOrEqual(0);
  expect(t.x + t.width, "long title right edge").toBeLessThanOrEqual(viewportWidth);
  await expectHittableAtCenter(page, close, `portion close target (${label})`);
}

/** Scrolls a scroller to its maximum and waits until the scroll position arrives. */
async function scrollToBottom(page: Page, selector: string) {
  const scroller = page.locator(selector);
  await expect(scroller).toHaveCount(1);
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForFunction((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    return Math.abs(el.scrollTop - (el.scrollHeight - el.clientHeight)) <= 1;
  }, selector, { timeout: 10_000 });
}

/** The commit action before any scroll: fully on screen and hittable at its centre. */
async function expectCommitAtRest(page: Page, footerSel: string, name: string, viewportHeight: number) {
  const commit = commitButton(page, footerSel, name);
  await expect(commit).toHaveCount(1);
  const c = await boxOf(commit);
  expect(c.height, "commit height").toBeGreaterThanOrEqual(44);
  expect(c.y, "commit top edge").toBeGreaterThanOrEqual(0);
  expect(c.y + c.height, "commit bottom edge").toBeLessThanOrEqual(viewportHeight);
  await expectHittableAtCenter(page, commit, `commit (${name})`);
}

/**
 * New add, scrolled to the bottom: the floating action bar is flush with the
 * screen bottom, the scroll list reaches its bottom edge (no dead zone beneath
 * the actions), the commit sits inside the bar near the screen bottom, and the
 * last scroll-content control clears the bar — no overlap, no excess gap.
 */
async function expectNewAddBottomScroll(page: Page, viewportHeight: number) {
  const footer = page.locator(SHEET_FOOTER_SEL);
  const scroller = page.locator(SHEET_SCROLLER_SEL);
  const commit = commitButton(page, SHEET_FOOTER_SEL, "Log to breakfast");
  const f = await boxOf(footer);
  const s = await boxOf(scroller);
  const c = await boxOf(commit);
  expect(Math.abs(f.y + f.height - viewportHeight), "action bar flush with the screen bottom").toBeLessThanOrEqual(1);
  expect(s.y + s.height, "scroll list reaches the action bar's bottom edge").toBeGreaterThanOrEqual(f.y + f.height - 1);
  expect(c.y, "commit inside the action bar").toBeGreaterThanOrEqual(f.y - 1);
  expect(c.y + c.height, "commit inside the action bar").toBeLessThanOrEqual(f.y + f.height + 1);
  expect(c.y + c.height, "commit fully on screen").toBeLessThanOrEqual(viewportHeight);
  expect(viewportHeight - (c.y + c.height), "no excess gap below the commit action").toBeLessThanOrEqual(40);
  await expectHittableAtCenter(page, commit, "Log to breakfast commit");
  const lastToggle = page.locator(".ins-disclosure-head").last();
  const d = await boxOf(lastToggle);
  expect(d.y, "last scroll-content control on screen").toBeGreaterThanOrEqual(0);
  expect(d.y + d.height, "last scroll-content control clears the action bar").toBeLessThanOrEqual(f.y + 1);
  await expectHittableAtCenter(page, lastToggle, "last portion section toggle");
}

/**
 * Stored entry, scrolled to the bottom: the scroll viewport ends at the
 * allocated footer stack (no overlap, gap within 40px), Delete entry is
 * reached in full above the footer, and Save stays above the dock.
 */
async function expectEditBottomScroll(page: Page, viewportHeight: number) {
  const scroller = page.locator(ROUTE_SCROLLER_SEL);
  const footer = page.locator(ROUTE_FOOTER_SEL);
  const phoneBottom = page.locator(".phone-bottom");
  const dock = page.getByRole("navigation", { name: "Main" });
  const save = commitButton(page, ROUTE_FOOTER_SEL, "Save");
  const remove = page.getByTestId("portion-remove-entry");
  const s = await boxOf(scroller);
  const f = await boxOf(footer);
  const p = await boxOf(phoneBottom);
  expect(s.y + s.height, "scroll viewport does not overlap the footer stack").toBeLessThanOrEqual(p.y + 1);
  expect(s.y + s.height, "scroll viewport does not overlap the action footer").toBeLessThanOrEqual(f.y + 1);
  expect(f.y - (s.y + s.height), "no excess gap between scroll viewport and action footer").toBeLessThanOrEqual(40);
  const r = await boxOf(remove);
  expect(r.height, "Delete entry height").toBeGreaterThanOrEqual(44);
  expect(r.y, "Delete entry top edge").toBeGreaterThanOrEqual(0);
  expect(r.y + r.height, "Delete entry reached in full above the footer").toBeLessThanOrEqual(f.y + 1);
  await expectHittableAtCenter(page, remove, "Delete entry");
  const d = await boxOf(dock);
  const v = await boxOf(save);
  expect(v.height, "Save height").toBeGreaterThanOrEqual(44);
  expect(v.y, "Save top edge").toBeGreaterThanOrEqual(0);
  expect(v.y + v.height, "Save above the dock").toBeLessThanOrEqual(d.y);
  expect(d.y + d.height, "dock fully on screen").toBeLessThanOrEqual(viewportHeight);
  await expectHittableAtCenter(page, save, "Save commit");
}

for (const [width, height] of [[390, 844], [320, 700]] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}x${height} ${colorScheme}, Accessibility Extra Large`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("new add: long-title portion close target and bottom-scroll actions", async ({ page }) => {
        test.setTimeout(90_000);
        await seedOnboardedOffline(page, []);
        await openLongTitlePortionFromSearch(page);
        await waitForSettledLayout(page, [CLOSE_SEL, commitSel(SHEET_FOOTER_SEL), SHEET_FOOTER_SEL, SHEET_SCROLLER_SEL]);
        await expectCloseTarget(page, width, "Back to search");
        await expectCommitAtRest(page, SHEET_FOOTER_SEL, "Log to breakfast", height);
        await scrollToBottom(page, SHEET_SCROLLER_SEL);
        await waitForSettledLayout(page, [CLOSE_SEL, commitSel(SHEET_FOOTER_SEL), SHEET_FOOTER_SEL, SHEET_SCROLLER_SEL]);
        await expectNewAddBottomScroll(page, height);
      });

      test("stored entry: long-title portion close target and bottom-scroll actions", async ({ page }) => {
        test.setTimeout(90_000);
        await seedOnboardedOffline(page, [{
          id: "portion-reachability-oats", date: TODAY, meal: "breakfast", foodId: OATS,
          name: LONG_NAME, qualifier: "cooked", grams: 234, addedAt: NOON.getTime(),
        }]);
        await openStoredLongTitlePortion(page);
        await waitForSettledLayout(page, [CLOSE_SEL, commitSel(ROUTE_FOOTER_SEL), ROUTE_FOOTER_SEL, ROUTE_SCROLLER_SEL]);
        await expectCloseTarget(page, width, "Close");
        await expectCommitAtRest(page, ROUTE_FOOTER_SEL, "Save", height);
        // Save must also clear the dock before any scroll.
        const dockTop = (await boxOf(page.getByRole("navigation", { name: "Main" }))).y;
        const saveBox = await boxOf(commitButton(page, ROUTE_FOOTER_SEL, "Save"));
        expect(saveBox.y + saveBox.height, "Save above the dock before any scroll").toBeLessThanOrEqual(dockTop);
        await scrollToBottom(page, ROUTE_SCROLLER_SEL);
        await waitForSettledLayout(page, [CLOSE_SEL, commitSel(ROUTE_FOOTER_SEL), ROUTE_FOOTER_SEL, ROUTE_SCROLLER_SEL]);
        await expectEditBottomScroll(page, height);
      });
    });
  }
}
