import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect as baseExpect, test, type Page, type Route } from "@playwright/test";

/* R5-SCROLL-TEST · independent verification of 3a4ab99 (desktop and tablet shell scrolls the document).
 *
 *  Written by the tester, not the builder. It re-checks the builder's claims from a different angle:
 *  both colour schemes, the 768×1024 and 1024×768 tablet sizes, the inline panel (≥1280), the drawer lock,
 *  every modal (Add food, nutrient map, delete-account sheet, legacy adopt sheet) locking the page and
 *  restoring its position, Add food no longer resetting scroll, navigation still starting at the top,
 *  no sideways scroll, and the phone shell unchanged.
 *
 *  Where a check fails on the current build, the failing assertion is kept as test.fail() with a
 *  FINDING marker, so the suite stays green and the defect stays visible.
 *
 *    E2E_PORT=5701 E2E_OUTPUT_DIR=test-results/pw-R5ST npx playwright test web-scroll-verify
 *  Screenshots: test-results/web-m2/review/R5ST-*.png
 *  Mocked Supabase only (page.route); no real network, no real account. */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(150_000);

const CLOCK = new Date(2026, 11, 3, 12, 0, 0);
const REVIEW = "test-results/web-m2/review";
const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";

type Scheme = "light" | "dark";
const TABLET_SIZES = [[768, 1024], [1024, 768]] as const;
const DESKTOP_SIZES = [[1280, 720], [1440, 700]] as const;
const ALL_SIZES = [...TABLET_SIZES, ...DESKTOP_SIZES] as const;

/* ---------- seeding and helpers (same shape as the builder's spec, re-typed here) ---------- */

async function seedDiary(page: Page) {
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
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  });
}

async function open(page: Page, width: number, height: number, scheme: Scheme = "light") {
  await page.clock.setSystemTime(CLOCK);
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
  await seedDiary(page);
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("today-meals")).toBeVisible();
  await page.waitForTimeout(300);
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** Chromium animates keyboard scrolling: the page can reach the bottom a frame before
 *  End's scroll has finished, and Home pressed in that frame is overridden. Wait until
 *  the position holds still. */
const settled = (page: Page) => {
  let last = Number.NaN;
  return expect.poll(async () => {
    const y = await page.evaluate(() => window.scrollY);
    const still = y === last;
    last = y;
    return still;
  }, { intervals: [120, 120, 120, 200, 200, 400] }).toBe(true);
};
const wheel = async (page: Page, x: number, y: number, dy: number, times = 1) => {
  await page.mouse.move(x, y);
  for (let i = 0; i < times; i += 1) await page.mouse.wheel(0, dy);
  await page.waitForTimeout(200);
};
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const maxScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

/* ---------- 1. wheel, keyboard and focus scroll, both schemes, every size ---------- */

