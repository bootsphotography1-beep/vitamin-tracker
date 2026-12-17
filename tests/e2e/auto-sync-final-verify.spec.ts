import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";
import { createFakeSupabase, type Fake } from "../helpers/fakeSupabase";

/* AUTO-SYNC-FINAL-VERIFY (independent tester). Mocked backend only (context.route; a stateful PostgREST double shared by
 * every context, so two "devices" really exchange rows). No real network, no secrets.
 *
 *   E2E_PORT=5871 E2E_OUTPUT_DIR=test-results/pw-final-verify npx playwright test tests/e2e/auto-sync-final-verify.spec.ts
 *   Screenshots: test-results/auto-sync-final-verify/ */

const expect = baseExpect.configure({ timeout: 20_000 });
test.setTimeout(240_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const WIDE = { width: 1440, height: 900 };
const DESK = { width: 1024, height: 800 };
const TABLET = { width: 768, height: 900 };
const PHONE = { width: 402, height: 874 };
/** Fake-clock start: noon today, so a run near midnight cannot roll the app's "today" over mid-test (the stall test advances the clock by 13+ min). */
function noonToday(): Date {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d;
}
const SHOTS = "test-results/auto-sync-final-verify";
const STALLED_WEB = "Sync stopped. Reload the page to try again.";
const STALLED_NATIVE = "Sync stopped. Close and reopen Mike to try again.";

interface Ctl {
  down: boolean;
  /** Every cross-origin socket any page opened (the dev server's own HMR socket is listed separately). */
  sockets: string[];
}

async function seedContext(context: BrowserContext, options: { native?: boolean } = {}) {
  await context.addInitScript(
    ({ key, userId, native }) => {
      if (window.localStorage.getItem("bloom:v1") === null) {
        window.localStorage.setItem(
          "bloom:v1",
          JSON.stringify({
            version: 1,
            diary: [],
            customFoods: [],
            preferences: { diet: "none", exclusions: [] },
            demo: false,
            savedPortions: [],
            firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
          }),
        );
      }
      if (window.localStorage.getItem(key) === null) {
        window.localStorage.setItem(
          key,
          JSON.stringify({ accessToken: `token-${userId}`, refreshToken: "refresh", expiresAt: Date.now() + 8 * 3_600_000, user: { id: userId, email: "person@example.invalid" } }),
        );
      }
      if (native) (window as unknown as { Capacitor: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios", platform: "ios" };
    },
    { key: AUTH_SESSION_KEY, userId: USER_ID, native: !!options.native },
  );
}

async function routeBackend(context: BrowserContext, server: Fake, ctl: Ctl) {
  const answer = async (route: Route) => {
    const request = route.request();
    const url = request.url();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (!/\/rest\/v1\//.test(url)) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    if (ctl.down) {
      server.log.push({ at: Date.now(), method: request.method(), table: "DOWN", query: {}, body: undefined, authorization: null, apikey: null });
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "unavailable" }) });
    }
    const headers = request.headers();
    const response = await server.fetch(url, {
      method: request.method(),
      headers: { Authorization: headers.authorization ?? "", Prefer: headers.prefer ?? "", apikey: headers.apikey ?? "" },
      body: request.postData() ?? undefined,
    });
    return route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
  };
  await context.route("**/rest/v1/**", answer);
  await context.route("**/auth/v1/**", answer);
}

function watchSockets(page: Page, ctl: Ctl) {
  page.on("websocket", (socket) => ctl.sockets.push(socket.url()));
}

async function newDevice(browser: Browser, server: Fake, ctl: Ctl, viewport = WIDE, options: { native?: boolean; colorScheme?: "light" | "dark" } = {}) {
  const context = await browser.newContext({ viewport, colorScheme: options.colorScheme ?? "light" });
  await seedContext(context, options);
  await routeBackend(context, server, ctl);
  const page = await context.newPage();
  watchSockets(page, ctl);
  return { context, page };
}

const rail = (page: Page) => page.locator(".desktop-rail .sync-status-rail");
const meals = (page: Page) => page.getByTestId("today-meals");
const notice = (page: Page) => page.getByTestId("sync-stalled-notice");

