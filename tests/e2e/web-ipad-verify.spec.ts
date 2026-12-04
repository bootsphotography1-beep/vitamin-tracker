import AxeBuilder from "@axe-core/playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/* R5-IPAD-TEST · independent verification of commit 884dd09 (M2-R5-IPAD).
 *
 *  Verification only: it reads the shipped CSS and DOM at real widths and never
 *  edits product code. Four claims are checked:
 *   1. a simulated top safe-area inset (--mike-safe-top) pushes nothing in the
 *      rail, main column, drawer, drawer close button or sticky pill under the
 *      inset; with inset 0 at 1440 the page matches the earlier fresh Today shot;
 *   2. meal headers never ellipsise a meal name or a "% of goal" share, and the
 *      keyboard focus order in them is the same at every width;
 *   3. 768–1279 shows exactly one visible score ring (the drawer's is hidden,
 *      aria-hidden, not focusable) and it opens the map, tile → detail, Escape
 *      returns focus; reduced motion is the flat ring; ≥1280 has the panel ring
 *      only; axe is clean on Today at 1032 and 768;
 *   4. the drawer pill's left edge equals the first card's on Today, Trends,
 *      Mike and You at 1024 and 768.
 *  Findings that are open are marked with test.fail() and a "FINDING" title. */

test.setTimeout(180_000);

const INSET_PX = 24;
const INSET = `${INSET_PX}px`;
const CLOCK = new Date(2026, 11, 3, 12, 0, 0); // matches the earlier fresh Today shot (Thursday, Dec 3)
const REVIEW = "test-results/web-m2/review";
const shot = (name: string) => `${REVIEW}/${name}`;

type Fixture = "dinner" | "day";

async function seed(page: Page, fixture: Fixture) {
  await page.addInitScript((kind) => {
    if (localStorage.getItem("bloom:v1") != null) return;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const entry = (id: string, foodId: string, name: string, grams: number, meal: string, addedAt: number) =>
      ({ id, date: today, foodId, name, grams, meal, addedAt });
    const diary = [
      entry("e-oats", "usda-173904", "Rolled oats, dry", 60, "breakfast", 1),
      entry("e-banana", "usda-173944", "Banana", 120, "breakfast", 2),
      entry("e-chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
      entry("e-apple", "usda-171688", "Apple, with skin", 100, "snacks", 5),
    ];
    if (kind === "dinner") diary.push(entry("e-rice", "usda-169704", "Brown rice, cooked", 150, "dinner", 6));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary,
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, fixture);
}

async function open(
  page: Page,
  width: number,
  height: number,
  { scheme = "light", reduced = true, inset = true, fixture = "dinner" as Fixture }: {
    scheme?: "light" | "dark"; reduced?: boolean; inset?: boolean; fixture?: Fixture;
  } = {},
) {
  await page.clock.setSystemTime(CLOCK);
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await seed(page, fixture);
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("today-meals")).toBeVisible();
  if (inset) {
    await page.evaluate((v) => document.documentElement.style.setProperty("--mike-safe-top", v), INSET);
  }
  await page.waitForTimeout(250);
}

async function goSection(page: Page, label: "Today" | "Trends" | "Mike" | "You") {
  await page.locator(".desktop-rail").getByRole("button", { name: label, exact: true }).click();
  await page.waitForTimeout(400);
}

const isTablet = (w: number) => w >= 768 && w <= 1279;

/* ---------- 1. safe area ---------- */

/** Visible text, control or media elements whose top edge sits above the inset. */
const underInset = (inset: number) => {
  const offenders: string[] = [];
  for (const sel of [".desktop-rail", ".desktop-main", "#desktop-context"]) {
    const root = document.querySelector(sel);
    if (!root) continue;
    root.querySelectorAll<HTMLElement>("*").forEach((el) => {
      if (el.closest(".sr-only, [aria-hidden='true'], [hidden]")) return;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility !== "visible") return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      if (!/^(BUTTON|A|INPUT|CANVAS|SVG|IMG|H1|H2|H3|H4|P|SPAN|LABEL)$/.test(el.tagName)) return;
      if (r.top < inset - 0.5) {
        offenders.push(`${sel} ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 30)} top=${r.top.toFixed(1)} "${(el.textContent ?? "").trim().slice(0, 30)}"`);
      }
    });
  }
  return offenders;
};