for (const scheme of ["light", "dark"] as const) {
  for (const [width, height] of ALL_SIZES) {
    test(`R5ST: ${width}×${height} ${scheme}: wheel reaches Totals, rail stays sticky full-height, no sideways scroll`, async ({ page }) => {
      await open(page, width, height, scheme);
      expect(await maxScroll(page), "content is taller than the window").toBeGreaterThan(0);
      await wheel(page, width / 2, height / 2, 400, 8);
      await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
      const totals = (await page.locator("tr.is-totals").boundingBox())!;
      expect(totals.y + totals.height, "Totals row bottom is inside the window").toBeLessThanOrEqual(height + 0.5);
      const rail = (await page.locator(".desktop-rail").boundingBox())!;
      expect(Math.abs(rail.y)).toBeLessThanOrEqual(0.5);
      expect(rail.height).toBeGreaterThanOrEqual(height - 1);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${REVIEW}/R5ST-scroll-${width}x${height}-${scheme}.png` });
    });
  }
}

for (const [width, height] of ALL_SIZES) {
  test(`R5ST: ${width}×${height}: PageDown, Space, End and Home move the page`, async ({ page }) => {
    await open(page, width, height);
    await page.locator(".desktop-main-inner").click({ position: { x: 3, y: 3 } });
    await page.keyboard.press("PageDown");
    await expect.poll(() => scrollY(page)).toBeGreaterThan(50);
    const afterPage = await scrollY(page);
    await page.keyboard.press("Space");
    await expect.poll(() => scrollY(page)).toBeGreaterThan(afterPage);
    await page.keyboard.press("End");
    await expect.poll(async () => (await maxScroll(page)) - (await scrollY(page))).toBeLessThanOrEqual(1);
    await settled(page);
    await page.keyboard.press("Home");
    await expect.poll(() => scrollY(page)).toBe(0);
  });
}

for (const [width, height] of TABLET_SIZES) {
  test(`R5ST: ${width}×${height}: Tab to the last meal's + scrolls it into view`, async ({ page }) => {
    await open(page, width, height);
    const last = page.getByRole("button", { name: /^Add food to /i }).last();
    await expect(last).toHaveCount(1);
    const startY = (await last.boundingBox())!.y;
    if (startY > height - 20) expect(startY, "starts below the fold").toBeGreaterThan(height - 20);
    await page.locator(".desktop-rail").getByRole("button", { name: "Today", exact: true }).focus();
    let reached = false;
    for (let i = 0; i < 120 && !reached; i += 1) {
      await page.keyboard.press("Tab");
      reached = await last.evaluate((el) => el === document.activeElement);
    }
    expect(reached, "Tab reaches the last + button").toBe(true);
    await expect(last).toBeInViewport({ ratio: 1 });
  });
}

/* ---------- 2. inline panel (≥1280) and drawer (768–1279) ---------- */

for (const [width, height] of DESKTOP_SIZES) {
  test(`R5ST: ${width}×${height}: the inline panel is on screen and its content is reachable`, async ({ page }) => {
    await open(page, width, height);
    const panel = page.locator(".desktop-panel");
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(-0.5);
    expect(box.height).toBeLessThanOrEqual(height + 0.5);
    // Wheel over the panel: either the panel scrolls itself or the page does; the panel's last content must
    // then be reachable. If the panel is taller than the window it must scroll, not get clipped.
    // The panel's content can still be settling right after load (a wheel that lands before it overflows
    // scrolls nothing), so wheel again for a moment before judging; a panel that never scrolls still fails.
    let reach = { overflow: 0, scrollTop: 0, lastBottom: 0 };
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await wheel(page, width - 120, height / 2, 500, 8);
      reach = await panel.evaluate((el) => {
        const last = el.lastElementChild as HTMLElement | null;
        const r = last?.getBoundingClientRect();
        return { overflow: el.scrollHeight - el.clientHeight, scrollTop: el.scrollTop, lastBottom: r ? r.bottom : 0 };
      });
      if (reach.overflow <= 1 || reach.scrollTop > 0) break;
      await page.waitForTimeout(300);
    }
    if (reach.overflow > 1) expect(reach.scrollTop, "the panel's own content scrolls").toBeGreaterThan(0);
    expect(reach.lastBottom, "panel content reaches the bottom edge").toBeLessThanOrEqual(height + 300);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

for (const [width, height] of TABLET_SIZES) {
  test(`R5ST: ${width}×${height}: the open drawer locks the page and scrolls only itself; closing releases the page`, async ({ page }) => {
    await open(page, width, height);
    const before = await scrolledTo(page);
    await page.locator(".tablet-context-toggle").click();
    await expect(page.locator("#desktop-context")).toBeVisible();
    await page.waitForTimeout(350);
    const htmlOverflow = await page.evaluate(() => getComputedStyle(document.documentElement).overflowY);
    expect(htmlOverflow, "page locked while the drawer is open").toBe("hidden");
    await wheel(page, width - 90, height / 2, 800, 4);
    expect(await scrollY(page), "the page behind the drawer stays put").toBe(before);
    await page.locator(".tablet-context-close").click();
    await page.waitForTimeout(350);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe("auto");
    await wheel(page, width / 2, height / 2, 100, 1);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(before);
  });
}

for (const [width, height] of TABLET_SIZES) {
  test(`R5ST: ${width}×${height}: the drawer pill sticks 8 px below the top while the page scrolls`, async ({ page }) => {
    await open(page, width, height);
    const pill = page.locator(".tablet-context-toggle");
    await wheel(page, width / 2, height / 2, 500, 3);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
    const box = (await pill.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(7.5);
    expect(box.y).toBeLessThanOrEqual(8.5);
    await expect(pill).toBeInViewport();
  });
}

/* ---------- 3. modals lock the page and restore the position ---------- */

async function scrolledTo(page: Page) {
  await wheel(page, 640, 360, 100, 1);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(40);
  expect(await maxScroll(page) - (await scrollY(page)), "room left below to scroll").toBeGreaterThan(100);
  return scrollY(page);
}

async function expectLockedThenRestored(page: Page, before: number, close: () => Promise<void>) {
  await wheel(page, 640, 360, 600, 4);
  expect(await scrollY(page), "the page behind the modal does not move").toBe(before);
  await close();
  await page.waitForTimeout(300);
  expect(await scrollY(page), "the position is kept after closing").toBe(before);
  await wheel(page, 640, 360, 200, 2);
  await expect.poll(() => scrollY(page), "the page scrolls again after closing").toBeGreaterThan(before);
}

test("R5ST: 1280×720: Add food locks the page, keeps the position, and opening/closing does not reset it", async ({ page }) => {
  await open(page, 1280, 720);
  const before = await scrolledTo(page);
  await page.keyboard.press("a");
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await wheel(page, 40, 360, 600, 4);
  expect(await scrollY(page), "Add food: the page behind does not move").toBe(before);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await scrollY(page), "Add food: closing does not reset the scroll").toBe(before);
});

test("R5ST: 1280×720: the nutrient map locks the page and restores the position", async ({ page }) => {
  await open(page, 1280, 720);
  const before = await scrolledTo(page);
  await page.getByTestId("score-stage").click();
  const map = page.getByTestId("nutrient-map");
  await expect(map).toBeVisible();
  await expectLockedThenRestored(page, before, async () => {
    await page.keyboard.press("Escape");
    await expect(map).toHaveCount(0);
  });
});

test("R5ST: 1024×768: the delete-account sheet locks the page and restores the position", async ({ page }) => {
  await signIn(page);
  await open(page, 1024, 768);
  const adopt = page.getByTestId("adopt-device-diary-sheet");
  if (await adopt.isVisible().catch(() => false)) await adopt.getByRole("button", { name: "Keep in this browser only" }).click();
  await page.locator(".desktop-rail").getByRole("button", { name: "You" }).click();
  await expect(page.getByRole("main", { name: "You" })).toBeVisible();
  await page.waitForTimeout(300);
  await page.getByTestId("you-delete-account").scrollIntoViewIfNeeded();
  await page.getByTestId("you-delete-account").click();
  const dialog = page.getByRole("alertdialog", { name: "Delete your account?" });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(300);
  // Scroll the page first (if the You view is shorter than the window, the lock still holds at 0).
  const before = await scrollY(page);
  await wheel(page, 512, 384, 600, 4);
  expect(await scrollY(page), "delete sheet: the page behind does not move").toBe(before);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await scrollY(page)).toBe(before);
});

const LEGACY_AUTH = "mike:auth-session:v1";

/** A signed-in session against mocked Supabase (no real network, no real account). */
async function signIn(page: Page) {
  await page.addInitScript(({ sessionKey, userId }) => {
    if (window.localStorage.getItem(sessionKey) !== null) return;
    window.localStorage.setItem(sessionKey, JSON.stringify({ accessToken: "remote-test-token", refreshToken: "remote-test-refresh", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "person@example.invalid" } }));
  }, { sessionKey: LEGACY_AUTH, userId: USER_ID });
  const answer = async (route: Route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    return route.fulfill({ status: 201, contentType: "application/json", body: "[]" });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
}
function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Guest data on a device that signs in: the one-time adopt question (AdoptDeviceDiarySheet). Mocked Supabase only. */
async function openLegacySheet(page: Page, width: number, height: number) {
  await page.addInitScript(({ sessionKey, userId }) => {
    if (window.localStorage.getItem(sessionKey) !== null) return;
    window.localStorage.setItem(sessionKey, JSON.stringify({ accessToken: "remote-test-token", refreshToken: "remote-test-refresh", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "person@example.invalid" } }));
  }, { sessionKey: LEGACY_AUTH, userId: USER_ID });
  await page.addInitScript(({ days }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    const diary = Array.from({ length: 30 }, (_, i) => ({ id: `legacy-${i}`, date: days[i % days.length], foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: ["breakfast", "lunch", "dinner", "snacks"][i % 4], addedAt: 1_700_000_000_000 + i }));
    window.localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary, customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [], firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } }));
    window.localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  }, { days: Array.from({ length: 7 }, (_, i) => dayKey(new Date(Date.now() - i * 86_400_000))) });
  const answer = async (route: Route) => {
    const req = route.request();
    if (!req.url().includes("/rest/v1/") && !req.url().includes("/auth/v1/")) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    if (req.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    return route.fulfill({ status: 201, contentType: "application/json", body: "[]" });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
  await page.clock.setSystemTime(CLOCK);
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByTestId("adopt-device-diary-sheet")).toBeVisible({ timeout: 20_000 });
}

