import { expect as baseExpect, test, type Browser, type Page, type Route } from "@playwright/test";

/* Auto-sync, round 3 (owner, 2026-12-04: "Set aside is best"): when the server keeps refusing ONE change, sync does not stop for
 * everything. The change gets its five automatic attempts (5, 10, 20, 40, 80 s); if refused changes are then the only problem, it is
 * set aside (kept on this device, never sent again) and the rest keeps syncing. One quiet line under "Synced · <time>" says so.
 *
 *  A mocked Supabase shared by TWO browser contexts (page.route only; no real network). It answers 400 to one entry (the banana) and
 *  2xx to everything else. The first context's clock is faked so the waits take no real time; the second runs in real time on the
 *  8 s poll. Evidence: test-results/auto-sync-r3/*.png
 *
 *    E2E_PORT=5291 E2E_OUTPUT_DIR=test-results/pw-r3 E2E_REPORT_DIR=playwright-report-r3 npx playwright test tests/e2e/web-auto-sync-r3.spec.ts */

const expect = baseExpect.configure({ timeout: 20_000 });
test.setTimeout(180_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 402, height: 874 };
const SHOTS = "test-results/auto-sync-r3";
const STALLED = "Sync stopped";
const QUIET = "1 change couldn't be saved to your account. It's kept on this device.";

async function seedSignedIn(page: Page) {
  await page.addInitScript(
    ({ key, userId }) => {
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
          JSON.stringify({ accessToken: "remote-test-token", refreshToken: "remote-test-refresh", expiresAt: Date.now() + 8 * 3_600_000, user: { id: userId, email: "person@example.invalid" } }),
        );
      }
    },
    { key: AUTH_SESSION_KEY, userId: USER_ID },
  );
}

/** One server for both browser contexts: a small PostgREST double that answers 400 to the refused entry and 2xx to the rest. */
function createServer() {
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  const state = { refusedName: /banana/i, refusedPosts: 0, posts: 0 };
  let counter = 0;
  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split("/").pop() ?? "";
    if (!url.pathname.includes("/rest/v1/")) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    const rows = (tables[table] ??= []);
    const filters = [...url.searchParams.entries()].filter(([, v]) => v.startsWith("eq.")).map(([k, v]) => [k, v.slice(3)] as const);
    const matches = (row: Record<string, unknown>) => filters.every(([k, v]) => String(row[k]) === v);
    if (request.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows.filter(matches)) });
    const body = request.postData() ? JSON.parse(request.postData()!) : {};
    const incoming = Array.isArray(body) ? body : [body];
    if (table === "diary_entries" && incoming.some((row) => state.refusedName.test(String(row.food_name ?? "")))) {
      state.refusedPosts += 1;
      return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "23514", message: "check constraint violated" }) });
    }
    if (table === "diary_entries") state.posts += 1;
    const inserted: Array<Record<string, unknown>> = [];
    for (const input of incoming) {
      const row = { id: `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`, edit_version: 1, deleted_at: null, ...input } as Record<string, unknown>;
      if (rows.some((r) => (row.client_entry_id && r.client_entry_id === row.client_entry_id) || (row.local_date && r.local_date === row.local_date && r.owner_id === row.owner_id) || (row.doc_key && r.doc_key === row.doc_key))) continue;
      rows.push(row);
      inserted.push(row);
    }
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(inserted) });
  };
  return {
    tables,
    state,
    async attach(page: Page) {
      await page.route("**/rest/v1/**", answer);
      await page.route("**/auth/v1/**", answer);
    },
  };
}

const rail = (page: Page) => page.locator(".desktop-rail .sync-status-rail");
const notice = (page: Page) => page.getByTestId("sync-stalled-notice");

async function addFoodThroughDialog(page: Page, query: string) {
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).focus();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill(query);
  await expect(dialog.locator("[data-result-row]").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
}

async function diaryNames(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    try {
      return (JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}").diary ?? []).map((entry: { name: string }) => entry.name);
    } catch {
      return [];
    }
  });
}

async function openYou(page: Page) {
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  await expect(page.locator(".desktop-you-cards")).toBeVisible();
}