async function addFoodThroughDialog(page: Page, query: string) {
  await meals(page).getByRole("button", { name: "Add food to Breakfast" }).focus();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill(query);
  await expect(dialog.locator("[data-result-row]").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  const committed = Date.now();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  return committed;
}

const entryNames = (server: Fake) => server.db.diary_entries.filter((r) => !r.deleted_at).map((r) => String(r.food_name));

/* ------------------------------------------------------------------ 2 · cross-device */

test("2 · two devices, one account: A→B, B→A and a soft delete all appear within 10 s with no reload and no interaction", async ({ browser }) => {
  const server = createFakeSupabase();
  const ctl: Ctl = { down: false, sockets: [] };
  const A = await newDevice(browser, server, ctl);
  const B = await newDevice(browser, server, ctl);
  await A.page.goto("/");
  await B.page.goto("/");
  await expect(rail(A.page)).toHaveAttribute("data-sync-state", "synced");
  await expect(rail(B.page)).toHaveAttribute("data-sync-state", "synced");
  const origin = { A: await A.page.evaluate(() => performance.timeOrigin), B: await B.page.evaluate(() => performance.timeOrigin) };
  await A.page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
  await B.page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));

  /* A → B */
  const t1 = await addFoodThroughDialog(A.page, "banana");
  const foodA = entryNames(server).length ? entryNames(server)[0] : "";
  await expect.poll(() => entryNames(server).length, { timeout: 5_000 }).toBe(1);
  const pushA = server.log.find((l) => l.method === "POST" && l.table === "diary_entries");
  const pushLag1 = (pushA?.at ?? 0) - t1;
  const nameA = entryNames(server)[0];
  await expect(meals(B.page).getByText(nameA, { exact: true })).toBeVisible({ timeout: 10_000 });
  const seen1 = Date.now() - t1;
  console.log(`A→B  food="${nameA}"  A pressed Add → POST at +${pushLag1} ms → B shows it at +${seen1} ms`);
  expect(pushLag1).toBeLessThanOrEqual(1_000);
  expect(seen1).toBeLessThanOrEqual(10_000);
  await A.page.screenshot({ path: `${SHOTS}/x1-deviceA-after-log.png` });
  await B.page.screenshot({ path: `${SHOTS}/x1-deviceB-sees-it.png` });
  void foodA;

  /* B → A */
  const t2 = await addFoodThroughDialog(B.page, "oats");
  await expect.poll(() => entryNames(server).length, { timeout: 5_000 }).toBe(2);
  const nameB = entryNames(server).find((n) => n !== nameA)!;
  const pushB = server.log.filter((l) => l.method === "POST" && l.table === "diary_entries")[1];
  await expect(meals(A.page).getByText(nameB, { exact: true })).toBeVisible({ timeout: 10_000 });
  const seen2 = Date.now() - t2;
  console.log(`B→A  food="${nameB}"  B pressed Add → POST at +${(pushB?.at ?? 0) - t2} ms → A shows it at +${seen2} ms`);
  expect((pushB?.at ?? 0) - t2).toBeLessThanOrEqual(1_000);
  expect(seen2).toBeLessThanOrEqual(10_000);
  await A.page.screenshot({ path: `${SHOTS}/x2-deviceA-sees-B.png` });

  /* soft delete A → B */
  const row = meals(A.page).locator("tr.dtt-row", { hasText: nameA });
  await row.hover();
  const t3 = Date.now();
  await row.getByRole("button", { name: new RegExp(`^Delete ${nameA.slice(0, 8)}`) }).click();
  await expect(meals(A.page).getByText(nameA, { exact: true })).toBeHidden();
  await expect(meals(B.page).getByText(nameA, { exact: true })).toBeHidden({ timeout: 10_000 });
  const seen3 = Date.now() - t3;
  const serverRow = server.db.diary_entries.find((r) => r.food_name === nameA);
  console.log(`delete on A → gone on B at +${seen3} ms; server row kept with deleted_at=${serverRow?.deleted_at}`);
  expect(seen3).toBeLessThanOrEqual(10_000);
  expect(serverRow?.deleted_at).toBeTruthy(); // soft delete: the row stays, marked
  expect(meals(B.page).getByText(nameB, { exact: true })).toBeVisible();

  /* nobody reloaded (same document: marker alive, same timeOrigin); nobody opened a socket */
  expect(await A.page.evaluate(() => performance.timeOrigin)).toBe(origin.A);
  expect(await B.page.evaluate(() => performance.timeOrigin)).toBe(origin.B);
  expect(await A.page.evaluate(() => (window as unknown as { __mark?: number }).__mark)).toBe(1);
  expect(await B.page.evaluate(() => (window as unknown as { __mark?: number }).__mark)).toBe(1);
  const external = ctl.sockets.filter((u) => !/^wss?:\/\/localhost:\d+\/?(\?token=.*)?$/.test(u));
  console.log("WEBSOCKETS OPENED BY ANY PAGE:", JSON.stringify(ctl.sockets), "→ non-HMR:", JSON.stringify(external));
  expect(external).toEqual([]);
  expect(ctl.sockets.filter((u) => /realtime|supabase|sync-test/.test(u))).toEqual([]);
  // no duplicates on the server
  const ids = server.db.diary_entries.map((r) => r.client_entry_id);
  expect(new Set(ids).size).toBe(ids.length);
  await A.context.close();
  await B.context.close();
});

