import { expect, test, type Locator, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* Owner feedback 2026-12-04, visuals (ticket E):
 *   AC1  the sheet ✕ (Log to …, food page) has a clear spot of its own;
 *   AC2  no edge or halo around the glass dock while any tab scrolls;
 *   AC3  the score ring's map opens and closes without leftover tile frames;
 *   AC4  Today reads as separate groups (one card family, one gap).
 *
 * A returning person (walkthrough finished) is seeded; widths are the iPhone range
 * 390 and 430, in both colour schemes. Captures go to their own run directory. */

const VER = runDir("owner-feedback-visuals");
const OATS = "usda-173904";
const WIDTHS = [390, 430] as const;
const SCHEMES = ["light", "dark"] as const;

test.setTimeout(150_000);

async function seed(page: Page, width: number, scheme: "light" | "dark", opts: { reducedMotion?: boolean } = {}) {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: opts.reducedMotion ? "reduce" : "no-preference" });
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date(2026, 10, 24, 12));
  await page.route(/posthog/, (route) => route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [
        { id: "a", date: "2026-11-24", meal: "breakfast", foodId: "usda-173904", name: "Rolled oats, dry", grams: 40, addedAt: 1 },
        { id: "b", date: "2026-11-23", meal: "breakfast", foodId: "usda-173904", name: "Rolled oats, dry", grams: 40, addedAt: 2 },
      ],
      preferences: { diet: "none", exclusions: [] },
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    const claimedAt = new Date().toISOString();
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({
      variant: "claim", firstShownAt: claimedAt, dismissedAt: claimedAt, claimedAt,
    }));
  });
  await page.goto("/");
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible({ timeout: 20_000 });
}

type Box = { x: number; y: number; width: number; height: number };
const box = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const intersects = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The painted 36 pt tile of a close button: its 44 pt box less the 4 pt inset. */
const tileOf = (b: Box): Box => ({ x: b.x + 4, y: b.y + 4, width: b.width - 8, height: b.height - 8 });

// ───────────────────────── AC1 · sheet close ─────────────────────────

for (const width of WIDTHS) {
  test(`AC1 the Log sheet's ✕ has its own spot, on the content edge, clear of the bars (${width})`, async ({ page }) => {
    await seed(page, width, "dark");
    await page.getByTestId("ms-add-button").click();
    const sheet = page.getByTestId("mike-add-sheet");
    await expect(sheet.getByRole("heading", { name: /^Log to / })).toBeVisible();
    await page.waitForTimeout(700);
    const close = sheet.getByRole("button", { name: "Close", exact: true });
    const b = await box(close);
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    const heading = await box(sheet.getByRole("heading", { name: /^Log to / }));
    expect(intersects(b, heading)).toBe(false);
    // The bar right under the head.
    const next = await close.evaluate((el) => {
      // The Search-first Log sheet heads with .qla-top (QuickLogScreen LogHead), not .screen-head.
      const sibling = el.closest(".qla-top")!.nextElementSibling!.getBoundingClientRect();
      return { x: sibling.x, y: sibling.y, width: sibling.width, height: sibling.height };
    });
    const tile = tileOf(b);
    expect(intersects(b, next)).toBe(false);
    expect(next.y - (tile.y + tile.height)).toBeGreaterThanOrEqual(8);
    // Flush with the bars' right edge, not poking past it.
    expect(Math.abs(tile.x + tile.width - (next.x + next.width))).toBeLessThanOrEqual(1);
    await sheet.screenshot({ path: `${VER}/ac1-log-sheet-${width}.png` });
    await close.click();
    await expect(sheet).toBeHidden();
  });

  test(`AC1 the food page's ✕ is one tile in its own row, never clipped (${width})`, async ({ page }) => {
    await seed(page, width, "dark");
    await page.getByTestId("ms-add-button").click();
    await expect(page.getByTestId("mike-add-sheet").getByRole("heading", { name: /^Log to / })).toBeVisible();
    await page.getByText("Search foods, brands, recipes").first().click();
    await page.locator("input[type=search], input[type=text]").first().fill("rolled oats");
    await page.waitForTimeout(800);
    await page.getByTestId("mike-add-sheet").locator(".search-result").first().click();
    const portion = page.getByTestId("portion");
    await expect(portion).toBeVisible();
    await page.waitForTimeout(700);
    const close = page.locator(".food-detail-close");
    const b = await box(close);
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    // Entirely inside its own row (nothing clips it) and above the title.
    const row = await box(page.locator(".food-detail-photo"));
    expect(b.x).toBeGreaterThanOrEqual(row.x - 4.5);
    expect(b.y).toBeGreaterThanOrEqual(row.y - 0.5);
    expect(b.y + b.height).toBeLessThanOrEqual(row.y + row.height + 0.5);
    const title = await box(page.locator(".food-detail-title"));
    expect(intersects(b, title)).toBe(false);
    expect(title.y - (b.y + b.height)).toBeGreaterThanOrEqual(4);
    // One tile only: no second surface behind the ::before tile.
    const styles = await close.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, radius: cs.borderTopLeftRadius, before: getComputedStyle(el, "::before").backgroundColor };
    });
    expect(styles.bg).toBe("rgba(0, 0, 0, 0)");
    expect(styles.before).not.toBe("rgba(0, 0, 0, 0)");
    // The tile's left edge is on the title's left edge.
    expect(Math.abs(tileOf(b).x - title.x)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${VER}/ac1-food-page-${width}.png` });
    // The ✕ works: it leaves at once.
    await close.click();
    const discard = page.getByRole("button", { name: "Keep editing" });
    await expect.poll(async () => (await portion.isHidden()) || (await discard.isVisible()), { timeout: 5000 }).toBe(true);
  });

  // Skipped: Mike no longer asks before discarding; the X closes at once.
  test.skip(`AC1 an edited entry's ✕ keeps its spot and still asks before discarding (${width})`, async ({ page }) => {
    await seed(page, width, "light");
    await page.getByRole("button", { name: /Rolled oats, dry/ }).first().click();
    await expect(page.getByTestId("portion")).toBeVisible();
    await page.waitForTimeout(600);
    const close = page.locator(".food-detail-close");
    const b = await box(close);
    const title = await box(page.locator(".food-detail-title"));
    expect(intersects(b, title)).toBe(false);
    expect(b.height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: `${VER}/ac1-edit-page-${width}.png` });
    // Untouched: closing leaves at once.
    await close.click();
    await expect(page.getByTestId("portion")).toBeHidden();
  });
}