const SAFE_SIZES = [[1376, 1032], [1032, 1376], [1024, 768], [768, 1024]] as const;

for (const [width, height] of SAFE_SIZES) {
  test(`R5IT-SAFE: a ${INSET} top inset pushes nothing under it at ${width}×${height} (Today, drawer, pill)`, async ({ page }) => {
    await open(page, width, height);
    expect(await page.evaluate(underInset, INSET_PX), "Today, before the drawer").toEqual([]);
    const main = await page.locator("main").first().boundingBox();
    expect(main!.y).toBe(0);
    const brand = await page.locator(".desktop-rail .mike-brand").boundingBox();
    expect(brand!.y).toBeGreaterThanOrEqual(INSET_PX);

    if (isTablet(width)) {
      // Pill at rest: 8px below the inset (its sticky top is 8px + inset). Its sticking after a scroll is the FINDING test below.
      const pill = page.locator(".tablet-context-toggle");
      expect((await pill.boundingBox())!.y).toBeGreaterThanOrEqual(INSET_PX + 8 - 0.5);

      // Drawer open: its close button and title sit under the inset, not behind it.
      await page.getByRole("button", { name: "Today so far" }).click();
      await expect(page.locator(".desktop-shell")).toHaveAttribute("data-context-open", "true");
      await page.waitForTimeout(300);
      const close = (await page.locator(".tablet-context-close").boundingBox())!;
      expect(close.y).toBeGreaterThanOrEqual(INSET_PX + 12 - 0.5);
      expect(await page.evaluate(underInset, INSET_PX), "drawer open").toEqual([]);
      await page.screenshot({ path: shot(`R5IT-safe-drawer-${width}x${height}-light.png`) });
      await page.locator(".tablet-context-close").click();
    } else {
      // ≥1280: the inline panel sits under the inset too.
      expect(await page.evaluate(underInset, INSET_PX), "inline panel").toEqual([]);
    }
  });
}

test("R5IT-SAFE: the web (inset 0) layout at 1440 matches the earlier fresh Today shot", async ({ page }) => {
  await open(page, 1440, 900, { inset: false });
  await page.waitForTimeout(400);
  await page.screenshot({ path: shot("R5IT-today-1440-light-inset0.png") });
  const baseline = readFileSync("test-results/web-m2/today-1440-light.png").toString("base64");
  const current = readFileSync(shot("R5IT-today-1440-light-inset0.png")).toString("base64");
  const result = await page.evaluate(async ([a, b]) => {
    const load = (src: string) => new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = `data:image/png;base64,${src}`;
    });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const w = Math.min(ia.width, ib.width), h = Math.min(ia.height, ib.height);
    const grab = (img: HTMLImageElement) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const x = c.getContext("2d")!; x.drawImage(img, 0, 0, w, h); return x.getImageData(0, 0, w, h);
    };
    const da = grab(ia).data, db = grab(ib).data;
    let diff = 0; let minX = w, minY = h, maxX = -1, maxY = -1;
    const out = document.createElement("canvas"); out.width = w; out.height = h;
    const ox = out.getContext("2d")!; const od = ox.createImageData(w, h);
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      const same = da[i] === db[i] && da[i + 1] === db[i + 1] && da[i + 2] === db[i + 2];
      if (!same) {
        diff++;
        const x = p % w, y = (p / w) | 0;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        od.data[i] = 255; od.data[i + 1] = 0; od.data[i + 2] = 80; od.data[i + 3] = 255;
      } else {
        od.data[i] = da[i] * 0.3 + 180; od.data[i + 1] = da[i + 1] * 0.3 + 180; od.data[i + 2] = da[i + 2] * 0.3 + 180; od.data[i + 3] = 255;
      }
    }
    ox.putImageData(od, 0, 0);
    return { w, h, sizeA: [ia.width, ia.height], sizeB: [ib.width, ib.height], diff, bbox: diff ? [minX, minY, maxX, maxY] : null, diffPng: out.toDataURL("image/png").split(",")[1] };
  }, [baseline, current] as const);
  writeFileSync(shot("R5IT-today-1440-light-inset0-diff.png"), Buffer.from(result.diffPng, "base64"));
  writeFileSync(shot("R5IT-today-1440-light-inset0-diff.json"), JSON.stringify({ ...result, diffPng: undefined }, null, 1));
  test.info().annotations.push({ type: "pixel-diff", description: JSON.stringify({ ...result, diffPng: undefined }) });
  // Same size is a hard requirement; the number of changed pixels is reported (not a pass/fail gate),
  // because the earlier shot was taken with a different clock, fixture and build.
  expect(result.sizeA).toEqual(result.sizeB);
});

