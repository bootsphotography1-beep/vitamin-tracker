import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/* Browser-observed timing evidence. rAF timestamps are paint-opportunity
 * proxies, never proof that a physical display presented the pixels. */
const OUT = process.env.DELETE_RESTORE_EVIDENCE ?? "test-results/delete-restore-motion";
const IDS = Array.from({ length: 12 }, (_, i) => `motion-seed-${i + 1}`);
const FOODS = [
  ["usda-171477", "Chicken breast, roasted", 128],
  ["usda-169704", "Rice, brown, cooked", 186],
  ["usda-173904", "Oats, regular, cooked", 234],
  ["usda-168917", "Egg, whole, cooked", 98],
];

async function seed(page: Page, ids = IDS, meals: string[] = ids.map(() => "lunch")) {
  await page.goto("/");
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await page.evaluate(({ date, ids, meals, foods }) => {
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: ids.map((id, i) => {
        const [foodId, name, grams] = foods[i % foods.length];
        return { id, date, foodId, name, grams, meal: meals[i], addedAt: 1_000 + i };
      }),
      customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, { date, ids, meals, foods: FOODS });
  await page.reload();
  await expect(page.getByTestId(`diary-swipe-row-${ids[0]}`)).toBeVisible();
}

async function arm(page: Page, deleteId: string, nextId: string | null) {
  await page.evaluate(({ deleteId, nextId }) => {
    const w = window as typeof window & { __dr?: any };
    const rowSelector = `[data-testid="diary-swipe-row-${deleteId}"]`;
    const nextSelector = nextId ? `[data-testid="diary-swipe-row-${nextId}"]` : null;
    const scroll = document.querySelector(".scroll-viewport") as HTMLElement | null;
    const marks: Record<string, number | null> = {
      clickCapture: null, removingClass: null, rowGone: null,
      firstFollowingMove1px: null, restoreClickCapture: null,
      restoreMutation: null, restoreFirstUnclippedRaf: null,
      restoreExpansionEnd: null, restoreExpansionStable: null, restoreError: null,
    };
    const frames: Array<{ t: number; nextY: number | null; nextDelta: number | null; rowHeight: number | null; clippedHeight: number | null }> = [];
    let initialNextY: number | null = null;
    let priorNextY: number | null = null;
    let maxFrameMove = 0;
    let firstRestoreSample: number | null = null;
    let lastRestoreHeight: number | null = null;
    let lastRestoreHeightChange: number | null = null;
    let stableFrames = 0;
    let scrollClientHeight: number | null = scroll?.clientHeight ?? null;
    const click = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(`[data-testid="diary-delete-${deleteId}"]`)) {
        marks.clickCapture ??= performance.now();
        initialNextY = nextSelector ? document.querySelector(nextSelector)?.getBoundingClientRect().top ?? null : null;
        priorNextY = initialNextY;
        scrollClientHeight = scroll?.clientHeight ?? null;
      }
      if (target?.closest('[data-testid="toast-restore"]')) marks.restoreClickCapture ??= performance.now();
    };
    document.addEventListener("click", click, true);
    const observer = new MutationObserver(() => {
      const row = document.querySelector(rowSelector) as HTMLElement | null;
      if (row?.classList.contains("is-removing") && marks.removingClass === null) marks.removingClass = performance.now();
      if (!row && marks.clickCapture !== null && marks.rowGone === null) marks.rowGone = performance.now();
      if (marks.restoreClickCapture !== null && marks.restoreMutation === null && row) marks.restoreMutation = performance.now();
      if (document.querySelector('[role="alert"]')) marks.restoreError = performance.now();
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"] });
    const sample = () => {
      const t = performance.now();
      const nextY = marks.clickCapture !== null && nextSelector ? document.querySelector(nextSelector)?.getBoundingClientRect().top ?? null : null;
      const nextDelta = nextY !== null && priorNextY !== null ? nextY - priorNextY : null;
      if (nextDelta !== null && marks.restoreClickCapture === null && marks.clickCapture !== null) maxFrameMove = Math.max(maxFrameMove, Math.abs(nextDelta));
      if (marks.firstFollowingMove1px === null && initialNextY !== null && nextY !== null && Math.abs(nextY - initialNextY) >= 1) marks.firstFollowingMove1px = t;
      if (nextY !== null) priorNextY = nextY;
      const row = document.querySelector(rowSelector) as HTMLElement | null;
      let rowHeight: number | null = null;
      let clippedHeight: number | null = null;
      if (row && marks.restoreMutation !== null) {
        firstRestoreSample ??= t;
        const rect = row.getBoundingClientRect();
        const inner = row.closest(".mike-food-swipe-motion")?.querySelector(".mike-food-swipe-motion-inner") as HTMLElement | null;
        rowHeight = rect.height;
        /* Earlier versions have no clipping wrapper; there the row itself is
         * the visible box and has no extra height to uncover. */
        clippedHeight = inner?.getBoundingClientRect().height ?? rect.height;
        const viewport = scroll?.getBoundingClientRect();
        const insideViewport = !viewport || (rect.top >= viewport.top && rect.bottom <= viewport.bottom);
        const unclipped = row.isConnected && rect.width > 0 && rect.height > 0 && insideViewport && clippedHeight !== null && clippedHeight + 1 >= rect.height;
        if (unclipped && marks.restoreFirstUnclippedRaf === null) marks.restoreFirstUnclippedRaf = t;
        const visibleHeight = Math.min(rowHeight, clippedHeight);
        if (lastRestoreHeight !== null && Math.abs(lastRestoreHeight - visibleHeight) > 0.5) {
          lastRestoreHeightChange = t;
          stableFrames = 0;
        } else if (marks.restoreFirstUnclippedRaf !== null) stableFrames++;
        lastRestoreHeight = visibleHeight;
        if (marks.restoreFirstUnclippedRaf !== null && stableFrames >= 3) {
          marks.restoreExpansionEnd ??= lastRestoreHeightChange ?? firstRestoreSample;
          marks.restoreExpansionStable ??= t;
        }
      }
      if (marks.clickCapture !== null) frames.push({ t, nextY, nextDelta, rowHeight, clippedHeight });
      if (marks.restoreExpansionStable === null || marks.restoreExpansionStable === undefined) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    w.__dr = {
      marks, frames,
      getMetrics: () => ({ maxFrameMove, scrollClientHeight, frames }),
      stop: () => { observer.disconnect(); document.removeEventListener("click", click, true); },
    };
  }, { deleteId, nextId });
}

async function swipeOpenTray(page: Page, id: string) {
  const row = page.getByTestId(`diary-swipe-row-${id}`);
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  if (!box) throw new Error(`missing row ${id}`);
  const x0 = box.x + box.width * 0.75;
  const x1 = box.x + box.width * 0.35;
  const y = box.y + box.height / 2;
  await row.evaluate((element, points) => {
    const el = element as HTMLElement;
    const touch = (clientX: number) => new Touch({ identifier: 1, target: el, clientX, clientY: points.y, radiusX: 4, radiusY: 4, force: 1 });
    const start = touch(points.x0);
    el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [start], targetTouches: [start], changedTouches: [start] }));
    const moved = touch(points.x1);
    el.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: [moved], targetTouches: [moved], changedTouches: [moved] }));
    el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [moved] }));
  }, { x0, x1, y });
  await expect(row).toHaveAttribute("data-swipe-open", "true");
}

