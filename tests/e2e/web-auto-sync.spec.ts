import { expect as baseExpect, test, type Page, type Route } from "@playwright/test";

/* Auto-sync (2026-12-04): "There should be no sync now button. The website should auto sync to the backend of the database
 * to auto populate: if something is entered on the phone it should also be entered onto the website."
 *
 *  Mocked Supabase only (page.route on /rest/v1 and /auth/v1; the live Realtime connection is off, the 8 s poll is the mechanism); the session is a
 *  seeded local token. A "phone" is the mock server gaining a row that this page did not write.
 *
 *    E2E_PORT=5641 E2E_OUTPUT_DIR=test-results/pw-autosync npx playwright test tests/e2e/web-auto-sync.spec.ts
 *  Screenshots: test-results/auto-sync/*.png */

const expect = baseExpect.configure({ timeout: 20_000 });
test.setTimeout(120_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 402, height: 874 };
const SHOTS = "test-results/auto-sync";

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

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
          JSON.stringify({ accessToken: "remote-test-token", refreshToken: "remote-test-refresh", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "person@example.invalid" } }),
        );
      }
    },
    { key: AUTH_SESSION_KEY, userId: USER_ID },
  );
}

/** A small PostgREST double. `tables` is the server: the test adds rows to it the way another device's push would. */
async function mockSupabase(page: Page) {
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  const requests: Array<{ method: string; table: string; at: number }> = [];
  let counter = 0;
  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split("/").pop() ?? "";
    if (!url.pathname.includes("/rest/v1/")) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    requests.push({ method: request.method(), table, at: Date.now() });
    const rows = (tables[table] ??= []);
    const filters = [...url.searchParams.entries()].filter(([, v]) => v.startsWith("eq.")).map(([k, v]) => [k, v.slice(3)] as const);
    const matches = (row: Record<string, unknown>) => filters.every(([k, v]) => String(row[k]) === v);
    if (request.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows.filter(matches)) });
    const body = request.postData() ? JSON.parse(request.postData()!) : {};
    const inserted: Array<Record<string, unknown>> = [];
    for (const input of Array.isArray(body) ? body : [body]) {
      const row = { id: `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`, edit_version: 1, deleted_at: null, ...input } as Record<string, unknown>;
      if (rows.some((r) => (row.client_entry_id && r.client_entry_id === row.client_entry_id) || (row.local_date && r.local_date === row.local_date && r.owner_id === row.owner_id) || (row.doc_key && r.doc_key === row.doc_key))) continue;
      rows.push(row);
      inserted.push(row);
    }
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(inserted) });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);

  /** What the phone did: a day and a lunch on it, as the account holds them. */
  function phoneLogsLentils(): void {
    const now = new Date().toISOString();
    const dayId = "11111111-aaaa-4aaa-8aaa-000000000001";
    if (!(tables.diary_days ?? []).some((d) => d.id === dayId)) {
      (tables.diary_days ??= []).push({ id: dayId, owner_id: USER_ID, local_date: todayKey(), timezone: "UTC", completed_at: null, created_at: now, updated_at: now });
    }
    (tables.diary_entries ??= []).push({
      id: "22222222-bbbb-4bbb-8bbb-000000000001",
      owner_id: USER_ID,
      diary_day_id: dayId,
      client_entry_id: "phone-entry-1",
      food_ref_type: "catalogue",
      food_ref_id: null,
      food_name: "Lentils, cooked",
      food_qualifier: null,
      food_source: "usda",
      fdc_id: 172421,
      catalogue_version: null,
      per_100g_snapshot: { energy: 116, protein: 9, totalFat: 0.4, carbohydrates: 20 },
      servings_snapshot: { mike: { foodId: "usda-172421" }, servings: null },
      grams: 150,
      meal: "lunch",
      added_at: now,
      updated_at: now,
      edit_version: 1,
      deleted_at: null,
    });
  }
  return { tables, requests, phoneLogsLentils };
}

/** The meal's row in Today's meals table (the page also names lentils elsewhere, e.g. in the add-food suggestions). */
const todayRow = (page: Page) => page.getByTestId("today-meals").locator("tr.dtt-row", { hasText: "Lentils, cooked" });

test("website: the page catches up on its own within 15 s (the 8 s poll), with no live connection", async ({ page }) => {
  const server = await mockSupabase(page);
  await seedSignedIn(page);
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await expect(page.locator(".desktop-rail .sync-status-rail")).toHaveAttribute("data-sync-state", "synced");
  await page.evaluate(() => ((window as unknown as { __notReloaded: boolean }).__notReloaded = true));
  const before = Date.now();
  server.phoneLogsLentils();
  await expect(todayRow(page)).toBeVisible({ timeout: 15_000 });
  expect(Date.now() - before).toBeLessThanOrEqual(15_000);
  expect(await page.evaluate(() => (window as unknown as { __notReloaded?: boolean }).__notReloaded)).toBe(true);
});

test("website: coming back to the tab pulls at once (no 15 s wait)", async ({ page }) => {
  const server = await mockSupabase(page);
  await seedSignedIn(page);
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await expect(page.locator(".desktop-rail .sync-status-rail")).toHaveAttribute("data-sync-state", "synced");
  await page.waitForTimeout(2_500); // past the 2 s window
  server.phoneLogsLentils();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(todayRow(page)).toBeVisible({ timeout: 4_000 });
});

test("evidence: the web You page Cloud sync card (1440, light) has no Sync now", async ({ page }) => {
  await mockSupabase(page);
  await seedSignedIn(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  const panel = page.locator(".desktop-you-cards .sync-status");
  await expect(panel).toHaveAttribute("data-sync-state", "synced");
  await expect(panel).toContainText(/Synced · \d{1,2}:\d{2}\s?[AP]M/);
  await expect(page.getByRole("button", { name: /sync now/i })).toHaveCount(0);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await page.locator(".desktop-you-card", { has: page.getByRole("heading", { name: "Cloud sync" }) }).screenshot({ path: `${SHOTS}/you-cloud-sync-card-1440-light.png` });
  await page.screenshot({ path: `${SHOTS}/you-page-1440-light.png` });
});

test("evidence: the phone Account & sync screen (402, light) has no Sync now", async ({ page }) => {
  await mockSupabase(page);
  await seedSignedIn(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await page.getByTestId("header-profile-avatar").click();
  await page.getByRole("button", { name: "Open account", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Account & sync" })).toBeVisible();
  const panel = page.getByTestId("account-signed-in").locator(".sync-status");
  await expect(panel).toHaveAttribute("data-sync-state", "synced");
  await expect(page.getByRole("button", { name: /sync now/i })).toHaveCount(0);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await page.waitForTimeout(1_000); // the screen change finishes cross-fading before the picture
  await page.screenshot({ path: `${SHOTS}/account-sync-402-light.png` });
});
