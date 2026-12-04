import { expect as baseExpect, test, type Locator, type Page, type Route } from "@playwright/test";

/* Auto-sync, round 2 (owner, 2026-12-04): "8 seconds is ok. Get rid of retry, have auto resync. If it doesn't work, retry 5 times,
 * each at longer intervals. If the 5th times out, tell the user to reload."
 *
 *  A mocked Supabase that answers every call with 503 (page.route only; no real network). The page clock is faked so the 5, 10, 20,
 *  40 and 80 s waits take no real time. Evidence: test-results/auto-sync-r2/*.png
 *
 *    E2E_PORT=5651 E2E_OUTPUT_DIR=test-results/pw-autosync-r2 npx playwright test tests/e2e/web-auto-sync-r2.spec.ts */

const expect = baseExpect.configure({ timeout: 20_000 });
test.setTimeout(120_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const WIDE = { width: 1440, height: 900 };
const TABLET = { width: 768, height: 900 };
const PHONE = { width: 402, height: 874 };
const SHOTS = "test-results/auto-sync-r2";
const STALLED = "Sync stopped. Reload the page to try again.";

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

/** Every data call answers 503 until `heal()`; then it answers like an empty account. */
async function mockServer(page: Page) {
  const state = { healthy: false, requests: 0, sockets: 0 };
  page.on("websocket", (socket) => void (/realtime/.test(socket.url()) && (state.sockets += 1))); // (the dev server's own HMR socket is not Realtime)
  const answer = async (route: Route) => {
    const request = route.request();
    if (!/\/rest\/v1\//.test(request.url())) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    state.requests += 1;
    if (!state.healthy) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "unavailable" }) });
    return route.fulfill({ status: request.method() === "GET" ? 200 : 201, contentType: "application/json", body: "[]" });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
  return state;
}

const rail = (page: Page) => page.locator(".desktop-rail .sync-status-rail");
const notice = (page: Page) => page.getByTestId("sync-stalled-notice");

async function openYou(page: Page) {
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  await expect(page.locator(".desktop-you-cards")).toBeVisible();
}

async function openAccount(page: Page) {
  await page.getByTestId("header-profile-avatar").click();
  await page.getByRole("button", { name: "Open account", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Account & sync" })).toBeVisible();
}

/** Run the waits of the sequence on the faked page clock: 5 s, then 10, 20, 40 and 80, letting each failed answer land in between
 *  (the next wait is only scheduled once the attempt's answer is back). Ends when sync has stopped. */
async function runSequence(page: Page, status: Locator, from = 0) {
  const waits = [5_000, 10_000, 20_000, 40_000, 80_000];
  for (const [index, wait] of waits.entries()) {
    if (index < from) continue;
    await page.clock.runFor(wait);
    await expect(status).toContainText(index === waits.length - 1 ? STALLED : `(${index + 2} of 5)`);
  }
}

async function noRetryButton(page: Page) {
  await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /sync now/i })).toHaveCount(0);
  await expect(page.getByText("open You to retry")).toHaveCount(0);
}