// ───────────────────────── AC2 · dock edge ─────────────────────────

/** The largest per-channel gap between one screenshot row and the canvas colour. */
async function rowGapFromCanvas(page: Page, png: Buffer, y: number): Promise<number> {
  return page.evaluate(async ({ b64, row }) => {
    const probe = document.createElement("i");
    probe.style.background = "var(--mike-canvas)";
    document.body.append(probe);
    const [r, g, b] = getComputedStyle(probe).backgroundColor.match(/\d+/g)!.map(Number);
    probe.remove();
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, row, bitmap.width, 1);
    let worst = 0;
    for (let i = 0; i < data.length; i += 4) worst = Math.max(worst, Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b));
    return worst;
  }, { b64: png.toString("base64"), row: y });
}

for (const scheme of SCHEMES) for (const width of WIDTHS) {
  test(`AC2 no edge or halo around the dock on any scrolling tab (${scheme} ${width})`, async ({ page }) => {
    await seed(page, width, scheme);
    await page.waitForTimeout(1500);
    const footer = page.locator(".phone-bottom");
    const dock = page.locator(".phone-bottom .ms-dock");
    const fab = page.getByTestId("ms-add-button");

    // The Log shadow is black and the footer leaves it unclipped.
    const paint = await page.evaluate(() => {
      const dockShadow = getComputedStyle(document.querySelector(".phone-bottom .ms-dock")!).boxShadow;
      const fabShadow = getComputedStyle(document.querySelector('[data-testid="ms-add-button"]')!).boxShadow;
      return { dockShadow, fabShadow, overflow: getComputedStyle(document.querySelector(".phone-bottom")!).overflow };
    });
    const black = /^(rgba\(0, 0, 0,|color\(srgb 0 0 0 \/)/;
    expect(paint.dockShadow).toBe("none");
    expect(paint.fabShadow).toMatch(black);
    expect(paint.overflow).toBe("visible");
    // Glass and the + stay.
    expect(await dock.evaluate((el) => getComputedStyle(el).backdropFilter)).toContain("blur");
    await expect(fab).toBeVisible();

    const tabs: { name: string; testId?: string }[] = [{ name: "Today" }, { name: "Trends" }, { name: "Mike" }];
    for (const tab of tabs) {
      await dock.getByRole("button", { name: tab.name, exact: true }).click();
      await page.waitForTimeout(700);
      for (const top of tab.name === "Today" ? [0, 380, 100000] : [0, 100000]) {
        await page.evaluate((y) => { document.querySelector(".scroll-viewport")!.scrollTop = y; }, top);
        await page.waitForTimeout(300);
        const footerBox = await box(footer);
        const png = await page.screenshot({ path: `${VER}/ac2-${tab.name.toLowerCase()}-${top === 0 ? "top" : top === 380 ? "mid" : "end"}-${scheme}-${width}.png` });
        // The scroll area fades into the canvas, so the last row above the footer is the
        // canvas itself: content is never cut off on a straight line.
        const gap = await rowGapFromCanvas(page, png, Math.round(footerBox.y) - 1);
        expect(gap, `${tab.name} @${top}: content ends on a straight cut above the dock`).toBeLessThanOrEqual(3);
      }
    }
  });
}

// ───────────────────────── AC3 · ring → map ─────────────────────────

type Sample = { t: number; rootOpacity: number | null; backdropOpacity: number; holeR: number; tiles: { visible: boolean; opacity: number; a3: number }[] };

async function startSampling(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __samples: unknown[]; __stop: boolean };
    w.__samples = [];
    w.__stop = false;
    const tick = () => {
      const root = document.querySelector(".nm-root");
      const tiles = [...document.querySelectorAll<HTMLElement>(".nm-tile-inner")].map((el) => {
        const cs = getComputedStyle(el);
        const t = cs.transform;
        const m = t.startsWith("matrix3d(") ? t.slice(9, -1).split(",").map(Number) : null;
        return { visible: cs.visibility !== "hidden", opacity: Number(cs.opacity), a3: m ? m[8] : 0 };
      });
      const backdrop = document.querySelector(".nm-backdrop");
      const holeR = root ? parseFloat((root as HTMLElement).style.getPropertyValue("--nm-hole-r")) || 0 : 0;
      w.__samples.push({ t: performance.now(), rootOpacity: root ? Number(getComputedStyle(root).opacity) : null, backdropOpacity: backdrop ? Number(getComputedStyle(backdrop).opacity) : 1, holeR, tiles });
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
async function stopSampling(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __samples: unknown[]; __stop: boolean };
    w.__stop = true;
    return w.__samples as never;
  });
}