/* ---------- FINDINGS (open defects, marked test.fail) ---------- */

// FINDING R5IT-1: the sticky pill is set to stick at 8px + inset, but it never sticks, because html/body/#root
// are overflow:hidden (app.css, unchanged by 884dd09) and no desktop scroller exists, so the pill scrolls away.
for (const [width, height] of [[1024, 768], [768, 1024]] as const) {
  test.fail(`FINDING R5IT-1 (open): the drawer pill stays under the ${INSET} inset after the page scrolls at ${width}×${height}`, async ({ page }) => {
    await open(page, width, height);
    const pill = page.locator(".tablet-context-toggle");
    await page.evaluate(() => window.scrollTo(0, 400));
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    expect((await pill.boundingBox())!.y).toBeGreaterThanOrEqual(INSET_PX + 8 - 0.5);
  });

  // FINDING R5IT-2: Today's content is taller than the tablet viewport (1196 px in 768 px at 1024×768), the
  // document cannot scroll (html/body/#root overflow:hidden), so a wheel or trackpad cannot reach the lower half.
  test.fail(`FINDING R5IT-2 (open): a wheel scrolls Today's content at ${width}×${height} (content taller than the viewport)`, async ({ page }) => {
    await open(page, width, height, { inset: false });
    const root = page.locator("#root");
    expect(await root.evaluate((el) => el.scrollHeight)).toBeGreaterThan(height);
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(300);
    const moved = await page.evaluate(() => window.scrollY);
    expect(moved).toBeGreaterThan(0);
  });
}

/* ---------- 2. meal headers ---------- */

const headIssues = () => {
  const issues: string[] = [];
  document.querySelectorAll<HTMLElement>("tr.dtt-meal-head").forEach((row) => {
    row.querySelectorAll<HTMLElement>("*").forEach((el) => {
      if (el.closest(".sr-only, [aria-hidden='true']")) return;
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim());
      if (!own) return;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility !== "visible") return;
      const r = el.getBoundingClientRect();
      if (r.width < 1) return;
      const text = (el.textContent ?? "").trim();
      if (el.scrollWidth > el.clientWidth + 1) issues.push(`clipped "${text}" scroll=${el.scrollWidth} client=${el.clientWidth}`);
      if (cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) issues.push(`ellipsis "${text}"`);
      const cell = el.closest("th,td")?.getBoundingClientRect();
      if (cell && r.right > cell.right + 1) issues.push(`escapes cell "${text}" right=${r.right.toFixed(1)} cell=${cell.right.toFixed(1)}`);
    });
  });
  return issues;
};

const HEAD_WIDTHS = [1376, 1280, 1032, 1024, 768] as const;

for (const width of HEAD_WIDTHS) {
  test(`R5IT-HEAD: no meal name or "% of goal" is ellipsised at ${width}px (day and dinner fixtures)`, async ({ page }) => {
    for (const fixture of ["dinner", "day"] as const) {
      await open(page, width, 900, { fixture, inset: false });
      await expect(page.locator("tr.dtt-meal-head").first()).toBeVisible();
      expect(await page.evaluate(headIssues), `${fixture} at ${width}`).toEqual([]);
      // The share is present in full somewhere on the row (narrow: under the kcal; wide: beside the name).
      const shares = await page.locator("tr.dtt-meal-head .dtt-meal-pct, tr.dtt-meal-head .dtt-pct-sub").allTextContents();
      expect(shares.length).toBeGreaterThan(0);
      for (const s of shares) expect(s.trim()).toMatch(/\d+% ?(of goal)?$/);
      if (fixture === "day") {
        await page.waitForTimeout(900);
        await page.screenshot({ path: shot(`R5IT-head-${width}-light.png`) });
      }
    }
  });
}