async function openAccount(page: Page) {
  await page.getByTestId("header-profile-avatar").click();
  await page.getByRole("button", { name: "Open account", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Account & sync" })).toBeVisible();
}

/** Both contexts signed in to one account. A logs three foods; the banana is refused by the server. A runs the whole sequence on a
 *  faked clock and ends set aside; B (real clock, the 8 s poll) has to keep receiving the other two. */
async function setUp(browser: Browser, page: Page) {
  const server = createServer();
  await server.attach(page);
  await seedSignedIn(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.install({ time: new Date() });
  await page.setViewportSize(WIDE);

  const second = await browser.newContext({ viewport: WIDE, colorScheme: "light" });
  const other = await second.newPage();
  await server.attach(other);
  await seedSignedIn(other);

  await page.goto("/");
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
  await other.goto("/");
  await expect(other.locator(".desktop-rail .sync-status-rail")).toHaveAttribute("data-sync-state", "synced");

  await addFoodThroughDialog(page, "banana");
  await addFoodThroughDialog(page, "lentils");
  await addFoodThroughDialog(page, "chicken");
  await expect.poll(async () => (await diaryNames(page)).length).toBe(3);
  const names = await diaryNames(page);
  const refused = names.find((name) => /banana/i.test(name))!;
  const accepted = names.filter((name) => name !== refused);
  expect(accepted).toHaveLength(2);
  return { server, other, second, refused, accepted };
}

async function runSequenceToSetAside(page: Page) {
  await expect(rail(page)).toContainText(/trying again \(\d of 5\)/);
  const waits = [5_000, 10_000, 20_000, 40_000];
  for (const [index, wait] of waits.entries()) {
    await page.clock.runFor(wait);
    await expect(rail(page)).toContainText(`(${index + 2} of 5)`);
  }
  await page.clock.runFor(80_000); // the 5th attempt
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
}

async function expectKeepsSyncing(server: ReturnType<typeof createServer>, other: Page, accepted: string[], refused: string) {
  // The other changes reach the second browser context on its own 8 s poll, within 10 s of landing on the account.
  await expect.poll(() => (server.tables.diary_entries ?? []).length, { timeout: 15_000 }).toBe(2);
  const landed = Date.now();
  await expect.poll(async () => (await diaryNames(other)).sort().join("|"), { timeout: 10_000 }).toBe([...accepted].sort().join("|"));
  expect(Date.now() - landed).toBeLessThanOrEqual(10_000);
  expect(await diaryNames(other)).not.toContain(refused);
}

test("1440 light: one refused change is set aside after 5 attempts; the rest keeps syncing; one quiet line, no notice", async ({ browser, page }) => {
  const { server, other, second, refused, accepted } = await setUp(browser, page);
  await runSequenceToSetAside(page);
  const postsAfter5 = server.state.refusedPosts;
  expect(postsAfter5).toBe(6); // the first push + one per attempt
  await expectKeepsSyncing(server, other, accepted, refused);

  // synced, no stalled state, no notice, nothing about it in the rail
  // Routine sync is silent in the rail (owner, 2026-12-14).
  await expect(rail(page)).toHaveAttribute("data-sync-quiet", "true");
  await expect(rail(page)).not.toContainText("couldn't be saved");
  await expect(page.getByText(STALLED)).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);

  await openYou(page);
  const panel = page.locator(".desktop-you-cards .sync-status");
  await expect(panel).toHaveAttribute("data-sync-state", "synced");
  await expect(panel).toContainText(/Synced · \d{1,2}:\d{2}\s?[AP]M/);
  await expect(panel.getByTestId("sync-set-aside")).toHaveText(QUIET);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
  await page.locator(".desktop-you-card", { has: page.getByRole("heading", { name: "Cloud sync" }) }).screenshot({ path: `${SHOTS}/you-cloud-sync-card-1440-light.png` });

  // the poll is back and never resends it
  await page.clock.runFor(60_000);
  expect(server.state.refusedPosts).toBe(postsAfter5);
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");

  // and a reload (a restart) never resends it either; the line stays; the banana is still on this device
  await page.reload();
  await expect(page.locator(".desktop-rail")).toBeVisible();
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
  await openYou(page);
  await expect(page.locator(".desktop-you-cards .sync-status").getByTestId("sync-set-aside")).toHaveText(QUIET);
  await page.clock.runFor(30_000);
  expect(server.state.refusedPosts).toBe(postsAfter5);
  expect(await diaryNames(page)).toContain(refused);
  await second.close();
});

test("402 light: Account & sync shows the same quiet line under \"Synced · time\"; no notice, no button", async ({ browser, page }) => {
  const { server, other, second, refused, accepted } = await setUp(browser, page);
  await runSequenceToSetAside(page);
  await expectKeepsSyncing(server, other, accepted, refused);

  await page.setViewportSize(PHONE);
  await openAccount(page);
  const panel = page.getByTestId("account-signed-in").locator(".sync-status");
  await expect(panel).toHaveAttribute("data-sync-state", "synced");
  await expect(panel).toContainText(/Synced · \d{1,2}:\d{2}\s?[AP]M/);
  await expect(panel.getByTestId("sync-set-aside")).toHaveText(QUIET);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByText(STALLED)).toHaveCount(0);
  await page.waitForTimeout(1_000); // the screen change finishes cross-fading before the picture
  await page.screenshot({ path: `${SHOTS}/account-sync-402-light.png` });
  await second.close();
});