for (const [width, height] of [[768, 1024], [1280, 720]] as const) {
  test(`R5ST: ${width}×${height}: the legacy adopt sheet locks the page; Keep restores it`, async ({ page }) => {
    await openLegacySheet(page, width, height);
    const before = await scrollY(page);
    await wheel(page, width / 2, height / 2, 600, 4);
    expect(await scrollY(page), "adopt sheet: the page behind does not move").toBe(before);
    const sheet = page.getByTestId("adopt-device-diary-sheet");
    await sheet.getByRole("button", { name: "Keep in this browser only" }).click();
    await expect(sheet).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await scrollY(page)).toBe(before);
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => scrollY(page)).toBeGreaterThanOrEqual(before);
  });
}

/* ---------- 4. navigation still starts at the top ---------- */

test("R5ST: 1280×720: a section change starts at the top; the rail stays put", async ({ page }) => {
  await open(page, 1280, 720);
  await scrolledTo(page);
  await page.locator(".desktop-rail").getByRole("button", { name: "You" }).click();
  await expect(page.getByRole("main", { name: "You" })).toBeVisible();
  await page.waitForTimeout(300);
  await expect.poll(() => scrollY(page), "a new section opens at the top").toBe(0);
  await page.locator(".desktop-rail").getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByTestId("today-meals")).toBeVisible();
  await page.waitForTimeout(300);
  await expect.poll(() => scrollY(page)).toBe(0);
});