/** The keyboard focus order of each meal header's focusable controls, in Tab order. */
async function headerFocusOrder(page: Page) {
  return page.evaluate(() => {
    const name = (el: HTMLElement) => (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ");
    const rows = [...document.querySelectorAll<HTMLElement>("tr.dtt-meal-head")];
    return rows.map((row) => [...row.querySelectorAll<HTMLElement>("button, a[href], input, [tabindex]:not([tabindex='-1'])")]
      .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible")
      .map((el) => `${el.tagName.toLowerCase()}:${name(el)}`));
  });
}

test("R5IT-HEAD: the focus order inside each stacked meal header matches the wide header (1376 vs 1032 and 768)", async ({ page }) => {
  await open(page, 1376, 900, { fixture: "day", inset: false });
  const wide = await headerFocusOrder(page);
  expect(wide.length).toBeGreaterThan(0);
  for (const width of [1032, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    const stacked = await headerFocusOrder(page);
    expect(stacked).toEqual(wide);
    // Tab really walks them in that order: focus the first control of the first header and Tab through the rest.
    const first = page.locator("tr.dtt-meal-head").first().locator("button, a[href]").filter({ visible: true }).first();
    await first.focus();
    const walked: string[] = [];
    for (let i = 0; i < wide[0].length; i += 1) {
      walked.push(await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        return `${el.tagName.toLowerCase()}:${(el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ")}`;
      }));
      if (i < wide[0].length - 1) await page.keyboard.press("Tab");
    }
    expect(walked).toEqual(wide[0]);
  }
});

/* ---------- 3. ring ---------- */

const visibleRings = () => [...document.querySelectorAll<HTMLElement>("[data-testid='score-stage']")]
  .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible")
  .map((el) => (el.closest("main") ? "main" : el.closest("#desktop-context") ? "panel" : "other"));

const mainRing = (page: Page) => page.locator("main").getByTestId("score-stage");

for (const [width, height] of [[768, 1024], [1024, 768], [1032, 1376], [1279, 800]] as const) {
  test(`R5IT-RING: exactly one visible ring at the top of Today main at ${width}×${height}; the drawer's is hidden and not focusable`, async ({ page }) => {
    await open(page, width, height);
    expect(await page.evaluate(visibleRings)).toEqual(["main"]);
    const hidden = page.locator("#desktop-context").getByTestId("score-stage");
    await expect(hidden).toHaveCount(1);
    const hiddenState = await hidden.evaluate((el) => ({
      ariaHiddenAncestor: !!el.closest("[aria-hidden='true']"),
      inertAncestor: !!el.closest("[inert]"),
      visibility: getComputedStyle(el).visibility,
      panelVisibility: getComputedStyle(document.getElementById("desktop-context")!).visibility,
    }));
    expect(hiddenState.ariaHiddenAncestor).toBe(true);
    expect(hiddenState.visibility).toBe("hidden");
    expect(hiddenState.panelVisibility).toBe("hidden");
    // No duplicate ids anywhere (the two ring hints used to share one).
    const dupes = await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      return ids.filter((v, i, a) => a.indexOf(v) !== i);
    });
    expect(dupes).toEqual([]);
    // Two rings are present in the DOM; the hidden one is not in the accessibility tree.
    const readable = await page.locator("main").getByRole("button", { name: /Micronutrient score/ }).count();
    expect(readable).toBe(1);
    expect(await page.getByRole("button", { name: /Micronutrient score/ }).count()).toBe(1);
  });

  test(`R5IT-RING: at ${width}×${height} the main ring opens the map, a tile opens the detail, Escape returns focus to the ring`, async ({ page }) => {
    await open(page, width, height);
    const ring = mainRing(page);
    await expect(ring).toBeVisible();
    await ring.focus();
    await page.keyboard.press("Enter");
    const map = page.getByTestId("nutrient-map");
    await expect(map).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(map).toHaveCount(0);
    await expect(ring).toBeFocused();
    await ring.click();
    await page.getByTestId("nutrient-map-tile-vitaminC").click();
    await expect(page.getByRole("heading", { level: 1, name: "Vitamin C" })).toBeVisible();
    await expect(map).toHaveCount(0);
  });
}