function summary(values: number[], unit = "Ms") {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? {
    n: sorted.length,
    [`median${unit}`]: Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)),
    [`range${unit}`]: [Number(sorted[0].toFixed(2)), Number(sorted.at(-1)!.toFixed(2))],
  } : { n: 0, [`median${unit}`]: null, [`range${unit}`]: null };
}

function saveReport(name: string, report: unknown) {
  mkdirSync(resolve(OUT), { recursive: true });
  writeFileSync(resolve(OUT, `${name}.json`), `${JSON.stringify(report, null, 2)}\n`);
  const compact = { ...(report as object) } as Record<string, unknown>;
  delete compact.raw;
  console.log(`DELETE_RESTORE_EVIDENCE ${JSON.stringify({ name, ...compact })}`);
}

async function removeAndRestore(page: Page, id: string, nextId: string | null) {
  await arm(page, id, nextId);
  const row = page.getByTestId(`diary-swipe-row-${id}`);
  await swipeOpenTray(page, id);
  await page.getByTestId(`diary-delete-${id}`).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId("toast-restore")).toBeVisible();
  await page.getByTestId("toast-restore").click();
  await expect(row).toBeVisible();
  await page.waitForFunction(() => {
    const m = (window as typeof window & { __dr?: any }).__dr?.marks;
    return m?.rowGone !== null && m?.restoreFirstUnclippedRaf !== null && m?.restoreExpansionStable !== null;
  });
  const result = await page.evaluate(() => {
    const d = (window as typeof window & { __dr?: any }).__dr;
    return { marks: d.marks as Record<string, number | null>, ...d.getMetrics() };
  });
  return result;
}