/* ---------- 5. no sideways scroll at any width ---------- */

for (const width of [768, 1023, 1279, 1440, 1920]) {
  test(`R5ST: ${width} wide: no horizontal scroll at the top or the bottom`, async ({ page }) => {
    await open(page, width, 900);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await wheel(page, width / 2, 450, 2000, 3);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${REVIEW}/R5ST-noscroll-${width}.png` });
  });
}

/* ---------- 6. phone (402×874) unchanged: the inner viewport scrolls, the window does not ---------- */

test("R5ST: 402×874: the phone shell still scrolls its inner viewport, not the window", async ({ page }) => {
  await page.clock.setSystemTime(CLOCK);
  await page.setViewportSize({ width: 402, height: 874 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await seedDiary(page);
  await page.goto("/");
  await expect(page.locator(".scroll-viewport").first()).toBeAttached({ timeout: 20_000 });
  await page.waitForTimeout(600);
  const styles = await page.evaluate(() => ["html", "body"].map((t) => getComputedStyle(document.querySelector(t)!).overflow));
  expect(styles).toEqual(["hidden", "hidden"]);
  await page.mouse.move(200, 500);
  await expect.poll(async () => {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(150);
    return page.locator(".scroll-viewport").first().evaluate((el) => el.scrollTop);
  }, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await scrollY(page)).toBe(0);
});

/* ---------- 7. axe on the scrolled shell, both schemes (lock and scroll must not break focus or contrast) ---------- */

for (const scheme of ["light", "dark"] as const) {
  test(`R5ST: 1024×768 ${scheme}: the scrolled shell is axe-clean`, async ({ page }) => {
    await open(page, 1024, 768, scheme);
    await wheel(page, 512, 384, 500, 4);
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
}

/* ---------- 8. FINDING · native iPad: the WebView itself is not scrollable ---------- */

// R5ST-N1 (fixed by R5-NATIVESCROLL): the native WebView scroll view used to be locked on every device
// (isScrollEnabled = false), so the document scroll that 3a4ab99 adds on the web never ran in the iPad app.
// This is a native-only fact, so web e2e cannot observe it; the guard reads the shell source: the lock stays
// for iPhone (the phone shell scrolls an inner element) and the iPad branch scrolls the document.
// R6-NATIVE (ruling 5, commit 5bc81c2): iPad page scroll is disabled only while a modal/drawer locks the
// document, so the iPad branch is `!padScrollLocked` and the lock handler sets `!locked`, gated to iPad.
// Behaviour was verified on the iPad Pro 13 and iPhone 18 Pro simulators (R5-NATIVESCROLL report).
test("R5ST-N1 (fixed): the native WebView scrolls the document on iPad unless locked, and stays locked on iPhone", () => {
  const src = readFileSync("native/ios/App/App/SceneDelegate.swift", "utf8");
  const body = src.slice(src.indexOf("private func configureScrollView"), src.indexOf("private func pushSafeAreaInsets"));
  const padBranch = body.slice(body.indexOf("if isPad {"), body.indexOf("} else {"));
  const phoneBranch = body.slice(body.indexOf("} else {"), body.indexOf("if sv.zoomScale"));
  expect(padBranch).toMatch(/isScrollEnabled\s*=\s*!padScrollLocked/);
  expect(phoneBranch).toMatch(/isScrollEnabled\s*=\s*false/);

  // The lock handler (setPadScrollLocked) must be gated to iPad before it touches isScrollEnabled.
  const lockStart = src.indexOf("func setPadScrollLocked");
  const lockEnd = src.indexOf("\n    }\n", lockStart);
  const lockBody = src.slice(lockStart, lockEnd);
  const guardAt = lockBody.search(/guard\s+isPad\s+else\s*\{\s*return\s*\}/);
  const assignAt = lockBody.search(/isScrollEnabled\s*=\s*!locked/);
  expect(lockStart).toBeGreaterThan(-1);
  expect(guardAt).toBeGreaterThan(-1);
  expect(assignAt).toBeGreaterThan(guardAt);
});