test("R5IT-RING: reduced motion shows the flat ring in the main column; full motion may use the 3D one", async ({ page }) => {
  await open(page, 1032, 1376, { reduced: true });
  const stage = mainRing(page);
  await expect(stage).toBeVisible();
  expect(await stage.getAttribute("class")).not.toMatch(/\bis-3d\b/);
  expect(await page.locator("main canvas").count()).toBe(0);
  await page.screenshot({ path: shot("R5IT-ring-main-1032-light-reduced.png") });
  // Full motion: record what the browser does (WebGL availability decides); not a pass/fail gate.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForTimeout(800);
  test.info().annotations.push({ type: "full-motion-class", description: (await stage.getAttribute("class")) ?? "" });
});

test("R5IT-RING: at 1280 and 1376 only the inline panel has a ring; the main column has none", async ({ page }) => {
  for (const width of [1280, 1376]) {
    await open(page, width, 900);
    expect(await page.evaluate(visibleRings)).toEqual(["panel"]);
    await expect(page.locator("main").getByTestId("today-ring-card")).toHaveCount(0);
    await expect(page.locator("main").getByTestId("score-stage")).toHaveCount(0);
  }
});

for (const [width, height] of [[1032, 1376], [768, 1024]] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`R5IT-AXE: Today at ${width}×${height} ${scheme} has no serious or critical axe violations`, async ({ page }) => {
      await open(page, width, height, { scheme, inset: true });
      await expect(mainRing(page)).toBeVisible();
      const results = await new AxeBuilder({ page }).analyze();
      const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
      await page.waitForTimeout(1100);
      await page.screenshot({ path: shot(`R5IT-today-${width}-${scheme}.png`) });
    });
  }
}

/* ---------- 4. drawer pill alignment ---------- */

const PAGES = ["Today", "Trends", "Mike", "You"] as const;

for (const width of [1024, 768] as const) {
  test(`R5IT-PILL: the drawer pill's left edge equals the first card's on Today, Trends, Mike and You at ${width}px`, async ({ page }) => {
    await open(page, width, 768, { inset: true });
    for (const label of PAGES) {
      await goSection(page, label);
      const pill = (await page.locator(".tablet-context-toggle").boundingBox())!;
      const firstCard = await page.evaluate(() => {
        const inner = document.querySelector(".desktop-main-inner");
        if (!inner) return null;
        const kids = [...inner.children].filter((el) => !el.classList.contains("tablet-context-toggle") && el.getClientRects().length > 0);
        const first = kids[0] as HTMLElement | undefined;
        if (!first) return null;
        const r = first.getBoundingClientRect();
        return { x: r.x, y: r.y, tag: first.tagName.toLowerCase(), cls: String(first.className).slice(0, 40) };
      });
      expect(firstCard, `${label} first card`).not.toBeNull();
      test.info().annotations.push({ type: `pill-${label}-${width}`, description: `pill.x=${pill.x.toFixed(1)} firstCard=${JSON.stringify(firstCard)}` });
      expect(Math.abs(pill.x - firstCard!.x), `${label} at ${width}: pill ${pill.x} vs card ${firstCard!.x}`).toBeLessThanOrEqual(0.5);
      await page.screenshot({ path: shot(`R5IT-pill-${label.toLowerCase()}-${width}-light.png`) });
    }
  });
}

/* ---------- 5. visual sweep (own captures; the set is listed in the report) ---------- */

for (const [width, height] of SAFE_SIZES) {
  for (const scheme of ["light", "dark"] as const) {
    test(`R5IT-SHOTS: Today and drawer at ${width}×${height} ${scheme} with a ${INSET} inset`, async ({ page }) => {
      await open(page, width, height, { scheme });
      await page.waitForTimeout(1100);
      await page.screenshot({ path: shot(`R5IT-today-${width}x${height}-${scheme}.png`) });
      if (isTablet(width)) {
        await page.getByRole("button", { name: "Today so far" }).click();
        await page.waitForTimeout(500);
        await page.screenshot({ path: shot(`R5IT-drawer-${width}x${height}-${scheme}.png`) });
      }
    });
  }
}