test("measure continuous Diary delete and restore timing proxies", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  const timing: Record<string, number[]> = {
    clickToRowGone: [], clickToFirstFollowingMove1px: [], maxFrameToFrameMovementPx: [],
    restoreClickToMutation: [], mutationToFirstUnclippedRaf: [], restoreExpansionMs: [],
  };
  const frameRows: unknown[] = [];
  const clientHeights: number[] = [];
  for (let i = 0; i < IDS.length; i++) {
    const result = await removeAndRestore(page, IDS[i], IDS[i + 1] ?? null);
    const { marks } = result;
    const add = (key: string, start: number | null, end: number | null) => { if (start !== null && end !== null) timing[key].push(end - start); };
    add("clickToRowGone", marks.clickCapture, marks.rowGone);
    add("clickToFirstFollowingMove1px", marks.clickCapture, marks.firstFollowingMove1px);
    add("restoreClickToMutation", marks.restoreClickCapture, marks.restoreMutation);
    add("mutationToFirstUnclippedRaf", marks.restoreMutation, marks.restoreFirstUnclippedRaf);
    add("restoreExpansionMs", marks.restoreMutation, marks.restoreExpansionEnd);
    if (result.maxFrameMove > 0) timing.maxFrameToFrameMovementPx.push(result.maxFrameMove);
    if (result.scrollClientHeight != null) clientHeights.push(result.scrollClientHeight);
    frameRows.push({ id: IDS[i], metrics: result, marks });
    await page.evaluate(() => (window as typeof window & { __dr?: any }).__dr?.stop());
  }
  const report = {
    testedHead: process.env.DELETE_RESTORE_TESTED_HEAD ?? "set DELETE_RESTORE_TESTED_HEAD to the checkout SHA",
    route: new URL(page.url()).pathname,
    environment: { browserName, userAgent: await page.evaluate(() => navigator.userAgent), viewport: page.viewportSize(), reducedMotion: await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches) },
    scrollViewportClientHeightPx: summary(clientHeights, "Px"),
    metrics: Object.fromEntries(Object.entries(timing).map(([key, values]) => [key, summary(values, key.endsWith("Px") ? "Px" : "Ms")])),
    raw: frameRows,
    note: "Continuous rAF starts before the captured delete event and continues through restore expansion. rAF/DOM geometry is a headless Chromium paint-opportunity proxy; it cannot prove physical presentation.",
  };
  saveReport("diary-multi-row", report);
  expect(timing.clickToRowGone).toHaveLength(IDS.length);
  expect(timing.clickToFirstFollowingMove1px.length).toBeGreaterThan(0);
  expect(timing.mutationToFirstUnclippedRaf).toHaveLength(IDS.length);
});

test("single row in a meal restores and reduced motion suppresses row transitions", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seed(page, ["only-lunch", "other-breakfast"], ["lunch", "breakfast"]);
  const result = await removeAndRestore(page, "only-lunch", null);
  const row = page.getByTestId("diary-swipe-row-only-lunch");
  const classState = await row.evaluate((el) => ({
    row: el.className,
    motion: el.closest(".mike-food-swipe-motion")?.className,
    transition: getComputedStyle(el.closest(".mike-food-swipe-motion") ?? el).transitionDuration,
    animation: getComputedStyle(el.closest(".mike-food-swipe-motion-inner") ?? el).animationDuration,
  }));
  const reducedMotionHonored = !String(classState.motion).includes("is-entering")
    && !String(classState.motion).includes("is-collapsing")
    && classState.transition.split(",").every((value) => value.trim() === "0s")
    && classState.animation.split(",").every((value) => value.trim() === "0s");
  const report = {
    testedHead: process.env.DELETE_RESTORE_TESTED_HEAD ?? "set DELETE_RESTORE_TESTED_HEAD to the checkout SHA",
    scenario: "only diary row in Lunch; Breakfast contains a separate row",
    environment: { browserName, reducedMotion: await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), scrollViewportClientHeight: await page.locator(".scroll-viewport").evaluate((el) => (el as HTMLElement).clientHeight) },
    marks: result.marks, restoreExpansionMs: result.marks.restoreExpansionEnd! - result.marks.restoreMutation!, classState, reducedMotionHonored,
    note: "first unclipped and expansion values are rAF/DOM paint-opportunity proxies, not physical presentation times",
  };
  saveReport("only-row-reduced-motion", report);
  expect(result.marks.rowGone).not.toBeNull();
  expect(result.marks.restoreFirstUnclippedRaf).not.toBeNull();
  expect(reducedMotionHonored).toBe(true);
});

