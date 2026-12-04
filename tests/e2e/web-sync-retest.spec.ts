import { expect as baseExpect, test, type Page, type Request } from "@playwright/test";

/* S-02-RETEST · browser checks of the S-02-R2 sign-out path (commit 39ae059).
 *
 *  1. A guest makes ZERO `/rest/v1` and `/auth/v1` requests and stores no `mike:sync:` key, including the
 *     last-synced snapshot, through logging, deleting food, >60 s of page time and a reload.
 *  2. A signed-in session (hosted config) is signed out from the You screen while the Supabase host is down:
 *     afterwards the only sync key left is the inert snapshot, no stored value holds a token, the local diary is
 *     kept, and the device makes no data request as a guest again.
 *  Every Supabase request is answered by the test (abort / 503 / 204 on logout), so no real service and no real
 *  account is used. Run with the hosted config for case 2, e.g.
 *    VITE_SUPABASE_URL=https://sync-test.invalid VITE_SUPABASE_ANON_KEY=anon-test-key \
 *    E2E_PORT=5246 E2E_OUTPUT_DIR=test-results/pw-S02RT npx playwright test tests/e2e/web-sync-retest.spec.ts */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(120_000);

const DESKTOP = { width: 1280, height: 900 };
const SUPABASE = /\/rest\/v1\/|\/auth\/v1\/|\.supabase\.(co|in)|sync-test\.invalid/;
const ACCESS = "at-retest-SECRET-5d2a7e";
const REFRESH = "rt-retest-SECRET-8c04f1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const LAST = "mike:sync:last-synced:v1";

function key(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const TODAY = key(new Date());

async function seedDiary(page: Page) {
  await page.addInitScript(({ today }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [{ id: "seed-lunch", date: today, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 2 }],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
  }, { today: TODAY });
}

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

test("a guest — log, delete, >60 s, reload — makes no /rest/v1 or /auth/v1 request and stores no sync key, the snapshot included", async ({ context }) => {
  const page = await context.newPage();
  const supabase: string[] = [];
  const onRequest = (request: Request) => {
    if (SUPABASE.test(request.url())) supabase.push(`${request.method()} ${request.url()}`);
  };
  context.on("request", onRequest);
  await context.route(SUPABASE, (route) => route.abort());

  await page.setViewportSize(DESKTOP);
  await seedDiary(page);
  await page.clock.install();
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible();
  const meals = page.getByTestId("today-meals");
  await expect(meals.getByText("Chicken breast, roasted")).toBeVisible();

  await addFoodThroughDialog(page, "banana");
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
  const lunch = meals.locator("tr.dtt-row", { hasText: "Chicken breast, roasted" });
  await lunch.hover();
  await lunch.getByRole("button", { name: /^Delete Chicken breast/ }).click();
  await expect(meals.getByText("Chicken breast, roasted")).toBeHidden();

  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  await page.clock.fastForward(61_000);
  await page.clock.runFor(61_000);
  await page.reload();
  await expect(page.locator(".desktop-rail")).toBeVisible();
  await page.clock.runFor(70_000);

  context.off("request", onRequest);
  expect(supabase).toEqual([]);
  const syncKeys = await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("mike:sync:")));
  expect(syncKeys).toEqual([]);
  expect(syncKeys).not.toContain(LAST);
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
});

test("signed in, then signed out from You while the Supabase host is down: only the inert snapshot is kept, no token is stored, the diary stays, and a guest again makes no data request", async ({ page }) => {
  // Needs the hosted config in the environment (see the header); without it the app is a guest with no account to sign out of.
  test.skip(!process.env.VITE_SUPABASE_URL || !process.env.VITE_SUPABASE_ANON_KEY, "set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to exercise the signed-in sign-out path");

  await page.addInitScript(({ access, refresh, owner }) => {
    if (window.localStorage.getItem("mike:auth-session:v1") === null) {
      window.localStorage.setItem(
        "mike:auth-session:v1",
        JSON.stringify({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000, user: { id: owner, email: "tester@example.invalid" } }),
      );
    }
  }, { access: ACCESS, refresh: REFRESH, owner: OWNER });
  await seedDiary(page);

  const dataCalls: string[] = [];
  const authCalls: string[] = [];
  await page.route(/\/rest\/v1\//, async (route) => {
    dataCalls.push(`${route.request().method()} ${route.request().url()}`);
    await route.abort();
  });
  await page.route(/\/auth\/v1\//, async (route) => {
    const url = route.request().url();
    authCalls.push(`${route.request().method()} ${url}`);
    // Sign-out is allowed to reach the (mock) logout endpoint; everything else is the service being down.
    if (/\/logout/.test(url)) await route.fulfill({ status: 204, body: "" });
    else await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ msg: "unavailable" }) });
  });

  await page.setViewportSize(DESKTOP);
  await page.goto("/");
  await expect(page.getByTestId("today-meals").getByText("Chicken breast, roasted")).toBeVisible();
  // Signed in with the offline service, the first sign-in is queued: the device keeps its own copy of what the account holds.
  await expect.poll(() => page.evaluate(() => Object.keys(window.localStorage).some((k) => k.startsWith("mike:sync:shadow:v1:")))).toBe(true);

  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("mike:auth-session:v1"))).toBeNull();
  await page.waitForTimeout(500);

  const state = await page.evaluate(() => {
    const entries: Record<string, string> = {};
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k) entries[k] = window.localStorage.getItem(k) ?? "";
    }
    const session: Record<string, string> = {};
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k) session[k] = window.sessionStorage.getItem(k) ?? "";
    }
    return { entries, session, bloom: window.localStorage.getItem("bloom:v1") ?? "" };
  });
  const syncKeys = Object.keys(state.entries).filter((k) => k.startsWith("mike:sync:"));
  // S-02-R4: + the device-level row-owner registry (account ids + row ids only; no token, no content).
  expect(syncKeys.filter((k) => k !== LAST && k !== "mike:sync:guest-marker:v1" && k !== "mike:sync:row-owners:v1")).toEqual([]);
  expect(syncKeys.some((k) => k.includes(OWNER))).toBe(false);
  expect(state.entries[LAST] ?? null).not.toBeNull();
  const everything = [...Object.values(state.entries), ...Object.values(state.session)].join("\n");
  for (const secret of [ACCESS, REFRESH, "eyJ", "access_token", "refresh_token", "Bearer "]) expect(everything).not.toContain(secret);
  expect(state.bloom).toContain("Chicken breast, roasted"); // the local diary is kept

  // As a guest again: no data request while focus / online fire and the page sits (real time, not a fake clock).
  dataCalls.length = 0;
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  await page.waitForTimeout(2_000);
  expect(dataCalls).toEqual([]);
});