for (const scheme of SCHEMES) {
  test(`AC3 tiles fly out of the ring and back with no leftover frame (${scheme} 390)`, async ({ page }) => {
    await seed(page, 390, scheme);
    await page.waitForTimeout(2000);
    const stage = page.getByTestId("score-stage");
    const threeD = (await stage.getAttribute("data-ring")) === "3d";
    const shadow = () => stage.evaluate((el) => Number(getComputedStyle(el, "::after").opacity));

    await startSampling(page);
    await stage.click();
    await expect(page.getByTestId("nutrient-map")).toBeVisible();
    await expect(page.locator(".nm-root[data-open-settled='true']")).toBeAttached({ timeout: 3000 });
    await page.waitForTimeout(250);
    const opening = (await stopSampling(page)).filter((s) => s.rootOpacity != null);

    // Nothing of the map shows before its launch: at the first frame at most the first
    // tile or two are up, and the count never goes back down (no blink, no stray frame).
    expect(opening.length).toBeGreaterThan(10);
    expect(opening[0].tiles.filter((t) => t.visible).length).toBeLessThanOrEqual(2);
    let last = 0;
    for (const s of opening) {
      const up = s.tiles.filter((t) => t.visible).length;
      expect(up).toBeGreaterThanOrEqual(last);
      last = up;
    }
    expect(last).toBe(28);
    const settled = opening[opening.length - 1];
    expect(settled.tiles.every((t) => t.opacity === 1 && Math.abs(t.a3) < 0.001)).toBe(true);
    await page.screenshot({ path: `${VER}/ac3-map-open-${scheme}.png` });

    // The floor shadow is not left under the flying tiles.
    if (threeD) await expect.poll(shadow, { timeout: 1500 }).toBe(0);

    // Round 6 (owner 2026-12-05): closing is one cross-fade, never a per-tile flight back. The tap is
    // dispatched in-page so the animations it creates can be read in the same task.
    const close = await page.evaluate(() => {
      const w = window as unknown as { __tileAnimsBefore: Set<Animation> };
      const tiles = [...document.querySelectorAll<HTMLElement>(".nm-tile, .nm-tile-inner, .nm-cover")];
      w.__tileAnimsBefore = new Set(tiles.flatMap((el) => el.getAnimations()));
      const tilesBefore = [...document.querySelectorAll<HTMLElement>(".nm-tile-inner")].map((el) => ({ opacity: getComputedStyle(el).opacity, transform: getComputedStyle(el).transform }));
      (document.querySelector('[data-testid="nutrient-map-close"]') as HTMLElement).click();
      const describe = (el: Element | null) => (el?.getAnimations() ?? []).map((a) => {
        const t = a.effect!.getTiming();
        const kf = a.effect!.getKeyframes();
        return { duration: Number(t.duration), easing: t.easing, delay: Number(t.delay), opacity: kf.map((k) => k.opacity), transform: kf.map((k) => k.transform) };
      });
      const stageEl = document.querySelector('[data-testid="score-stage"]');
      const fresh = tiles.flatMap((el) => el.getAnimations()).filter((a) => !w.__tileAnimsBefore.has(a)).length;
      return { grid: describe(document.querySelector(".nm-content")), ring: describe(stageEl), freshTileAnimations: fresh, tilesBefore };
    });
    const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
    // Grid: fades 1 -> 0 and eases to 0.98 in 220 ms; the ring fades/scales back in 0.96 -> 1 in 220 ms.
    const gridFade = close.grid.find((a) => a.opacity.join() === "1,0");
    expect(gridFade, "the grid fades out (opacity 1 -> 0)").toBeTruthy();
    expect(gridFade!.duration).toBe(220);
    expect(gridFade!.easing).toBe(EASE);
    expect(gridFade!.transform).toEqual(["scale(1)", "scale(0.98)"]);
    const ringFade = close.ring.find((a) => a.opacity.join() === "0,1");
    expect(ringFade, "the ring fades back in (opacity 0 -> 1)").toBeTruthy();
    expect(ringFade!.duration).toBe(220);
    expect(ringFade!.easing).toBe(EASE);
    expect(ringFade!.transform).toEqual(["scale(0.96)", "scale(1)"]);
    // No tile flies back: the close starts no animation on any tile, its inner or its colour chip.
    expect(close.freshTileAnimations).toBe(0);

    // Sampled over the whole close: the tiles are never moved, scaled or faded one by one; they only
    // leave with the grid, which fades monotonically.
    const closingSamples = await page.evaluate(async () => {
      const out: { gridOpacity: number; tileOpacities: string[]; tileTransforms: string[] }[] = [];
      const until = performance.now() + 330;
      while (performance.now() < until) {
        const grid = document.querySelector(".nm-content");
        if (!grid) break;
        const inners = [...document.querySelectorAll<HTMLElement>(".nm-tile-inner")];
        out.push({
          gridOpacity: Number(getComputedStyle(grid).opacity),
          tileOpacities: inners.map((el) => getComputedStyle(el).opacity),
          tileTransforms: inners.map((el) => getComputedStyle(el).transform),
        });
        await new Promise((r) => requestAnimationFrame(r));
      }
      return out;
    });
    expect(closingSamples.length).toBeGreaterThan(3);
    for (let i = 1; i < closingSamples.length; i++) {
      expect(closingSamples[i].gridOpacity).toBeLessThanOrEqual(closingSamples[i - 1].gridOpacity + 0.001);
      expect(closingSamples[i].tileOpacities, "no tile fades on its own").toEqual(closingSamples[0].tileOpacities);
      expect(closingSamples[i].tileTransforms, "no tile moves on its own").toEqual(closingSamples[0].tileTransforms);
    }
    expect(closingSamples[0].tileTransforms).toEqual(close.tilesBefore.map((t) => t.transform));
    await expect(page.getByTestId("nutrient-map")).toBeHidden();
    // The ring is whole again and its shadow is back.
    await expect(stage).not.toHaveClass(/is-map-open/);
    if (threeD) await expect.poll(shadow, { timeout: 1500 }).toBeGreaterThan(0.9);
    await page.screenshot({ path: `${VER}/ac3-map-closed-${scheme}.png` });
  });
}