/* ------------------------------------------------------------------ UI: retry copy, stalled copy, notice */

const WAITS = [5_000, 10_000, 20_000, 40_000, 80_000];

async function openYou(page: Page) {
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  await expect(page.locator(".desktop-you-cards")).toBeVisible();
}
async function openAccount(page: Page) {
  await page.getByTestId("header-profile-avatar").click();
  await page.getByRole("button", { name: "Open account", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Account & sync" })).toBeVisible();
}

/** Everything that could be a Retry / Sync now control or its copy, anywhere on the page. */
async function retryControls(page: Page) {
  return page.evaluate(() => {
    const text = document.body.innerText;
    const controls = [...document.querySelectorAll("button, a, [role=button], [role=link], input[type=button], input[type=submit]")]
      .map((el) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || (el as HTMLInputElement).value || "").trim())
      .filter((label) => /\bretry\b|sync now|resync/i.test(label));
    return { controls, textHits: text.match(/\bretry\b|sync now|open You to retry|tap retry/gi) ?? [] };
  });
}

async function driveWaits(page: Page, status: ReturnType<Page["locator"]>, fromIndex = 0) {
  for (const [index, wait] of WAITS.entries()) {
    if (index < fromIndex) continue;
    await page.clock.runFor(wait);
    await expect(status).toContainText(index === WAITS.length - 1 ? /Sync stopped/ : `(${index + 2} of 5)`);
  }
}

async function overlaps(page: Page) {
  return page.evaluate(() => {
    const n = document.querySelector('[data-testid="sync-stalled-notice"]');
    if (!n) return { notice: null, hits: [] as string[] };
    const r = n.getBoundingClientRect();
    const hits: string[] = [];
    const sel = "button, a[href], [role=button], [role=tab], input, textarea, select, [role=link]";
    for (const el of document.querySelectorAll(sel)) {
      if (n.contains(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) continue;
      const w = Math.min(r.right, b.right) - Math.max(r.left, b.left);
      const h = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
      if (w > 1 && h > 1) {
        // is the element's centre actually under the notice (i.e. covered), not just in its bounding rect
        const cx = Math.min(Math.max(b.left + b.width / 2, r.left), r.right - 1);
        const cy = Math.min(Math.max(b.top + b.height / 2, r.top), r.bottom - 1);
        const top = document.elementFromPoint(cx, cy);
        const covered = !!top && n.contains(top);
        hits.push(`${covered ? "COVERED" : "overlap"} ${el.tagName.toLowerCase()} "${((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").trim().slice(0, 40)}" ${Math.round(w)}x${Math.round(h)}px`);
      }
    }
    return { notice: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), vh: innerHeight, vw: innerWidth }, hits };
  });
}

const MATRIX = [
  { name: "1440", viewport: WIDE },
  { name: "1024", viewport: DESK },
  { name: "768", viewport: TABLET },
  { name: "402", viewport: PHONE },
];