test("1440 light: a failing server reads \"Couldn't sync · trying again (n of 5)\", never a Retry button; the You card too", async ({ page }) => {
  const server = await mockServer(page);
  await seedSignedIn(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.install({ time: new Date() });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await expect(rail(page)).toContainText("Couldn't sync · trying again (1 of 5)");
  await expect(rail(page)).toHaveAttribute("data-sync-state", "error");
  await noRetryButton(page);

  await page.clock.runFor(5_000); // attempt 1 fails
  await expect(rail(page)).toContainText("Couldn't sync · trying again (2 of 5)");
  await noRetryButton(page);
  await page.screenshot({ path: `${SHOTS}/retrying-rail-1440-light.png` });

  await openYou(page);
  const panel = page.locator(".desktop-you-cards .sync-status");
  await expect(panel).toContainText(/Couldn't sync · trying again \(\d of 5\)/);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await page.locator(".desktop-you-card", { has: page.getByRole("heading", { name: "Cloud sync" }) }).screenshot({ path: `${SHOTS}/retrying-you-card-1440-light.png` });
  expect(server.sockets).toBe(0); // no Realtime socket: the 8 s poll is the mechanism
});

test("1440 light: the fifth failed attempt stops sync: status line + one dismissible notice, no restart", async ({ page }) => {
  const server = await mockServer(page);
  await seedSignedIn(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.install({ time: new Date() });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await expect(rail(page)).toContainText("trying again (1 of 5)");

  await runSequence(page, rail(page));
  await expect(rail(page)).toContainText(STALLED);
  await expect(notice(page)).toHaveCount(1);
  await expect(notice(page)).toContainText(STALLED);
  await expect(notice(page).getByRole("button")).toHaveCount(1); // Dismiss only
  await expect(notice(page).getByRole("button", { name: "Dismiss" })).toBeVisible();
  await noRetryButton(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/stalled-notice-1440-light.png` });

  await openYou(page);
  await expect(page.locator(".desktop-you-cards .sync-status")).toContainText(STALLED);
  await expect(notice(page)).toHaveCount(1); // shown once, still the one

  const requests = server.requests;
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  await page.clock.runFor(10 * 60_000);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  await page.clock.runFor(60_000);
  expect(server.requests).toBe(requests); // dismissing did not restart sync, and the poll stays stopped
  await expect(notice(page)).toHaveCount(0); // it does not come back
  await expect(rail(page)).toContainText(STALLED);
  expect(server.sockets).toBe(0);
});

test("402 light: Account & sync shows the retrying status, then the stopped copy and the notice over the screen", async ({ page }) => {
  const server = await mockServer(page);
  await seedSignedIn(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.install({ time: new Date() });
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await openAccount(page);
  const panel = page.getByTestId("account-signed-in").locator(".sync-status");
  await expect(panel).toContainText(/Couldn't sync · trying again \(\d of 5\)/);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await noRetryButton(page);
  await page.clock.runFor(5_000);
  await expect(panel).toContainText("Couldn't sync · trying again (2 of 5)");
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/retrying-account-402-light.png` });

  await runSequence(page, panel, 1);
  await expect(notice(page)).toHaveCount(1);
  await expect(notice(page)).toContainText(STALLED);
  await expect(notice(page).getByRole("button")).toHaveCount(1);
  const box = await notice(page).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
  // At the bottom above the dock, like the app's toasts: never over the header's Profile and streak buttons.
  expect(box!.y, "in the lower half, clear of the header").toBeGreaterThan(PHONE.height / 2);
  expect(box!.y + box!.height, "above the dock").toBeLessThanOrEqual(PHONE.height - 100);
  await noRetryButton(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/stalled-notice-402-light.png` });

  const requests = server.requests;
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  await page.clock.runFor(5 * 60_000);
  expect(server.requests).toBe(requests);
  expect(server.sockets).toBe(0);
});

test("768: the You page shows the retrying status and, after the fifth failure, the stopped copy", async ({ page }) => {
  await mockServer(page);
  await seedSignedIn(page);
  await page.clock.install({ time: new Date() });
  await page.setViewportSize(TABLET);
  await page.goto("/");
  await openYou(page);
  const panel = page.locator(".desktop-you-cards .sync-status");
  await expect(panel).toContainText(/Couldn't sync · trying again \(\d of 5\)/);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await runSequence(page, panel);
  await expect(notice(page)).toHaveCount(1);
  await noRetryButton(page);
});

test("the server comes back mid-sequence: back to \"Synced · time\" and the sequence is forgotten", async ({ page }) => {
  const server = await mockServer(page);
  await seedSignedIn(page);
  await page.clock.install({ time: new Date() });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await expect(rail(page)).toContainText("trying again (1 of 5)");
  server.healthy = true;
  await page.clock.runFor(5_000);
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
  await expect(rail(page)).toContainText(/Synced · \d{1,2}:\d{2}\s?[AP]M/);
  await expect(notice(page)).toHaveCount(0);
});

test("offline is not a failure: \"Offline · changes saved on this device\", no attempts, and it syncs the moment it is back", async ({ page, context }) => {
  const server = await mockServer(page);
  server.healthy = true;
  await seedSignedIn(page);
  await page.clock.install({ time: new Date() });
  await page.setViewportSize(WIDE);
  await page.goto("/");
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
  await context.setOffline(true);
  await expect(rail(page)).toContainText("Offline · changes saved on this device");
  const requests = server.requests;
  await page.clock.runFor(10 * 60_000);
  expect(server.requests).toBe(requests); // no poll, no attempts while offline
  await expect(rail(page)).toContainText("Offline · changes saved on this device");
  await context.setOffline(false);
  await expect.poll(() => server.requests).toBeGreaterThan(requests); // the `online` event syncs at once, not at the next 8 s tick
  await expect(rail(page)).toHaveAttribute("data-sync-state", "synced");
});