/* 30 fps close strips (CAPTURE_STRIPS=1): the compositor frames are screencast from Chromium,
 * resampled onto a 30 fps clock (the newest frame at or before each tick), from two frames
 * before the tap through the map's end, and laid out as one labelled strip per scheme. */
for (const scheme of SCHEMES) {
  test(`AC3 close frame strip at 30 fps (${scheme} 390)`, async ({ page, context }) => {
    test.skip(!process.env.CAPTURE_STRIPS, "set CAPTURE_STRIPS=1 to capture strips");
    await seed(page, 390, scheme);
    await page.waitForTimeout(2000);
    await page.getByTestId("score-stage").click();
    await expect(page.locator(".nm-root[data-open-settled='true']")).toBeAttached({ timeout: 3000 });
    await page.waitForTimeout(400);

    const cdp = await context.newCDPSession(page);
    const frames: { ts: number; data: string }[] = [];
    cdp.on("Page.screencastFrame", (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
      frames.push({ ts: (f.metadata.timestamp ?? Date.now() / 1000) * 1000, data: f.data });
      void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId });
    });
    await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
    await page.waitForTimeout(200);
    // The tap is the page's own click event (Playwright's click() spends tens of ms on
    // actionability checks first).
    await page.evaluate(() => {
      document.addEventListener("click", () => { (window as unknown as { __tap: number }).__tap = performance.now(); }, { capture: true, once: true });
    });
    await page.getByTestId("nutrient-map-close").click();
    // Page time -> screencast (real wall) time: the fixed Date clock is not usable here, so the
    // offset is measured once with a performance.now() read bracketed by Node's wall clock.
    const n0 = Date.now();
    const probe = await page.evaluate(() => ({ now: performance.now(), tap: (window as unknown as { __tap: number }).__tap }));
    const n1 = Date.now();
    const tap = (n0 + n1) / 2 - (probe.now - probe.tap);
    await expect(page.getByTestId("nutrient-map")).toBeHidden();
    await page.waitForTimeout(250);
    await cdp.send("Page.stopScreencast");

    const first = tap - 2 * (1000 / 30);
    const end = frames[frames.length - 1].ts - 100;
    const picked: { t: number; data: string }[] = [];
    for (let t = first; t <= end && picked.length < 60; t += 1000 / 30) {
      const before = frames.filter((f) => f.ts <= t);
      const frame = before.length ? before[before.length - 1] : frames[0];
      picked.push({ t: t - tap, data: frame.data });
    }
    expect(picked.length).toBeGreaterThanOrEqual(8);
    const sheet = await context.newPage();
    await sheet.setContent("<body style='margin:0;background:#888'></body>");
    const png = await sheet.evaluate(async (items) => {
      const imgs = await Promise.all(items.map((it) => new Promise<HTMLImageElement>((res) => { const i = new Image(); i.onload = () => res(i); i.src = `data:image/png;base64,${it.data}`; })));
      const W = 195, H = Math.round(W * imgs[0].height / imgs[0].width), cols = 8, rows = Math.ceil(imgs.length / cols);
      const c = document.createElement("canvas");
      c.width = cols * W; c.height = rows * (H + 16);
      const g = c.getContext("2d")!;
      g.fillStyle = "#888"; g.fillRect(0, 0, c.width, c.height);
      imgs.forEach((img, i) => {
        const x = (i % cols) * W, y = Math.floor(i / cols) * (H + 16);
        g.drawImage(img, x, y + 16, W - 2, H);
        g.fillStyle = "#000"; g.font = "12px monospace";
        g.fillText(`${items[i].t >= 0 ? "+" : ""}${items[i].t.toFixed(0)} ms  #${i}`, x + 4, y + 12);
      });
      return c.toDataURL("image/png").split(",")[1];
    }, picked);
    await sheet.close();
    const { writeFileSync } = await import("node:fs");
    writeFileSync(`${VER}/ac3-close-strip-30fps-${scheme}.png`, Buffer.from(png, "base64"));
    console.log(`strip ${scheme}: ${picked.length} frames, ${frames.length} raw compositor frames`);
  });
}

