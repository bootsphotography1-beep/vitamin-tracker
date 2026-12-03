import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/* Repeatable browser timing evidence for delete/restore. All values are
 * browser-observed event/DOM/rAF timestamps: rAF is a paint opportunity proxy,
 * not proof that a physical display presented the pixels. */
const OUT = process.env.DELETE_RESTORE_EVIDENCE ?? "test-results/delete-restore-motion";
const IDS = Array.from({ length: 12 }, (_, i) => `motion-seed-${i + 1}`);
const foods = [
  ["usda-171477", "Chicken breast, roasted", 128],
  ["usda-169704", "Rice, brown, cooked", 186],
  ["usda-173904", "Oats, regular, cooked", 234],
  ["usda-168917", "Egg, whole, cooked", 98],
];

async function seed(page: Page) {
  await page.goto("/");
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await page.evaluate(({ date, ids, foods }) => {
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: ids.map((id, i) => {
        const [foodId, name, grams] = foods[i % foods.length];
        return { id, date, foodId, name, grams, meal: "lunch", addedAt: 1_000 + i };
      }),
      customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, { date, ids: IDS, foods });
  await page.reload();
  await expect(page.getByTestId(`diary-swipe-row-${IDS[0]}`)).toBeVisible();
}

async function arm(page: Page, deleteId: string, nextId: string) {
  await page.evaluate(({ deleteId, nextId }) => {
    const w = window as typeof window & { __dr?: any };
    const rowSelector = `[data-testid="diary-swipe-row-${deleteId}"]`;
    const nextSelector = `[data-testid="diary-swipe-row-${nextId}"]`;
    const marks: Record<string, number | null> = {
      clickCapture: null, removingClass: null, removingRaf: null,
      rowGone: null, rowGoneRaf: null, nextMoved: null,
      restoreClickCapture: null, restoreMutation: null, restoredRafVisible: null,
      restoreError: null,
    };
    let beforeNextY = document.querySelector(nextSelector)?.getBoundingClientRect().top ?? null;
    const click = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(`[data-testid="diary-delete-${deleteId}"]`)) marks.clickCapture ??= performance.now();
      if (target?.closest('[data-testid="toast-restore"]')) marks.restoreClickCapture ??= performance.now();
    };
    document.addEventListener("click", click, true);
    const observer = new MutationObserver((records) => {
      const row = document.querySelector(rowSelector) as HTMLElement | null;
      if (row?.classList.contains("is-removing") && marks.removingClass === null) {
        marks.removingClass = performance.now();
        requestAnimationFrame(() => {
          if (row.isConnected) marks.removingRaf = performance.now();
        });
      }
      if (!row && marks.clickCapture !== null && marks.rowGone === null) {
        marks.rowGone = performance.now();
        requestAnimationFrame(() => {
          marks.rowGoneRaf = performance.now();
          const next = document.querySelector(nextSelector) as HTMLElement | null;
          const y = next?.getBoundingClientRect().top ?? null;
          if (beforeNextY !== null && y !== null && y !== beforeNextY) marks.nextMoved = performance.now();
        });
      }
      if (marks.restoreClickCapture !== null && marks.restoreMutation === null) {
        const rowNow = document.querySelector(rowSelector) as HTMLElement | null;
        if (rowNow) {
          marks.restoreMutation = performance.now();
          requestAnimationFrame(() => {
            const rect = rowNow.getBoundingClientRect();
            if (rowNow.isConnected && rect.width > 0 && rect.height > 0 && getComputedStyle(rowNow).visibility !== "hidden") {
              marks.restoredRafVisible = performance.now();
            }
          });
        }
      }
      if (document.querySelector('[role="alert"]')) marks.restoreError = performance.now();
      void records;
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"] });
    w.__dr = { marks, stop: () => { observer.disconnect(); document.removeEventListener("click", click, true); },
      setNextY: () => { beforeNextY = document.querySelector(nextSelector)?.getBoundingClientRect().top ?? null; } };
  }, { deleteId, nextId });
}

async function swipeOpenTray(page: Page, id: string) {
  const row = page.getByTestId(`diary-swipe-row-${id}`);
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

function summary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, medianMs: Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)), rangeMs: [Number(sorted[0].toFixed(2)), Number(sorted.at(-1)!.toFixed(2))] };
}

test("measure diary removal and restore browser timing proxies", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  const samples: Record<string, number[]> = {
    clickToRemovingRaf: [], clickToRowGone: [], clickToRowGoneRaf: [],
    clickToFollowingRowMove: [], restoreClickToMutation: [], restoreClickToVisibleRaf: [],
  };
  for (let i = 0; i < IDS.length; i++) {
    const id = IDS[i];
    const next = IDS[i + 1] ?? IDS[0];
    await page.evaluate(() => { const w = window as typeof window & { __dr?: any }; w.__dr?.stop(); });
    await arm(page, id, next);
    const row = page.getByTestId(`diary-swipe-row-${id}`);
    await swipeOpenTray(page, id);
    await page.evaluate(() => (window as typeof window & { __dr?: any }).__dr?.setNextY());
    await page.getByTestId(`diary-delete-${id}`).click();
    await expect(row).toHaveCount(0);
    await expect(page.getByTestId("toast-restore")).toBeVisible();
    await page.getByTestId("toast-restore").click();
    await expect(row).toBeVisible();
    expect(await row.evaluate((el) => el.closest('[data-just-logged="true"]') !== null)).toBe(false);
    await expect(page.locator(".phone-shell")).not.toHaveAttribute("data-log-motion", "true");
    await page.waitForFunction(() => {
      const m = (window as typeof window & { __dr?: any }).__dr?.marks;
      return m?.removingRaf !== null && m?.rowGoneRaf !== null && m?.restoredRafVisible !== null;
    });
    const marks = await page.evaluate(() => (window as typeof window & { __dr?: any }).__dr.marks as Record<string, number | null>);
    const add = (key: keyof typeof samples, start: number | null, end: number | null) => {
      if (start !== null && end !== null) samples[key].push(end - start);
    };
    add("clickToRemovingRaf", marks.clickCapture, marks.removingRaf);
    add("clickToRowGone", marks.clickCapture, marks.rowGone);
    add("clickToRowGoneRaf", marks.clickCapture, marks.rowGoneRaf);
    add("clickToFollowingRowMove", marks.clickCapture, marks.nextMoved);
    add("restoreClickToMutation", marks.restoreClickCapture, marks.restoreMutation);
    add("restoreClickToVisibleRaf", marks.restoreClickCapture, marks.restoredRafVisible);
  }
  const report = {
    baseline: "ed1cd67f3b933a64135e636ed5cbfbbc34f88a16",
    route: new URL(page.url()).pathname,
    environment: { browserName, userAgent: await page.evaluate(() => navigator.userAgent), viewport: page.viewportSize(), reducedMotion: await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches) },
    note: "times use performance.now(); rAF values mark a callback after DOM/style observation and are paint-opportunity proxies, not physical presentation times",
    metrics: Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, summary(values)])),
    rawMs: samples,
  };
  mkdirSync(resolve(OUT), { recursive: true });
  writeFileSync(resolve(OUT, "baseline.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`DELETE_RESTORE_EVIDENCE ${JSON.stringify(report)}`);
  expect(samples.clickToRowGone).toHaveLength(IDS.length);
});
