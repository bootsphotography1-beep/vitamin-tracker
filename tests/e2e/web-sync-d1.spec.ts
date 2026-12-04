import { expect as baseExpect, test, type Page, type Request, type Route } from "@playwright/test";

/* M2-D1 · sign-in = backed up, with no toggle. Mocked Supabase only (page.route on /rest/v1 and /auth/v1); the
 * session is a seeded local token, so there is no real network and no real account.
 *
 *  - More page, 402×874: the signed-out Sign in row and the signed-in Account row say only what is true
 *    (screenshots → test-results/web-m2/review/D1-account-row-*.png).
 *  - A signed-in account backs up the goals profile to `account_documents`; with that table absent (migration
 *    held) the diary status stays "Synced". */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(120_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const PHONE = { width: 402, height: 874 };
const REVIEW = "test-results/web-m2/review";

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
    window.localStorage.setItem(
      "bloom:nutrition-profile:v1",
      JSON.stringify({ version: 1, sex: "female", age: 34, heightCm: 168, weightKg: 62, activity: "moderate", goal: "maintain" }),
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

/** `documentsTable: false` answers account_documents like PostgREST does for a missing table (404 / PGRST205). */
async function mockSupabase(page: Page, opts: { documentsTable: boolean }) {
  const documents: Array<{ method: string; body: unknown }> = [];
  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("/account_documents")) {
      documents.push({ method: request.method(), body: request.postData() ? JSON.parse(request.postData()!) : null });
      if (!opts.documentsTable) {
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "PGRST205", message: "Could not find the table" }) });
      }
    }
    if (request.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    const body = request.postData() ? JSON.parse(request.postData()!) : {};
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify([body]) });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
  return documents;
}

async function openMore(page: Page) {
  await page.getByTestId("header-profile-avatar").click();
  await expect(page.getByRole("heading", { name: "More", level: 1 })).toBeAttached();
}

const supabaseRequests = (page: Page) => {
  const seen: string[] = [];
  page.on("request", (request: Request) => {
    if (/\/rest\/v1\/|\/auth\/v1\//.test(request.url())) seen.push(`${request.method()} ${request.url()}`);
  });
  return seen;
};

test("signed out: the Sign in row invites a backup, truthfully, and nothing touches the network (402 light)", async ({ page }) => {
  await seedReturningPerson(page);
  const requests = supabaseRequests(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await openMore(page);

  const row = page.getByRole("button", { name: "Sign in, Sign in", exact: false });
  await expect(row).toContainText("Sign in to back up your diary");
  await expect(page.getByText("Optional · back up or sign in anytime")).toHaveCount(0);
  await expect(page.getByText("anytime", { exact: false })).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await page.locator(".mike-more-list-card").last().screenshot({ path: `${REVIEW}/D1-account-row-signed-out-402-light-after.png` });
  expect(requests).toEqual([]);
});

test("signed in: the Account row shows the live backup status; the goals profile is backed up with no toggle (402 light)", async ({ page }) => {
  const documents = await mockSupabase(page, { documentsTable: true });
  await seedSignedIn(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(PHONE);
  await page.goto("/");
  // R5-D1LEGACY: the goals profile on the device was made before this account signed in: it is guest data, and goes up only
  // once the person says Add to "Add this browser's diary to your account?".
  await page.getByTestId("adopt-add").click();
  await openMore(page);

  const account = page.getByRole("button", { name: "Account, Open account" });
  await expect(account).toContainText("person@example.invalid");
  await expect(account).toContainText(/Synced · \d{1,2}:\d{2}\s?[AP]M/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Sign in, Sign in", exact: false })).toHaveCount(0);
  await account.scrollIntoViewIfNeeded();
  await page.locator(".mike-more-list-card").last().screenshot({ path: `${REVIEW}/D1-account-row-signed-in-402-light-after.png` });

  // The goals profile reached the account, on its own.
  await expect.poll(() => documents.filter((d) => d.method === "POST").length).toBeGreaterThan(0);
  const pushed = documents.find((d) => d.method === "POST")!.body as { doc_key: string; body: { value: Record<string, unknown> } };
  expect(pushed.doc_key).toBeTruthy();
  const keys = documents.filter((d) => d.method === "POST").map((d) => (d.body as { doc_key: string }).doc_key);
  expect(keys).toContain("nutrition_profile");
});

test("signed in, documents table not applied yet: the diary syncs (no error) and the row says goals & recipes are on this device only", async ({ page }) => {
  await mockSupabase(page, { documentsTable: false });
  await seedSignedIn(page);
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await page.getByTestId("adopt-add").click(); // the guest goals profile is the account's only after Add (R5-D1LEGACY)
  await openMore(page);
  const account = page.getByRole("button", { name: "Account, Open account" });
  await expect(account).toContainText(/Diary synced · \d{1,2}:\d{2}\s?[AP]M · goals & recipes on this device only/, { timeout: 20_000 });
  await expect(account).not.toContainText("error");
});