test("AC3 reduced motion: the map is instant, nothing flies", async ({ page }) => {
  await seed(page, 390, "dark", { reducedMotion: true });
  await page.getByTestId("score-stage").click();
  await expect(page.getByTestId("nutrient-map")).toBeVisible();
  expect(await page.locator('.nm-tile[data-waiting="true"]').count()).toBe(0);
  expect(await page.getByTestId("nutrient-map").evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.getByTestId("nutrient-map-close").click();
  await expect(page.getByTestId("nutrient-map")).toBeHidden();
});

// ───────────────────────── AC4 · Today groups ─────────────────────────

for (const scheme of SCHEMES) for (const width of WIDTHS) {
  test(`AC4 Today's score, calories and meals are distinct cards of one family (${scheme} ${width})`, async ({ page }) => {
    await seed(page, width, scheme);
    await page.waitForTimeout(1200);
    const cards = await page.evaluate(() => {
      const token = (name: string) => {
        const probe = document.createElement("i");
        probe.style.background = `var(${name})`;
        document.body.append(probe);
        const c = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return c;
      };
      const read = (el: Element) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, left: r.left, right: r.right, bg: cs.backgroundColor, radius: cs.borderTopLeftRadius, border: cs.borderTopWidth, borderColor: cs.borderTopColor };
      };
      const hero = read(document.querySelector(".mike-today-hero")!);
      const calories = read(document.querySelector(".mike-today-calories")!);
      const kcalHero = read(document.querySelector(".mike-today-calories .mike-kcal-hero")!);
      const score = read(document.querySelector(".mike-bento-score")!);
      const meals = [...document.querySelectorAll(".mike-today .mike-meal")].map(read);
      const rows = [...document.querySelectorAll(".mike-today .mike-food-swipe-fg")].map(read);
      return { surface: token("--mike-surface"), heroFill: token("--mike-hero"), rule: token("--mike-rule"), hero, calories, kcalHero, score, meals, rows };
    });
    // Bone Mono (owner 2026-12-09, Figma A2): one family of flat cards. Surfaces carry a 1px rule;
    // the calorie card is the one inverted "hero" card. Replaces the Stone & Tide divider-free family.
    expect(cards.meals.length).toBeGreaterThanOrEqual(4);
    expect(cards.kcalHero.bg).toBe(cards.heroFill);
    expect(cards.kcalHero.radius).toBe("26px");
    expect(cards.rows.length).toBeGreaterThanOrEqual(1);
    for (const card of [cards.score, ...cards.rows]) {
      expect(card.bg).toBe(cards.surface);
      expect(card.radius).toBe("20px");
      expect(card.border).toBe("1px");
      expect(card.borderColor).toBe(cards.rule);
    }
    // One column: the bento row, the calories block, the meal groups and their rows share the same edges.
    for (const card of [cards.calories, cards.kcalHero, ...cards.meals, ...cards.rows]) {
      expect(card.left).toBeCloseTo(cards.hero.left, 0);
      expect(card.right).toBeCloseTo(cards.hero.right, 0);
    }
    // The same 12 pt between the score card row and the calories card; meal groups never touch.
    expect(cards.calories.top - cards.hero.bottom).toBeCloseTo(12, 0);
    cards.meals.slice(1).forEach((card, i) => expect(card.top - cards.meals[i].bottom).toBeGreaterThanOrEqual(8));
    // The bento: the score card (20 px flat surface) fills the left 58 %, Sleep and Weight sit right, 12 px apart.
    const bento = await page.evaluate(() => {
      const score = document.querySelector(".mike-bento-score")!.getBoundingClientRect();
      const side = [...document.querySelectorAll(".mike-bento-tiles > .mike-bento-card")].map((el) => el.getBoundingClientRect());
      const hero = document.querySelector(".mike-today-hero")!.getBoundingClientRect();
      return {
        radius: getComputedStyle(document.querySelector(".mike-bento-score")!).borderTopLeftRadius,
        score: { left: score.left, right: score.right, width: score.width, height: score.height, bottom: score.bottom },
        side: side.map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height })),
        hero: { left: hero.left, right: hero.right, width: hero.width },
        carousel: document.querySelector(".mike-hero-carousel, .mike-hero-dots") !== null,
      };
    });
    expect(bento.carousel).toBe(false);
    expect(bento.radius).toBe("20px");
    expect(bento.score.left).toBeCloseTo(bento.hero.left, 0);
    expect(bento.side).toHaveLength(2);
    expect(bento.side[0].right).toBeCloseTo(bento.hero.right, 0);
    expect(bento.side[0].left - bento.score.right).toBeCloseTo(12, 0);
    expect(bento.score.width / (bento.hero.width - 12)).toBeCloseTo(0.58, 1);
    expect(bento.side[1].top - bento.side[0].bottom).toBeCloseTo(12, 0);
    expect(Math.abs(bento.side[0].height - bento.side[1].height)).toBeLessThanOrEqual(1);
    expect(bento.side[1].bottom).toBeCloseTo(bento.score.bottom, 0);
    await page.screenshot({ path: `${VER}/ac4-today-${scheme}-${width}.png` });
    await page.evaluate(() => { document.querySelector(".scroll-viewport")!.scrollTop = 520; });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${VER}/ac4-today-scrolled-${scheme}-${width}.png` });
  });
}