test("Notes Undo uses its own leaving animation and removes the linked diary row", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const diaryId = "notes-undo-row";
  const lineId = "notes-undo-line";
  const logId = "notes-undo-log";
  await page.evaluate(({ date, diaryId, lineId, logId }) => {
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [{ id: diaryId, date, foodId: "usda-171477", name: "Chicken breast, roasted", grams: 128, meal: "lunch", addedAt: 1 }],
      customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:notes:v1", JSON.stringify({
      version: 1, migratedChatHistory: true, days: { [date]: { date, updatedAt: 1, entries: [
        { id: lineId, kind: "user", text: "chicken breast", createdAt: 1 },
        { id: logId, kind: "log", createdAt: 2, sourceLineId: lineId, log: {
          meal: "lunch", totalKcal: 211, entryIds: [diaryId],
          items: [{ entryId: diaryId, foodId: "usda-171477", name: "Chicken breast, roasted", portion: "1 serving", kcal: 211 }],
        } },
      ] } },
    }));
  }, { date, diaryId, lineId, logId });
  await page.reload();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Mike", exact: true }).click();
  await expect(page.getByTestId("mike-notes-page")).toBeVisible();
  const noteBlock = page.getByTestId("note-logged");
  await noteBlock.getByTestId("note-logged-toggle").click();
  await expect(noteBlock.getByTestId("note-logged-undo")).toBeVisible();
  await page.evaluate(() => {
    const w = window as typeof window & { __noteMotion?: any };
    const marks: Record<string, number | null> = { click: null, leaving: null, gone: null };
    const handler = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-testid="note-logged-undo"]')) marks.click ??= performance.now();
    };
    document.addEventListener("click", handler, true);
    const observer = new MutationObserver(() => {
      const block = document.querySelector('[data-testid="note-logged"]');
      if (block?.classList.contains("is-leaving")) marks.leaving ??= performance.now();
      if (!block && marks.click !== null) marks.gone ??= performance.now();
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    w.__noteMotion = { marks, stop: () => { observer.disconnect(); document.removeEventListener("click", handler, true); } };
  });
  await noteBlock.getByTestId("note-logged-undo").click();
  await expect(noteBlock).toHaveCount(0, { timeout: 2_000 });
  const diaryAfterUndo = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary);
  expect(diaryAfterUndo).toEqual([]);
  const marks = await page.evaluate(() => (window as typeof window & { __noteMotion?: any }).__noteMotion.marks as Record<string, number | null>);
  const report = {
    testedHead: process.env.DELETE_RESTORE_TESTED_HEAD ?? "set DELETE_RESTORE_TESTED_HEAD to the checkout SHA",
    environment: { browserName, reducedMotion: await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches) },
    marks, clickToLeavingMs: marks.click !== null && marks.leaving !== null ? marks.leaving - marks.click : null,
    leavingToGoneMs: marks.leaving !== null && marks.gone !== null ? marks.gone - marks.leaving : null,
    note: "Notes Undo is an independent animation path. Observer timestamps are browser DOM timing proxies.",
  };
  saveReport("notes-undo", report);
  await page.evaluate(() => (window as typeof window & { __noteMotion?: any }).__noteMotion?.stop());
  expect(marks.gone).not.toBeNull();
});

test("a failed swipe-row restore stays retryable and restores the exact row", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    const flags = window as typeof window & { __failFoodLogWrite?: boolean };
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "bloom:v1" && flags.__failFoodLogWrite) {
        flags.__failFoodLogWrite = false;
        throw new Error("Injected storage failure");
      }
      return original.call(this, key, value);
    };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, ["retry-lunch"], ["lunch"]);
  const row = page.getByTestId("diary-swipe-row-retry-lunch");
  await swipeOpenTray(page, "retry-lunch");
  await page.getByTestId("diary-delete-retry-lunch").click();
  await expect(row).toHaveCount(0);
  const toast = page.getByTestId("toast-entry-removal");
  await expect(toast).toBeVisible();
  await page.evaluate(() => { (window as typeof window & { __failFoodLogWrite?: boolean }).__failFoodLogWrite = true; });
  await toast.getByTestId("toast-restore").click();
  await expect(toast).toContainText("couldn't be saved");
  await expect(toast).toBeVisible();
  await expect(row).toHaveCount(0);
  const afterFailure = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary);
  expect(afterFailure).toEqual([]);
  await toast.getByTestId("toast-restore").click();
  await expect(row).toBeVisible();
  const afterRetry = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary);
  expect(afterRetry).toHaveLength(1);
  expect(afterRetry[0].id).toBe("retry-lunch");
});
