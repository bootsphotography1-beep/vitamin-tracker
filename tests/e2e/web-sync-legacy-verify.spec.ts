import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Page, type Route } from "@playwright/test";

/* R5-D1LEGACY-TEST · tester's e2e. The helpers below are copied from tests/e2e/web-sync-legacy-confirm.spec.ts (builder's) and
 *  re-read before use; the test is the tester's own (1440 dark, which the builder's spec does not cover).
 *  R5-D1LEGACY · "Add this browser's diary to your account?" — the one-time confirm for guest data on a device that signs in.
 *
 *  Mocked Supabase only (page.route on /rest/v1 and /auth/v1; the session is a seeded local token): no real network, no real
 *  account. Policy under test (orchestrator decision): data with no owner is GUEST data; a sign-in never sends it; the person
 *  answers Add / Keep on this browser only; Escape is not an answer and the question comes back at the next start.
 *  Also the R5-S02 kept-copies line in the sync status.
 *
 *    E2E_PORT=5631 E2E_OUTPUT_DIR=test-results/pw-R5D1L npx playwright test tests/e2e/web-sync-legacy-confirm.spec.ts
 *  Screenshots: test-results/web-m2/review/R5D1L-*.png */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(120_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const PHONE = { width: 402, height: 874 };
const WIDE = { width: 1440, height: 900 };
const REVIEW = "test-results/web-m2/review";

function key(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A device from a build before sync: 42 diary entries over a week, 3 recipes and a goals profile, no sync key at all. */
async function seedLegacyDevice(page: Page) {
  const days = Array.from({ length: 7 }, (_, i) => key(new Date(Date.now() - i * 86_400_000)));
  await page.addInitScript(({ days }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    const diary = Array.from({ length: 42 }, (_, i) => ({
      id: `legacy-${i}`,
      date: days[i % days.length],
      foodId: "usda-171477",
      grams: 85 + (i % 5) * 10,
      name: "Chicken breast, roasted",
      meal: ["breakfast", "lunch", "dinner", "snacks"][i % 4],
      addedAt: 1_700_000_000_000 + i,
    }));
    const recipe = (id: string, name: string) => ({ id, name, servings: 2, createdAt: 1, ingredients: [{ foodId: "usda-oats", grams: 80, name: "Oats" }] });
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary,
        customFoods: [],
        customRecipes: [recipe("r1", "Lentil soup"), recipe("r2", "Oat bowl"), recipe("r3", "Green curry")],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
    window.localStorage.setItem(
      "bloom:nutrition-profile:v1",
      JSON.stringify({ version: 1, sex: "female", age: 34, heightCm: 168, weightKg: 62, activity: "moderate", goal: "maintain" }),
    );
  }, { days });
}

async function seedSession(page: Page) {
  await page.addInitScript(
    ({ sessionKey, userId }) => {
      if (window.localStorage.getItem(sessionKey) !== null) return;
      window.localStorage.setItem(
        sessionKey,
        JSON.stringify({ accessToken: "remote-test-token", refreshToken: "remote-test-refresh", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "person@example.invalid" } }),
      );
    },
    { sessionKey: AUTH_SESSION_KEY, userId: USER_ID },
  );
}

interface Write {
  method: string;
  table: string;
  body: unknown;
}

/** A small PostgREST double that remembers what it is sent. Every write is recorded for the assertions. */
async function mockSupabase(page: Page) {
  const writes: Write[] = [];
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  let counter = 0;
  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split("/").pop() ?? "";
    const rows = (tables[table] ??= []);
    const filters = [...url.searchParams.entries()].filter(([, v]) => v.startsWith("eq.")).map(([k, v]) => [k, v.slice(3)] as const);
    const matches = (row: Record<string, unknown>) => filters.every(([k, v]) => String(row[k]) === v);
    if (!url.pathname.includes("/rest/v1/")) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    if (request.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows.filter(matches)) });
    const body = request.postData() ? JSON.parse(request.postData()!) : {};
    writes.push({ method: request.method(), table, body });
    if (request.method() === "PATCH") {
      const hit = rows.filter(matches);
      for (const row of hit) Object.assign(row, body);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(hit) });
    }
    const inserted: Array<Record<string, unknown>> = [];
    for (const input of Array.isArray(body) ? body : [body]) {
      const row = { id: `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`, edit_version: 1, deleted_at: null, ...input } as Record<string, unknown>;
      const twin = rows.find((r) => (row.client_migration_id && r.client_migration_id === row.client_migration_id) || (row.client_entry_id && r.client_entry_id === row.client_entry_id) || (row.local_date && r.local_date === row.local_date && r.owner_id === row.owner_id) || (row.doc_key && r.doc_key === row.doc_key));
      if (twin) continue;
      rows.push(row);
      inserted.push(row);
    }
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(inserted) });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
  /** Diary / custom-food / migration writes (anything that would hand the guest diary to the account). */
  const diaryWrites = () => writes.filter((w) => ["diary_days", "diary_entries", "custom_foods", "guest_migrations"].includes(w.table));
  const docWrites = () => writes.filter((w) => w.table === "account_documents");
  return { writes, diaryWrites, docWrites, tables };
}

const storedKeys = (page: Page) => page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("mike:sync:")));
const sheet = (page: Page) => page.getByTestId("adopt-device-diary-sheet");

async function waitForQuestion(page: Page) {
  await expect(sheet(page)).toBeVisible({ timeout: 20_000 });
}

test("1440 dark: the centred confirm card is axe-clean in the dark theme, asks, and sends nothing", async ({ page }) => {
  const server = await mockSupabase(page);
  await seedLegacyDevice(page);
  await seedSession(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await waitForQuestion(page);
  await expect(sheet(page).getByRole("heading", { name: "Add this browser’s diary to your account?" })).toBeVisible();
  await page.screenshot({ path: `${REVIEW}/R5D1LT-adopt-sheet-1440-dark.png` });
  const violations = await new AxeBuilder({ page }).include('[data-testid="adopt-device-diary-sheet"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.violations.map((v) => v.id)).toEqual([]);
  expect(server.diaryWrites()).toEqual([]);
  expect(await storedKeys(page)).not.toContain("mike:sync:guest-marker:v1");
});
