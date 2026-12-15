import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Page, type Request, type Route } from "@playwright/test";

/* S-03 · the sync status UI (rail line, You page panel).
 *
 *  Guest: local-only copy, no sync controls, and no Supabase request at all.
 *  Signed in: the sync engine is pointed at a MOCKED Supabase (page.route on /rest/v1 and /auth/v1 only).
 *  No real network and no real account: the session is a seeded local token. */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(120_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";

const WIDE = { width: 1440, height: 900 };
const TABLET = { width: 768, height: 900 };

/** A returning person: onboarding is finished, so no first-run dialog covers the app. */
async function seedReturningPerson(page: Page) {
  await page.addInitScript(() => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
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
  });
}

async function seedSignedIn(page: Page) {
  await seedReturningPerson(page);
  await page.addInitScript(
    ({ key, userId }) => {
      if (window.localStorage.getItem(key) !== null) return;
      window.localStorage.setItem(
        key,
        JSON.stringify({
          accessToken: "remote-test-token",
          refreshToken: "remote-test-refresh",
          expiresAt: Date.now() + 3_600_000,
          user: { id: userId, email: "person@example.invalid" },
        }),
      );
    },
    { key: AUTH_SESSION_KEY, userId: USER_ID },
  );
}

/** Mocks the data and auth endpoints. `healthy` = empty pull and accepted pushes; otherwise every call fails. */
async function mockSupabase(page: Page, healthy: boolean) {
  const calls: string[] = [];
  const answer = async (route: Route) => {
    const request = route.request();
    calls.push(`${request.method()} ${new URL(request.url()).pathname}`);
    if (!healthy) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "temporarily unavailable" }) });
    if (request.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    return route.fulfill({ status: 201, contentType: "application/json", body: "[]" });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
  return calls;
}

const supabaseRequests = (page: Page) => {
  const seen: string[] = [];
  const onRequest = (request: Request) => {
    if (/\/rest\/v1\/|\/auth\/v1\//.test(request.url())) seen.push(`${request.method()} ${request.url()}`);
  };
  page.on("request", onRequest);
  return seen;
};

async function openYou(page: Page) {
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  await expect(page.locator(".desktop-you-cards")).toBeVisible();
}

test("guest: rail and You page show local-only copy and no sync controls, and make no Supabase request", async ({ page }) => {
  await seedReturningPerson(page);
  const requests = supabaseRequests(page);
  await page.setViewportSize(WIDE);
  await page.goto("/");
  const rail = page.locator(".desktop-rail .sync-status-rail");
  await expect(rail).toContainText("Stored in this browser only");
  await expect(rail).not.toContainText("Synced");

  await openYou(page);
  await expect(page.locator(".desktop-you-cards")).toContainText("Sign in to sync your diary to your account.");
  await expect(page.getByRole("button", { name: "Sync now" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await expect(page.locator(".desktop-you-cards")).not.toContainText("Synced to your account");

  const r = await new AxeBuilder({ page }).include(".desktop-rail").include(".desktop-you-cards").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  expect(requests).toEqual([]);
});

test("signed in and synced: the rail and You page say Synced with the time, and there is no Sync now (1440)", async ({ page }) => {
  await mockSupabase(page, true);
  await seedSignedIn(page);
  await page.setViewportSize(WIDE);
  await page.goto("/");
  const rail = page.locator(".desktop-rail .sync-status-rail");
  await expect(rail).toHaveAttribute("data-sync-state", "synced", { timeout: 20_000 });
  // Routine sync is silent in the rail (owner, 2026-12-14): no "Synced · time" line, only the live region.
  await expect(rail).toHaveAttribute("data-sync-quiet", "true");
  await expect(rail).not.toContainText("Synced");

  await openYou(page);
  const panel = page.locator(".desktop-you-cards .sync-status");
  await expect(panel).toContainText("Synced to your account");
  await expect(page.getByRole("button", { name: "Sync now" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await expect(panel.getByRole("button")).toHaveCount(0);

  const r = await new AxeBuilder({ page }).include(".desktop-rail").include(".desktop-you-cards").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
});

test("signed in and synced: the You page panel shows Synced at tablet width (768)", async ({ page }) => {
  await mockSupabase(page, true);
  await seedSignedIn(page);
  await page.setViewportSize(TABLET);
  await page.goto("/");
  await openYou(page);
  await expect(page.locator(".desktop-you-cards .sync-status")).toHaveAttribute("data-sync-state", "synced", { timeout: 20_000 });
  await expect(page.locator(".desktop-you-cards .sync-status")).toContainText("Synced to your account");
  await expect(page.getByRole("button", { name: "Sync now" })).toHaveCount(0);

  const r = await new AxeBuilder({ page }).include(".desktop-rail").include(".desktop-you-cards").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
});

test("signed in with the server failing: \"Couldn't sync · trying again\" with no button, then it recovers by itself when the server does (1440 and 768)", async ({ page }) => {
  for (const viewport of [WIDE, TABLET]) {
    await mockSupabase(page, false);
    await seedSignedIn(page);
    await page.setViewportSize(viewport);
    await page.goto("/");
    await openYou(page);
    const panel = page.locator(".desktop-you-cards .sync-status");
    await expect(panel).toHaveAttribute("data-sync-state", "error", { timeout: 20_000 });
    await expect(panel).toContainText(/Couldn't sync · trying again \(\d of 5\)/);
    await expect(panel).not.toContainText("temporarily unavailable");
    // Nothing to tap: the change is already saved on the device and the automatic re-sync (5, 10, 20, 40, 80 s) tries again.
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sync now" })).toHaveCount(0);
    await expect(panel.getByRole("button")).toHaveCount(0);
    if (viewport === WIDE) {
      await expect(page.locator(".desktop-rail .sync-status-rail")).toHaveAttribute("data-sync-state", "error");
      await expect(page.locator(".desktop-rail .sync-status-rail")).toContainText(/Couldn't sync · trying again/);
      await expect(page.locator(".desktop-rail .sync-status-rail")).not.toContainText(/open You to retry|Retry/);
    }
    await page.unroute("**/rest/v1/**");
    await page.unroute("**/auth/v1/**");
    await mockSupabase(page, true); // the server is back: nobody taps anything
    await expect(panel).toHaveAttribute("data-sync-state", "synced", { timeout: 25_000 });
  }
});

test("the spinning glyph stops under reduced motion", async ({ page }) => {
  await seedReturningPerson(page);
  await page.setViewportSize(WIDE);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const animation = await page.evaluate(() => {
    const el = document.createElement("span");
    el.className = "sync-status-glyph sync-status-glyph--spin";
    document.body.appendChild(el);
    const name = getComputedStyle(el).animationName;
    el.remove();
    return name;
  });
  expect(animation).toBe("none");
});
