import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// R6-WEB-TEST (independent verification of 61b0aa7, ruling 8 and ruling 9). Verification only.
//
// Ruling 8: Escape right after choosing Barcode/Photo in the web Add food mode menu always leaves a consistent state:
// the scanner (or photo estimator) is open, or the method is back to Search and the trigger reads Search.
// Consistency is judged once the state has settled (2.5 s after the Escape).
//
// The scanner's own Close button is NOT Escape. OBSERVATION R6WT-2 records what it does today (trigger stays on
// Barcode with no scanner) and is a plain test on purpose: it is an observation for the orchestrator, not a marker.

const REVIEW_DIR = join(process.cwd(), "test-results/web-m2/review");
mkdirSync(REVIEW_DIR, { recursive: true });

const BARCODE_OPEN = ".barcode-dialog[open]";
const PHOTO_OPEN = "[data-testid=food-photo-estimator][open]";
const SETTLE_MS = 2500;

type Mode = "Barcode" | "Photo";

async function prepareDesktop(page: Page, colorScheme: "light" | "dark" = "light") {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
  await page.addInitScript(() => {
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    if (localStorage.getItem("bloom:v1") != null) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/");
}

async function openAddFood(page: Page): Promise<Locator> {
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function chooseMode(dialog: Locator, mode: string) {
  const trigger = dialog.getByTestId("desktop-add-mode-trigger");
  await trigger.click();
  const chooser = mode === "Photo" ? dialog.page().waitForEvent("filechooser") : undefined;
  await dialog.getByRole("menu", { name: "Add food method" }).getByRole("menuitemradio", { name: mode, exact: true }).click();
  if (chooser) {
    await chooser;
    await expect(dialog.page().locator(PHOTO_OPEN)).toHaveCount(0);
  }
}

async function triggerText(page: Page): Promise<string> {
  return ((await page.getByTestId("desktop-add-mode-trigger").textContent()) ?? "").trim();
}

/** The state after a settle: which nested surface is open, and what the trigger claims. */
async function snapshot(page: Page) {
  const trigger = await triggerText(page);
  const barcodeOpen = (await page.locator(BARCODE_OPEN).count()) === 1;
  const photoOpen = (await page.locator(`${PHOTO_OPEN}, input[data-testid="estimator-photo-input"]`).count()) >= 1;
  const addFoodOpen = (await page.getByRole("dialog", { name: "Add food" }).count()) === 1;
  return { trigger, barcodeOpen, photoOpen, addFoodOpen };
}

/** Consistent = the trigger names the surface that is really open; Search means nothing nested is open. */
function consistent(s: { trigger: string; barcodeOpen: boolean; photoOpen: boolean }): boolean {
  if (s.trigger === "Barcode") return s.barcodeOpen && !s.photoOpen;
  if (s.trigger === "Photo") return s.photoOpen && !s.barcodeOpen;
  return !s.barcodeOpen && !s.photoOpen; // Search
}

function describe(s: { trigger: string; barcodeOpen: boolean; photoOpen: boolean; addFoodOpen?: boolean }) {
  return `trigger=${s.trigger} barcodeOpen=${s.barcodeOpen} photoOpen=${s.photoOpen} addFoodOpen=${s.addFoodOpen ?? "?"}`;
}

// ---------- control: a normal pick (no Escape) opens the surface and the state is consistent ----------

for (const mode of ["Barcode", "Photo"] as const) {
  test(`control: choosing ${mode} with no Escape opens its surface and stays consistent`, async ({ page }) => {
    await prepareDesktop(page);
    const dialog = await openAddFood(page);
    await chooseMode(dialog, mode);
    await page.waitForTimeout(SETTLE_MS);
    const s = await snapshot(page);
    expect(s.addFoodOpen, describe(s)).toBe(true);
    expect(s.trigger, describe(s)).toBe(mode);
    expect(consistent(s), describe(s)).toBe(true);
  });
}

// ---------- ruling 8 probe: Escape at 0..2500 ms after choosing, 5 runs each, Barcode and Photo ----------

const DELAYS = [0, 50, 150, 300, 600, 1000, 2500];

for (const mode of ["Barcode", "Photo"] as const) {
  for (const delay of DELAYS) {
    test(`ruling 8: Escape ${delay} ms after choosing ${mode}, 5 runs, leaves a consistent state`, async ({ page }) => {
      test.setTimeout(240_000);
      const results: string[] = [];
      for (let i = 0; i < 5; i++) {
        await prepareDesktop(page);
        const dialog = await openAddFood(page);
        await chooseMode(dialog, mode);
        if (delay > 0) await page.waitForTimeout(delay);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(SETTLE_MS);
        const s = await snapshot(page);
        results.push(`run ${i + 1}: ${describe(s)} consistent=${consistent(s)}`);
        // Add food itself must not be dismissed by an Escape that belonged to the method choice.
        expect(s.addFoodOpen, `run ${i + 1} ${describe(s)}`).toBe(true);
        expect(consistent(s), `run ${i + 1}: ${describe(s)}`).toBe(true);
      }
      console.log(`[R6WT] ${mode} @${delay}ms\n  ${results.join("\n  ")}`);
    });
  }
}

// ---------- ruling 8, quick switches: choose Barcode, then switch away at once ----------

/** Try a mode pick with a short budget. Once the scanner is open it covers the trigger, so a pointer switch is blocked. */
async function tryChoose(dialog: Locator, mode: string): Promise<boolean> {
  try {
    await dialog.getByTestId("desktop-add-mode-trigger").click({ timeout: 1500 });
    await dialog.getByRole("menu", { name: "Add food method" }).getByRole("menuitemradio", { name: mode, exact: true }).click({ timeout: 1500 });
    return true;
  } catch {
    await escapeMenuIfAny(dialog);
    return false;
  }
}
async function escapeMenuIfAny(dialog: Locator) {
  // A menu left open after a blocked pick must not hide the state we measure.
  const menu = dialog.getByRole("menu", { name: "Add food method" });
  if ((await menu.count()) > 0) await dialog.page().keyboard.press("Escape").catch(() => undefined);
}

test("ruling 8: choose Barcode, then choose Search at once, 5 runs: no scanner opens behind a Search trigger", async ({ page }) => {
  test.setTimeout(180_000);
  const notes: string[] = [];
  for (let i = 0; i < 5; i++) {
    await prepareDesktop(page);
    const dialog = await openAddFood(page);
    await chooseMode(dialog, "Barcode");
    const switched = await tryChoose(dialog, "Search");
    await page.waitForTimeout(SETTLE_MS);
    const s = await snapshot(page);
    notes.push(`run ${i + 1}: switched=${switched} ${describe(s)}`);
    expect(consistent(s), `run ${i + 1} ${describe(s)}`).toBe(true);
    if (switched) expect(s.trigger, `run ${i + 1} ${describe(s)}`).toBe("Search");
  }
  console.log(`[R6WT] switch-to-Search runs:\n  ${notes.join("\n  ")}`);
});

test("ruling 8: choose Barcode, then choose Photo at once, 5 runs: the trigger and the open surface agree", async ({ page }) => {
  test.setTimeout(180_000);
  const notes: string[] = [];
  for (let i = 0; i < 5; i++) {
    await prepareDesktop(page);
    const dialog = await openAddFood(page);
    await chooseMode(dialog, "Barcode");
    const switched = await tryChoose(dialog, "Photo");
    await page.waitForTimeout(SETTLE_MS);
    const s = await snapshot(page);
    notes.push(`run ${i + 1}: switched=${switched} ${describe(s)}`);
    expect(consistent(s), `run ${i + 1} ${describe(s)}`).toBe(true);
  }
  console.log(`[R6WT] switch-to-Photo runs:\n  ${notes.join("\n  ")}`);
});

test("ruling 8: choose Barcode, then click outside Add food at once, 5 runs: never Barcode with no scanner", async ({ page }) => {
  test.setTimeout(180_000);
  for (let i = 0; i < 5; i++) {
    await prepareDesktop(page);
    const dialog = await openAddFood(page);
    await chooseMode(dialog, "Barcode");
    // Click the dialog backdrop (outside the sheet's own box).
    await page.mouse.click(4, 4);
    await page.waitForTimeout(SETTLE_MS);
    const s = await snapshot(page);
    console.log(`[R6WT] outside-click run ${i + 1}: ${describe(s)}`);
    if (s.addFoodOpen) expect(consistent(s), `run ${i + 1} ${describe(s)}`).toBe(true);
  }
});

test("ruling 8: choose Barcode, then Escape at once and choose Barcode again, 5 runs: the second pick opens the scanner", async ({ page }) => {
  test.setTimeout(180_000);
  for (let i = 0; i < 5; i++) {
    await prepareDesktop(page);
    const dialog = await openAddFood(page);
    await chooseMode(dialog, "Barcode");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(SETTLE_MS);
    await chooseMode(dialog, "Barcode");
    await page.waitForTimeout(SETTLE_MS);
    const s = await snapshot(page);
    expect(consistent(s), `run ${i + 1} ${describe(s)}`).toBe(true);
    expect(s.barcodeOpen, `run ${i + 1} ${describe(s)}`).toBe(true);
  }
});

// ---------- OBSERVATION R6WT-2 (not a marker): scanner Close leaves the trigger on Barcode ----------

test("OBSERVATION R6WT-2: the scanner's Close button keeps the trigger on Barcode with no scanner (Escape returns to Search)", async ({ page }) => {
  test.setTimeout(120_000);
  await prepareDesktop(page);
  const dialog = await openAddFood(page);
  await chooseMode(dialog, "Barcode");
  await page.waitForTimeout(SETTLE_MS);
  expect((await snapshot(page)).barcodeOpen).toBe(true);
  await page.locator(BARCODE_OPEN).getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);
  const afterClose = await snapshot(page);
  console.log(`[R6WT] OBSERVATION R6WT-2 after scanner Close: ${describe(afterClose)}`);
  expect(afterClose.addFoodOpen).toBe(true);
  // Observed contract today: Close keeps Barcode selected (pinned by the settleMode spec).
  expect(afterClose.trigger).toBe("Barcode");
  expect(afterClose.barcodeOpen).toBe(false);

  // Escape on an open scanner returns to Search (the R6-WEB change).
  await chooseMode(dialog, "Barcode");
  await page.waitForTimeout(SETTLE_MS);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(SETTLE_MS);
  const afterEscape = await snapshot(page);
  console.log(`[R6WT] OBSERVATION R6WT-2 after scanner Escape: ${describe(afterEscape)}`);
  expect(afterEscape.trigger).toBe("Search");
});

// ---------- ruling 9: gridline contrast, light and dark, 1440 and 402 ----------

type Contrast = { scheme: string; width: number; card: string; canvas: string; grid: string; overCard: number; overCanvas: number; stroke: string; opacity: string; token: string };

function lum(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function parse(c: string): { rgb: [number, number, number]; a: number } | null {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
  return { rgb: [p[0], p[1], p[2]], a: p.length > 3 ? p[3] : 1 };
}

async function measureGrid(page: Page, scheme: "light" | "dark", width: number): Promise<Contrast> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1") != null) return;
    const today = new Date();
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const days = Array.from({ length: 14 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - i));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: days.map((d, i) => ({ id: `seed-${i}`, date: key(d), foodId: "usda-171477", grams: 85 + i * 5, name: "Chicken breast, roasted", meal: "lunch", addedAt: i + 1 })),
      customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  if (width >= 768) {
    await page.goto("/trends");
  } else {
    // Phone keeps its own navigation and never reads the /trends URL (web-routes spec): use the Trends tab.
    await page.goto("/");
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Trends" }).click();
    // The first-visit tutorial sits over the screen; skip it so the Stats page can render.
    const tutorial = page.getByTestId("nutrients-tutorial");
    await tutorial.waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);
    if (await tutorial.isVisible().catch(() => false)) await tutorial.getByRole("button", { name: "Skip", exact: true }).click();
  }
  const grid = page.locator(".mike-trend__grid").first();
  await grid.waitFor({ state: "attached", timeout: 20_000 });
  const data = await grid.evaluate((el) => {
    const cs = getComputedStyle(el);
    const bgOf = (start: Element | null) => {
      for (let n: Element | null = start; n; n = n.parentElement) {
        const b = getComputedStyle(n).backgroundColor;
        if (b && b !== "rgba(0, 0, 0, 0)" && b !== "transparent") {
          const m = b.match(/rgba?\(([^)]+)\)/);
          const parts = m ? m[1].split(/[\s,\/]+/).filter(Boolean).map(Number) : [];
          if (parts.length < 4 || parts[3] >= 1) return b;
        }
      }
      return "";
    };
    const rootStyle = getComputedStyle(document.documentElement);
    const chain: string[] = [];
    for (let n: Element | null = el.parentElement; n; n = n.parentElement) chain.push(`${n.tagName.toLowerCase()}.${(n.getAttribute("class") ?? "").split(" ")[0]}=${getComputedStyle(n).backgroundColor}`);
    return {
      chain: chain.slice(0, 8).join(" > "),
      stroke: cs.stroke,
      opacity: cs.strokeOpacity,
      card: bgOf(el.parentElement),
      canvas: getComputedStyle(document.body).backgroundColor,
      inkVar: rootStyle.getPropertyValue("--mike-ink-3").trim(),
      canvasVar: rootStyle.getPropertyValue("--mike-canvas").trim(),
      cardVar: rootStyle.getPropertyValue("--mike-surface").trim(),
    };
  });
  console.log(`[R6WT] ancestors ${scheme} ${width}: ${data.chain}`);
  const stroke = parse(data.stroke);
  const card = parse(data.card);
  const canvas = parse(data.canvas) ?? parse(data.canvasVar);
  const opacity = Number(data.opacity);
  const alpha = (stroke?.a ?? 1) * opacity;
  const blend = (fg: [number, number, number], bg: [number, number, number]) =>
    fg.map((f, i) => Math.round(f * alpha + bg[i] * (1 - alpha))) as [number, number, number];
  const overCard = stroke && card ? ratio(blend(stroke.rgb, card.rgb), card.rgb) : NaN;
  const overCanvas = stroke && canvas ? ratio(blend(stroke.rgb, canvas.rgb), canvas.rgb) : NaN;
  const row: Contrast = {
    scheme, width,
    card: data.card, canvas: data.canvas, grid: data.stroke, stroke: data.stroke, opacity: data.opacity, token: data.inkVar,
    overCard: Number(overCard.toFixed(2)), overCanvas: Number(overCanvas.toFixed(2)),
  };
  await page.screenshot({ path: join(REVIEW_DIR, `R6WT-grid-${width}-${scheme}.png`), fullPage: false });
  return row;
}

for (const scheme of ["light", "dark"] as const) {
  for (const width of [1440, 402] as const) {
    test(`ruling 9: gridline contrast ${scheme} ${width}px is about 3:1 against card and canvas`, async ({ page }) => {
      const row = await measureGrid(page, scheme, width);
      console.log(`[R6WT] grid ${scheme} ${width}: ${JSON.stringify(row)}`);
      expect(row.opacity).toBe("0.75");
      expect(row.overCard).toBeGreaterThanOrEqual(2.9);
      expect(row.overCanvas).toBeGreaterThanOrEqual(2.9);
    });
  }
}

test("ruling 9: the R5WT-1 Barcode Escape screenshot shows a consistent surface (scanner or Search)", async ({ page }) => {
  await prepareDesktop(page);
  const dialog = await openAddFood(page);
  await chooseMode(dialog, "Barcode");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(SETTLE_MS);
  await dialog.screenshot({ path: join(REVIEW_DIR, "R6WT-escape-barcode-1440-light.png") });
  expect(consistent(await snapshot(page))).toBe(true);
});