for (const { name, viewport } of MATRIX) {
  for (const scheme of ["light", "dark"] as const) {
    test(`3/5 · ${name} ${scheme}: no Retry/Sync now in any state; the stopped notice: once, 44 px close, keyboard, axe, placement`, async ({ browser }) => {
      const server = createFakeSupabase();
      const ctl: Ctl = { down: true, sockets: [] };
      const { context, page } = await newDevice(browser, server, ctl, viewport, { colorScheme: scheme });
      await page.clock.install({ time: noonToday() });
      await page.goto("/");
      const phone = viewport.width < 768;
      let status: ReturnType<Page["locator"]>;
      if (phone) {
        await openAccount(page);
        status = page.getByTestId("account-signed-in").locator(".sync-status");
      } else {
        status = rail(page);
      }
      await expect(status).toContainText(/trying again \(1 of 5\)/);
      const r1 = await retryControls(page);
      console.log(`[${name} ${scheme}] retrying(1 of 5): controls=${JSON.stringify(r1.controls)} textHits=${JSON.stringify(r1.textHits)}`);
      expect(r1.controls).toEqual([]);
      expect(r1.textHits).toEqual([]);
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${SHOTS}/retrying-${name}-${scheme}.png` });

      if (phone) {
        // leave the stall to happen while the person is on TODAY (the notice must not cover Today's actions)
        await page.getByRole("button", { name: "Back" }).first().click();
        await expect(page.getByRole("heading", { name: "Account & sync" })).toBeHidden();
        await page.getByRole("button", { name: "Today", exact: true }).last().click(); // the bottom tab bar: Today
        for (const wait of WAITS) {
          await page.clock.runFor(wait);
          await page.waitForTimeout(400);
        }
        await expect(notice(page)).toHaveCount(1);
        await page.waitForTimeout(500);
      } else {
        await driveWaits(page, status);
      }
      await expect(notice(page)).toHaveCount(1);
      await expect(notice(page)).toContainText(STALLED_WEB);
      if (!phone) await expect(status).toContainText(STALLED_WEB);
      await page.waitForTimeout(500);
      const r2 = await retryControls(page);
      console.log(`[${name} ${scheme}] stalled: controls=${JSON.stringify(r2.controls)} textHits=${JSON.stringify(r2.textHits)}`);
      expect(r2.controls).toEqual([]);
      expect(r2.textHits).toEqual([]);
      await page.screenshot({ path: `${SHOTS}/stalled-${name}-${scheme}.png` });

      // placement vs Today's controls (measured on Today, before any navigation)
      const o = await overlaps(page);
      console.log(`[${name} ${scheme}] notice rect ${JSON.stringify(o.notice)}; overlaps on Today: ${JSON.stringify(o.hits)}`);

      // only one button in the notice; a 44 px target
      const close = notice(page).getByRole("button", { name: "Dismiss" });
      await expect(notice(page).getByRole("button")).toHaveCount(1);
      const cb = (await close.boundingBox())!;
      console.log(`[${name} ${scheme}] close target ${Math.round(cb.width)}x${Math.round(cb.height)}`);
      expect(cb.width).toBeGreaterThanOrEqual(44);
      expect(cb.height).toBeGreaterThanOrEqual(44);
      const nb = (await notice(page).boundingBox())!;
      expect(nb.x).toBeGreaterThanOrEqual(0);
      expect(nb.x + nb.width).toBeLessThanOrEqual(viewport.width);
      expect(nb.y).toBeGreaterThanOrEqual(0);
      expect(nb.y + nb.height).toBeLessThanOrEqual(viewport.height);

      // axe with the notice open (full page, on Today); compared with the same page after the notice is gone
      const axeWith = await new AxeBuilder({ page }).analyze();
      const keyOf = (r: Awaited<ReturnType<AxeBuilder["analyze"]>>) => r.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(" ")}`));
      console.log(`[${name} ${scheme}] axe (with notice): ${JSON.stringify(keyOf(axeWith))}`);
      const noticeScoped = await new AxeBuilder({ page }).include('[data-testid="sync-stalled-notice"]').analyze();
      console.log(`[${name} ${scheme}] axe (notice only): ${JSON.stringify(keyOf(noticeScoped))}`);

      // screen-reader tree
      const tree = await notice(page).ariaSnapshot();
      console.log(`[${name} ${scheme}] notice a11y tree: ${JSON.stringify(tree)}`);
      expect(tree).toContain("Dismiss");

      // keyboard: Tab reaches the close button; Enter dismisses; where focus lands
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      let stops = 0;
      for (; stops < 200; stops++) {
        await page.keyboard.press("Tab");
        const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="sync-stalled-notice"]'));
        if (inside) break;
      }
      console.log(`[${name} ${scheme}] Tab stops to reach Dismiss: ${stops + 1}`);
      expect(stops).toBeLessThan(200);
      await expect(close).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(notice(page)).toHaveCount(0);
      const focusAfter = await page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className ?? ""}`.slice(0, 80));
      console.log(`[${name} ${scheme}] focus after dismiss: ${focusAfter}`);
      const axeWithout = await new AxeBuilder({ page }).analyze();
      console.log(`[${name} ${scheme}] axe (after dismiss): ${JSON.stringify(keyOf(axeWithout))}`);
      const introduced = keyOf(axeWith).filter((k) => !keyOf(axeWithout).includes(k));
      console.log(`[${name} ${scheme}] axe violations introduced by the notice: ${JSON.stringify(introduced)}`);
      expect(introduced).toEqual([]);

      // dismissing restarts nothing; nothing comes back; still stopped
      const before = server.log.length;
      await page.clock.runFor(10 * 60_000);
      await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("online"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.clock.runFor(60_000);
      expect(server.log.length).toBe(before);
      await expect(notice(page)).toHaveCount(0);
      expect(ctl.sockets.filter((u) => !/^wss?:\/\/localhost:\d+/.test(u))).toEqual([]);
      await context.close();
    });
  }
}

/* ------------------------------------------------------------------ 4 · native copy */

for (const scheme of ["light", "dark"] as const) {
  test(`4 · native iOS (Capacitor) 402 ${scheme}: stalled copy + detail say close and reopen, nothing says browser / reload the page`, async ({ browser }) => {
    const server = createFakeSupabase();
    const ctl: Ctl = { down: true, sockets: [] };
    const { context, page } = await newDevice(browser, server, ctl, PHONE, { native: true, colorScheme: scheme });
    await page.clock.install({ time: noonToday() });
    await page.goto("/");
    expect(await page.evaluate(() => (window as unknown as { Capacitor: { isNativePlatform(): boolean } }).Capacitor.isNativePlatform())).toBe(true);
    await openAccount(page);
    const panel = page.getByTestId("account-signed-in").locator(".sync-status");
    await expect(panel).toContainText(/trying again \(1 of 5\)/);
    console.log(`[native ${scheme}] retrying panel: ${JSON.stringify(await panel.innerText())}`);
    await driveWaits(page, panel);
    await expect(notice(page)).toHaveCount(1);
    await page.waitForTimeout(500);
    const panelText = await panel.innerText();
    const noticeText = await notice(page).innerText();
    const bodyText = await page.evaluate(() => document.body.innerText);
    console.log(`[native ${scheme}] stalled panel: ${JSON.stringify(panelText)}`);
    console.log(`[native ${scheme}] stalled notice: ${JSON.stringify(noticeText)}`);
    await page.screenshot({ path: `${SHOTS}/native-stalled-account-402-${scheme}.png` });
    expect(panelText).toContain(STALLED_NATIVE);
    expect(noticeText).toContain(STALLED_NATIVE);
    expect(bodyText).not.toMatch(/browser|reload the page|reload/i);
    expect(bodyText).not.toMatch(/\bretry\b|sync now/i);
    // the same screens after the person leaves Account: the profile menu row, Today
    await page.getByRole("button", { name: "Back" }).first().click();
    const menuText = await page.evaluate(() => document.body.innerText);
    expect(menuText).not.toMatch(/browser|reload the page|reload/i);
    await page.getByRole("button", { name: "Today", exact: true }).last().click();
    expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/browser|reload the page|reload/i);
    await context.close();
  });
}

test("4b · web: the stalled detail line says this browser; web is the default when there is no Capacitor object", async ({ browser }) => {
  const server = createFakeSupabase();
  const ctl: Ctl = { down: true, sockets: [] };
  const { context, page } = await newDevice(browser, server, ctl, PHONE);
  await page.clock.install({ time: noonToday() });
  await page.goto("/");
  await openAccount(page);
  const panel = page.getByTestId("account-signed-in").locator(".sync-status");
  await driveWaits(page, panel);
  const text = await panel.innerText();
  console.log(`[web] stalled panel: ${JSON.stringify(text)}`);
  expect(text).toContain(STALLED_WEB);
  expect(text).toContain("saved in this browser");
  await context.close();
});

/* ------------------------------------------------------------------ 6 · data safety, end to end */

test("6 · e2e: a food logged while retrying and another while stopped both reach the server exactly once after a reload", async ({ browser }) => {
  const server = createFakeSupabase();
  const ctl: Ctl = { down: true, sockets: [] };
  const { context, page } = await newDevice(browser, server, ctl);
  await page.clock.install({ time: noonToday() });
  await page.goto("/");
  await expect(rail(page)).toContainText(/trying again \(1 of 5\)/);
  await addFoodThroughDialog(page, "banana"); // while retrying
  await expect(meals(page).getByText("Banana", { exact: true })).toBeVisible();
  await page.clock.runFor(5_000);
  await expect(rail(page)).toContainText(/trying again \(2 of 5\)/);
  await driveWaits(page, rail(page), 1);
  await expect(notice(page)).toHaveCount(1);
  await addFoodThroughDialog(page, "oats"); // while stopped
  await expect(notice(page)).toHaveCount(1); // still there, still one
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  expect(server.db.diary_entries).toHaveLength(0);
  const failedRequests = server.log.length;
  console.log(`requests while the server was down: ${failedRequests}`);

  // the server comes back; a stopped page stays stopped (no poll) until reloaded
  ctl.down = false;
  await page.clock.runFor(10 * 60_000);
  expect(server.db.diary_entries).toHaveLength(0);
  await expect(rail(page)).toContainText(STALLED_WEB);

  await page.reload();
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
  await expect.poll(() => server.db.diary_entries.length).toBe(2);
  await page.waitForTimeout(3_000);
  const rows = server.db.diary_entries.map((r) => `${r.food_name}:${r.deleted_at ? "deleted" : "live"}`);
  console.log("SERVER AFTER RELOAD:", JSON.stringify(rows));
  expect(rows).toHaveLength(2);
  expect(new Set(server.db.diary_entries.map((r) => r.client_entry_id)).size).toBe(2);
  await expect(meals(page).getByText("Banana", { exact: true })).toBeVisible();
  await expect(notice(page)).toHaveCount(0); // a reload starts fresh, and healthy
  await context.close();
});

test("1g e2e · offline is not a failure: no attempts, 'Offline · changes saved on this device', and a change made offline goes out the moment it is back", async ({ browser }) => {
  const server = createFakeSupabase();
  const ctl: Ctl = { down: false, sockets: [] };
  const { context, page } = await newDevice(browser, server, ctl);
  await page.goto("/");
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
  await context.setOffline(true);
  // Offline is routine, so the rail stays quiet (owner, 2026-12-14); its state still says offline.
  await expect(rail(page)).toHaveAttribute("data-sync-state", "offline");
  await expect(rail(page)).toHaveAttribute("data-sync-quiet", "true");
  await addFoodThroughDialog(page, "banana");
  await page.waitForTimeout(12_000); // longer than one poll and the first attempt interval
  await expect(rail(page)).toHaveAttribute("data-sync-state", "offline");
  await expect(rail(page)).not.toContainText("trying again");
  expect(server.db.diary_entries).toHaveLength(0);
  await page.screenshot({ path: `${SHOTS}/offline-1440-light.png` });
  const back = Date.now();
  await context.setOffline(false);
  await expect.poll(() => server.db.diary_entries.length, { timeout: 5_000 }).toBe(1);
  console.log(`back online → entry on server after ${Date.now() - back} ms`);
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
  await context.close();
});
