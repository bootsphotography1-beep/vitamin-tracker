import { devices, expect, test, type CDPSession, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* Mike · the pull to refresh (docs/design/mike-daily-flow/mascot-refresh.md
 * "Mobile pull", board EZYeeAQZ3xFsG8owT7WDih 110:2717).
 *
 *  The evidence is the phone's own behaviour: a real touch through the
 *  browser's touch pipeline, the real persisted diary, the real dock. Every
 *  run writes into its OWN directory under
 *  docs/verification/runs/mike-refresh/<run-id>/. */

const VER = runDir("mike-refresh");

/** The words the cue shows while the page waits. */
const REFRESHING = "Refreshing…";
const PULL = "Pull to refresh";
const RELEASE = "Release to refresh";

/* ---------- the persisted diary ---------- */

type Seed = { id: string; date: "today" | "yesterday" };

/** Write a valid persisted payload: one row per seed. */
async function writeDiary(page: Page, seeds: Seed[]) {
  await page.evaluate((rows) => {
    const key = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const diary = rows.map((row, index) => ({
      id: row.id,
      date: row.date === "today" ? key(today) : key(yesterday),
      foodId: index % 2 === 0 ? "usda-171477" : "usda-169704",
      grams: 85,
      name: index % 2 === 0 ? "Chicken breast, roasted" : "Brown rice, cooked",
      meal: "lunch",
      addedAt: index + 1,
    }));
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary,
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      }),
    );
  }, seeds);
}

/** A phone with a real diary and the shell already on screen. */
async function openDiary(page: Page, seeds: Seed[]) {
  await page.goto("/");
  await writeDiary(page, seeds);
  await page.reload();
  await expect(page.getByTestId("diary-count")).toBeVisible();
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

async function touchCancel(cdp: CDPSession) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
}

/** Put a finger on the top of the page and drag it down. */
async function fingerDown(cdp: CDPSession, page: Page, distance = 115, steps = 12) {
  const box = (await page.locator(".scroll-viewport").boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + 15;
  await touchStart(cdp, x, y);
  for (let step = 1; step <= steps; step++) {
    await touchMove(cdp, x, y + (distance * step) / steps);
  }
  return { x, y };
}

/* ---------- what the shell is doing ---------- */

async function geometry(page: Page) {
  return page.evaluate(() => {
    const top = (selector: string) => {
      const el = document.querySelector(selector);
      return el ? el.getBoundingClientRect().top : null;
    };
    const surface = document.querySelector(".mike-refresh-surface") as HTMLElement | null;
    return {
      header: top(".app-header"),
      page: top(".scroll-viewport"),
      dock: top(".bottom-nav"),
      phase: surface?.getAttribute("data-pull-phase") ?? null,
      transform: surface ? getComputedStyle(surface).transform : null,
      offset: surface?.style.getPropertyValue("--mike-pull-offset") ?? null,
    };
  });
}

/** Count every write to storage, and remember which key was written. */
async function countWrites(page: Page) {
  await page.evaluate(() => {
    const store = window as unknown as { __writes: string[] };
    store.__writes = [];
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      store.__writes.push(key);
      return setItem.call(this, key, value);
    };
  });
}

async function writes(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __writes: string[] }).__writes);
}

/** How many rows the persisted diary holds right now. */
async function diskRows(page: Page): Promise<number> {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem("bloom:v1");
    const parsed = raw ? (JSON.parse(raw) as { diary?: unknown[] }) : null;
    return parsed?.diary?.length ?? 0;
  });
}

/** How far the page is scrolled. */
async function scrollTop(page: Page): Promise<number> {
  return page.evaluate(() => (document.querySelector(".scroll-viewport") as HTMLElement).scrollTop);
}

/** The persisted payload, exactly as it is on disk. */
async function diskPayload(page: Page): Promise<string | null> {
  return page.evaluate(() => window.localStorage.getItem("bloom:v1"));
}

