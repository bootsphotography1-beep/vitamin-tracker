import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Page, type Route } from "@playwright/test";

/* R5-D1LEGACY · "Add this browser's diary to your account?" — the one-time confirm for guest data on a device that signs in.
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

test("402 light: a signed-in start with guest data asks first, sends nothing, and the sheet is accessible (focus, trap, axe)", async ({ page }) => {
  const server = await mockSupabase(page);
  await seedLegacyDevice(page);
  await seedSession(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await waitForQuestion(page);

  const dialog = sheet(page);
  await expect(dialog.getByRole("heading", { name: "Add this browser’s diary to your account?" })).toBeVisible();
  await expect(dialog).toContainText("42 entries, 3 recipes and your goals");
  await expect(dialog.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Keep in this browser only" })).toBeVisible();
  await expect(dialog.locator("h2")).toBeFocused(); // focus starts on the question

  // Focus trap: the page behind is inert, so Tab / Shift+Tab never lands on anything outside the dialog (a modal <dialog> lets
  // focus pass through the browser's own chrome, where the document's active element is <body>; never a page element).
  const focusInsideOrChrome = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      return active === document.body || !!active?.closest('[data-testid="adopt-device-diary-sheet"]');
    });
  const seenInside = new Set<string>();
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press(i % 2 === 0 ? "Tab" : "Shift+Tab");
    expect(await focusInsideOrChrome()).toBe(true);
    const label = await page.evaluate(() => (document.activeElement?.closest('[data-testid="adopt-device-diary-sheet"]') ? document.activeElement?.textContent ?? "" : ""));
    if (label) seenInside.add(label);
  }
  expect(seenInside.size).toBeGreaterThan(0);

  const violations = await new AxeBuilder({ page }).include('[data-testid="adopt-device-diary-sheet"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  await dialog.screenshot({ path: `${REVIEW}/R5D1L-adopt-sheet-402-light.png` });
  await page.screenshot({ path: `${REVIEW}/R5D1L-adopt-sheet-402-light-page.png` });

  // The sign-in sent nothing of the guest diary or its documents.
  await page.waitForTimeout(1500);
  expect(server.diaryWrites()).toEqual([]);
  expect(server.docWrites()).toEqual([]);
});

test("402 dark: the same question in the dark theme (screenshot) and axe", async ({ page }) => {
  await mockSupabase(page);
  await seedLegacyDevice(page);
  await seedSession(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await waitForQuestion(page);
  await sheet(page).screenshot({ path: `${REVIEW}/R5D1L-adopt-sheet-402-dark.png` });
  await page.screenshot({ path: `${REVIEW}/R5D1L-adopt-sheet-402-dark-page.png` });
  const violations = await new AxeBuilder({ page }).include('[data-testid="adopt-device-diary-sheet"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
});

test("1440 light: a centred card; Escape closes it WITHOUT an answer, sends nothing and stores nothing; the next start asks again", async ({ page }) => {
  const server = await mockSupabase(page);
  await seedLegacyDevice(page);
  await seedSession(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await waitForQuestion(page);
  await expect(page.locator(".desktop-rail")).toBeVisible(); // the page behind the scrim
  await page.screenshot({ path: `${REVIEW}/R5D1L-adopt-sheet-1440-light.png` });
  const box = await sheet(page).boundingBox();
  expect(box && Math.abs(box.x + box.width / 2 - WIDE.width / 2) < 2).toBe(true); // centred card, not a bottom sheet

  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();
  expect(server.diaryWrites()).toEqual([]);
  expect(await storedKeys(page)).not.toContain("mike:sync:adoption:v1");

  // The status says the diary is not on the account and offers Review.
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  const line = page.getByTestId("sync-adoption-line");
  await expect(line).toContainText("This browser’s diary isn’t on your account yet.");
  await line.getByRole("button", { name: "Review" }).click();
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();

  // Next start: asked again.
  await page.reload();
  await waitForQuestion(page);
  expect(server.diaryWrites()).toEqual([]);
});

test("Add: the diary and the documents go to the account with ONE guest_migrations row, the question closes and stays closed", async ({ page }) => {
  const server = await mockSupabase(page);
  await seedLegacyDevice(page);
  await seedSession(page);
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await waitForQuestion(page);
  expect(server.diaryWrites()).toEqual([]);

  await sheet(page).getByRole("button", { name: "Add", exact: true }).click();
  await expect(sheet(page)).toBeHidden();
  await expect.poll(() => server.writes.filter((w) => w.table === "diary_entries").flatMap((w) => (Array.isArray(w.body) ? w.body : [w.body])).length, { timeout: 30_000 }).toBe(42);
  await expect.poll(() => server.writes.filter((w) => w.table === "guest_migrations").length).toBeGreaterThan(0);
  await expect.poll(() => server.docWrites().length).toBeGreaterThan(0);
  const docKeys = server.docWrites().map((w) => (w.body as { doc_key: string }).doc_key);
  expect(docKeys).toContain("nutrition_profile");
  expect(docKeys).toContain("custom_recipes");
  expect((server.tables.guest_migrations ?? []).length).toBe(1);

  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("mike:sync:adoption:v1") ?? "null"));
  expect(stored.decisions["3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d"].choice).toBe("add");
  await page.reload();
  await page.waitForTimeout(2500);
  await expect(sheet(page)).toBeHidden();
});

test("Keep: nothing is ever sent (reload, focus, a long wait), the choice is remembered for this account, and the diary stays on the device", async ({ page }) => {
  const server = await mockSupabase(page);
  await seedLegacyDevice(page);
  await seedSession(page);
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await waitForQuestion(page);

  await sheet(page).getByRole("button", { name: "Keep in this browser only" }).click();
  await expect(sheet(page)).toBeHidden();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(2500);
  await page.reload();
  await page.waitForTimeout(2500);
  await expect(sheet(page)).toBeHidden();
  expect(server.diaryWrites()).toEqual([]);
  expect(server.docWrites()).toEqual([]);

  const stored = await page.evaluate(() => ({
    adoption: JSON.parse(window.localStorage.getItem("mike:sync:adoption:v1") ?? "null"),
    diary: JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}").diary?.length,
  }));
  expect(stored.adoption.decisions["3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d"].choice).toBe("keep");
  expect(stored.diary).toBe(42);
});

test("the kept-copies line: '1 change kept as a copy · Review' opens a short list and Dismiss clears it (1440 and 402)", async ({ page }) => {
  await mockSupabase(page);
  await page.addInitScript(
    ({ userId }) => {
      if (window.localStorage.getItem("bloom:v1") !== null) return;
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({ version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [], firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } }),
      );
      // The account's ledger on this device holds one change that lost to another device (R5-S02).
      window.localStorage.setItem(
        `mike:sync:shadow:v1:${userId}`,
        JSON.stringify({
          version: 1,
          entries: {},
          customs: {},
          byLocalId: {},
          localOnly: {},
          conflicts: [{ kind: "entry", id: "e1", name: "Chicken breast, roasted", date: "2026-12-01", grams: 120, meal: "lunch", madeAt: "2026-12-01T12:30:00.000Z", localVersion: 2, remoteVersion: 2 }],
        }),
      );
    },
    { userId: USER_ID },
  );
  await seedSession(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  const kept = page.getByTestId("sync-kept-copies");
  await expect(kept).toContainText("1 change kept as a copy", { timeout: 20_000 });
  await expect(kept.getByRole("button", { name: "Review" })).toBeVisible();
  await kept.getByRole("button", { name: "Review" }).click();
  await expect(kept).toContainText("Chicken breast, roasted · Dec 1 · lunch · 120 g");
  await expect(kept).toContainText("Another device changed this first");
  await page.locator(".desktop-you-cards").screenshot({ path: `${REVIEW}/R5D1L-kept-copies-1440-light.png` });
  const violations = await new AxeBuilder({ page }).include(".desktop-you-cards").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await kept.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("sync-kept-copies")).toHaveCount(0);
  await page.reload();
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  await expect(page.locator(".desktop-you-cards .sync-status")).toBeVisible();
  await expect(page.getByTestId("sync-kept-copies")).toHaveCount(0); // dismissed for good
});

test("a signed-out guest with the same diary: zero requests, no mike:sync key, no question", async ({ page }) => {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (/\/rest\/v1\/|\/auth\/v1\//.test(request.url())) seen.push(`${request.method()} ${request.url()}`);
  });
  await seedLegacyDevice(page);
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await page.waitForTimeout(2500);
  await expect(sheet(page)).toHaveCount(0);
  expect(seen).toEqual([]);
  expect(await storedKeys(page)).toEqual([]);
});

test("the kept-copies line on the phone Account screen (402 light and dark)", async ({ page }) => {
  await mockSupabase(page);
  await page.addInitScript(
    ({ userId }) => {
      if (window.localStorage.getItem("bloom:v1") !== null) return;
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({ version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [], firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } }),
      );
      window.localStorage.setItem(
        `mike:sync:shadow:v1:${userId}`,
        JSON.stringify({
          version: 1,
          entries: {},
          customs: {},
          byLocalId: {},
          localOnly: {},
          conflicts: [{ kind: "entry", id: "e1", name: "Chicken breast, roasted", date: "2026-12-01", grams: 120, meal: "lunch", madeAt: "2026-12-01T12:30:00.000Z", localVersion: 2, remoteVersion: 2 }],
        }),
      );
    },
    { userId: USER_ID },
  );
  await seedSession(page);
  await page.setViewportSize(PHONE);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");
    await page.getByTestId("header-profile-avatar").click();
    await page.getByRole("button", { name: "Account, Open account" }).click();
    const kept = page.getByTestId("sync-kept-copies");
    await expect(kept).toContainText("1 change kept as a copy", { timeout: 20_000 });
    await kept.getByRole("button", { name: "Review" }).click();
    await expect(kept).toContainText("Chicken breast, roasted");
    await kept.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${REVIEW}/R5D1L-kept-copies-402-${scheme}.png` });
  }
});