test.describe("the pull to refresh", () => {
  test("the header and the page move together, and the dock stays anchored", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
    const page = await context.newPage();
    try {
      await openDiary(page, [{ id: "seed-1", date: "today" }]);
      const cdp = await context.newCDPSession(page);

      // At rest the surface carries no transform at all.
      const rest = await geometry(page);
      expect(rest.phase).toBe("rest");
      expect(rest.transform).toBe("none");

      const before = await geometry(page);
      const { x, y } = await fingerDown(cdp, page, 60);

      // There is room for the words, and they say what the pull will do.
      await expect(page.getByTestId("mike-refresh-cue")).toHaveText(PULL);

      const during = await geometry(page);
      // The header and the page travel together.
      expect(during.header!).toBeGreaterThan(before.header! + 10);
      expect(Math.abs(during.header! - before.header! - (during.page! - before.page!))).toBeLessThan(1);
      // The dock never moves.
      expect(Math.abs(during.dock! - before.dock!)).toBeLessThan(1);
      await page.screenshot({ path: `${VER}/01-pulled.png`, fullPage: true });

      // Past the threshold the words change.
      await touchMove(cdp, x, y + 115);
      await expect(page.getByTestId("mike-refresh-cue")).toHaveText(RELEASE);

      await touchEnd(cdp);
      await expect(page.locator(".mike-refresh-surface")).toHaveAttribute("data-pull-phase", "rest");
      const settled = await geometry(page);
      expect(settled.transform).toBe("none");
    } finally {
      await context.close();
    }
  });

  test("one pull re-reads the diary on disk, keeps the day, and writes nothing", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
    const page = await context.newPage();
    try {
      await openDiary(page, [
        { id: "seed-1", date: "today" },
        { id: "seed-2", date: "yesterday" },
      ]);

      // The person is looking at another day.
      await page.getByRole("button", { name: "Previous day" }).click();
      await expect(page.getByTestId("diary-count")).toHaveText("1 food logged");
      const day = await page.locator(".date-title").textContent();

      // Somebody else writes a second row into the persisted diary.
      await writeDiary(page, [
        { id: "seed-1", date: "today" },
        { id: "seed-2", date: "yesterday" },
        { id: "seed-3", date: "yesterday" },
      ]);
      // The three rows really are on disk.
      expect(await diskRows(page)).toBe(3);
      const beforeDisk = await diskPayload(page);
      await countWrites(page);

      // A pull only counts at the very top of the page.
      await page.evaluate(() => {
        const vp = document.querySelector(".scroll-viewport") as HTMLElement;
        vp.scrollTop = 0;
      });
      expect(await scrollTop(page)).toBe(0);

      const cdp = await context.newCDPSession(page);
      // Watch the phases, and when they happened.
      await page.evaluate(() => {
        const surface = document.querySelector(".mike-refresh-surface")!;
        const store = window as unknown as { __timeline: { phase: string; at: number }[] };
        store.__timeline = [];
        new MutationObserver(() => {
          store.__timeline.push({
            phase: surface.getAttribute("data-pull-phase") ?? "",
            at: performance.now(),
          });
        }).observe(surface, { attributes: true, attributeFilter: ["data-pull-phase"] });
      });
      await fingerDown(cdp, page);
      // The cue proves the pull is live, and armed, before anything else is
      // asserted: the finger is at the top and past the threshold.
      await expect(page.getByTestId("mike-refresh-cue")).toHaveText(RELEASE);
      await touchEnd(cdp);

      // The diary on screen is the diary on disk now.
      await expect(page.getByTestId("diary-count")).toHaveText("2 foods logged");
      // The day is exactly the day the person chose.
      expect(await page.locator(".date-title").textContent()).toBe(day);
      // The completion is announced politely.
      await expect(page.getByTestId("mike-refresh-status")).toHaveText("Your diary is up to date.");
      // A refresh is a read: the persisted diary is never written.
      const keys = await writes(page);
      expect(keys, `writes during the pull: ${keys.join(", ")}`).not.toContain("bloom:v1");
      // And the payload on disk is exactly what it was.
      expect(await diskPayload(page)).toBe(beforeDisk);
      // The header hopped once, after the page came back.
      await expect(page.locator(".mike-refresh-surface")).toHaveAttribute("data-pull-phase", "rest");
      expect(await page.getByTestId("ms-header-mascot").getAttribute("data-ms-hop")).toBe("1");
      // The page came back over 220 ms.
      const timeline = await page.evaluate(
        () => (window as unknown as { __timeline: { phase: string; at: number }[] }).__timeline,
      );
      const settling = timeline.findIndex((row) => row.phase === "settling");
      const back = timeline.findIndex((row) => row.phase === "rest");
      expect(settling).toBeGreaterThanOrEqual(0);
      expect(back).toBeGreaterThan(settling);
      const returned = timeline[back].at - timeline[settling].at;
      expect(returned).toBeGreaterThan(150);
      expect(returned).toBeLessThan(600);
      await page.screenshot({ path: `${VER}/02-refreshed.png`, fullPage: true });
    } finally {
      await context.close();
    }
  });

  test("a pull that comes back up below the threshold disarms the refresh", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
    const page = await context.newPage();
    try {
      await openDiary(page, [{ id: "seed-1", date: "today" }]);
      const cdp = await context.newCDPSession(page);

      // The pull crosses the threshold: the cue arms the refresh.
      const { x, y } = await fingerDown(cdp, page);
      await expect(page.getByTestId("mike-refresh-cue")).toHaveText(RELEASE);

      // The finger comes back up: the cue disarms it again.
      await touchMove(cdp, x, y + 60);
      await expect(page.getByTestId("mike-refresh-cue")).toHaveText(PULL);

      // The release is therefore not a refresh.
      await touchEnd(cdp);
      await expect(page.locator(".mike-refresh-surface")).toHaveAttribute("data-pull-phase", "rest");
      // Nothing was refreshed, and nobody hopped.
      await expect(page.getByTestId("diary-count")).toHaveText("1 food logged");
      expect(await page.getByTestId("mike-refresh-status").textContent()).toBe("");
      expect(await page.getByTestId("ms-header-mascot").getAttribute("data-ms-hop")).toBe("0");
    } finally {
      await context.close();
    }
  });

  test("a stray cancel never takes the completion of a refresh away", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
    const page = await context.newPage();
    try {
      await openDiary(page, [{ id: "seed-1", date: "today" }]);
      const cdp = await context.newCDPSession(page);

      await fingerDown(cdp, page);
      await expect(page.getByTestId("mike-refresh-cue")).toHaveText(RELEASE);
      await touchEnd(cdp);

      // A stray cancel, right in the middle of the refresh: it belongs to no
      // gesture, and it changes nothing that is already on its way.
      await page.evaluate(() => {
        const surface = document.querySelector(".mike-refresh-surface")!;
        surface.dispatchEvent(new Event("touchcancel", { bubbles: true }));
      });

      // The completion still arrives.
      await expect(page.getByTestId("mike-refresh-status")).toHaveText("Your diary is up to date.");
      await expect(page.locator(".mike-refresh-surface")).toHaveAttribute("data-pull-phase", "rest");
      expect(await page.getByTestId("ms-header-mascot").getAttribute("data-ms-hop")).toBe("1");
    } finally {
      await context.close();
    }
  });

  test("a canceled pull settles and refreshes nothing", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
    const page = await context.newPage();
    try {
      await openDiary(page, [{ id: "seed-1", date: "today" }]);
      const cdp = await context.newCDPSession(page);

      await fingerDown(cdp, page);
      await expect(page.getByTestId("mike-refresh-cue")).toHaveText(RELEASE);
      // The browser takes the gesture over: the pull is canceled.
      await touchCancel(cdp);

      await expect(page.locator(".mike-refresh-surface")).toHaveAttribute("data-pull-phase", "rest");
      const after = await geometry(page);
      expect(after.transform).toBe("none");
      // Nothing was refreshed, and nobody hopped.
      await expect(page.getByTestId("diary-count")).toHaveText("1 food logged");
      expect(await page.getByTestId("mike-refresh-status").textContent()).toBe("");
      expect(await page.getByTestId("ms-header-mascot").getAttribute("data-ms-hop")).toBe("0");
    } finally {
      await context.close();
    }
  });

  test("Reduce Motion brings the page back at once, and Mike never hops", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
    const page = await context.newPage();
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openDiary(page, [{ id: "seed-1", date: "today" }]);
      const cdp = await context.newCDPSession(page);

      await fingerDown(cdp, page);
      await touchEnd(cdp);

      await expect(page.getByTestId("mike-refresh-status")).toHaveText("Your diary is up to date.");
      await expect(page.locator(".mike-refresh-surface")).toHaveAttribute("data-pull-phase", "rest");
      const after = await geometry(page);
      // No settle animation: the page is simply back.
      expect(after.transform).toBe("none");
      // And Mike never hops.
      expect(await page.getByTestId("ms-header-mascot").getAttribute("data-ms-hop")).toBe("0");
    } finally {
      await context.close();
    }
  });

  test("a pull in the middle of the page is never a pull", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
    const page = await context.newPage();
    try {
      await openDiary(page, [{ id: "seed-1", date: "today" }]);

      // The page is scrolled down: the ordinary scroll keeps working.
      const box = (await page.locator(".scroll-viewport").boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + 40);
      await page.mouse.wheel(0, 400);
      await expect
        .poll(() => page.evaluate(() => document.querySelector(".scroll-viewport")!.scrollTop))
        .toBeGreaterThan(50);

      const cdp = await context.newCDPSession(page);
      const before = await geometry(page);
      await fingerDown(cdp, page);
      await touchEnd(cdp);

      // The page kept its scroll, and the shell never moved.
      const after = await geometry(page);
      expect(after.phase).toBe("rest");
      expect(after.transform).toBe("none");
      expect(Math.abs(after.header! - before.header!)).toBeLessThan(1);
      await expect(page.getByTestId("diary-count")).toHaveText("1 food logged");
    } finally {
      await context.close();
    }
  });
});
