import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Page, type Route } from "@playwright/test";

/* M2-D2-RETEST · the in-app delete sheet in a real browser (web build), with the network mocked: /auth/v1 answers the
 * signed-in user, /rest/v1 is empty, /functions/v1/delete-account answers what each test asks for. No real project,
 * no real account. Covers what the happy-dom suites cannot: the native modal (focus trap, inert page, Escape, focus
 * return) and axe with colour-contrast on, in every state, at 1440 and 402 wide. */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(180_000);

const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const EVIDENCE = "test-results/web-m2";
const AXE_LOG = `${EVIDENCE}/D2RT-axe.json`;
// A fresh evidence log for every run (the states append to it).
try {
  unlinkSync(AXE_LOG);
} catch {
  // none yet
}
const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "402", width: 402, height: 874 },
] as const;

interface Server {
  /** HTTP status for the account's delete call */
  deleteStatus: number;
  /** when set, the delete call waits until `release()` is called (the sheet stays in its working step) */
  hold: boolean;
  release: () => void;
  deleteCalls: number;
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
          JSON.stringify({
            accessToken: "retest-access-token",
            refreshToken: "retest-refresh-token",
            expiresAt: Date.now() + 3_600_000,
            user: { id: userId, email: "person@example.invalid" },
          }),
        );
      }
    },
    { key: AUTH_SESSION_KEY, userId: USER_ID },
  );
}

async function mockBackend(page: Page): Promise<Server> {
  const server: Server = { deleteStatus: 200, hold: false, release: () => {}, deleteCalls: 0 };
  const answer = async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/auth/v1/user")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: USER_ID, email: "person@example.invalid", identities: [] }) });
    }
    if (request.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    return route.fulfill({ status: 201, contentType: "application/json", body: "{}" });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
  await page.route("**/functions/v1/delete-account", async (route) => {
    server.deleteCalls += 1;
    if (server.hold) await new Promise<void>((resolve) => (server.release = resolve));
    if (server.deleteStatus !== 200) {
      return route.fulfill({ status: server.deleteStatus, contentType: "application/json", body: JSON.stringify({ message: "unavailable" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "not_configured" }) });
  });
  return server;
}

async function openDeleteSheet(page: Page) {
  await page.getByTestId("header-profile-avatar").click();
  await page.getByRole("button", { name: "Account, Open account" }).click();
  await page.getByTestId("account-delete").click();
  await expect(page.getByTestId("delete-account-sheet")).toBeVisible();
  await expect(page.getByTestId("delete-account-sheet")).toHaveAttribute("data-step", "confirm");
}

const step = (page: Page) => page.getByTestId("delete-account-sheet").getAttribute("data-step");

async function axeSheet(page: Page, label: string): Promise<number> {
  const results = await new AxeBuilder({ page })
    .include('[data-testid="delete-account-sheet"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = {
    label,
    violations: results.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help })),
    passes: results.passes.length,
  };
  mkdirSync(EVIDENCE, { recursive: true });
  let previous: unknown[] = [];
  try {
    previous = JSON.parse(readFileSync(AXE_LOG, "utf8")) as unknown[];
  } catch {
    previous = [];
  }
  writeFileSync(AXE_LOG, JSON.stringify([...previous, summary], null, 2));
  expect(results.violations, `axe violations in ${label}`).toEqual([]);
  return results.passes.length;
}

for (const viewport of VIEWPORTS) {
  test.describe(`delete sheet · ${viewport.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test("states pass axe (WCAG 2 A/AA, colour contrast on): confirm, final, working, error, done", async ({ page }) => {
      await seedSignedIn(page);
      const server = await mockBackend(page);
      await page.goto("/");
      await openDeleteSheet(page);
      await axeSheet(page, `${viewport.name} confirm`);

      await page.getByTestId("delete-continue").click();
      await expect(page.getByTestId("delete-confirm-input")).toBeFocused();
      await axeSheet(page, `${viewport.name} final`);

      // Working: hold the server's answer so the sheet is still in its working step.
      server.hold = true;
      await page.getByTestId("delete-confirm-input").fill("DELETE");
      await page.getByTestId("delete-submit").click();
      await expect.poll(() => step(page)).toBe("working");
      await axeSheet(page, `${viewport.name} working`);
      server.release();
      await expect.poll(() => step(page), { timeout: 20_000 }).toBe("done");
      await axeSheet(page, `${viewport.name} done`);
      expect(server.deleteCalls).toBe(1);
    });

    test("error state (server unavailable) passes axe and says nothing was deleted", async ({ page }) => {
      await seedSignedIn(page);
      const server = await mockBackend(page);
      server.deleteStatus = 503;
      await page.goto("/");
      await openDeleteSheet(page);
      await page.getByTestId("delete-continue").click();
      await page.getByTestId("delete-confirm-input").fill("DELETE");
      await page.getByTestId("delete-submit").click();
      await expect.poll(() => step(page), { timeout: 20_000 }).toBe("error");
      await axeSheet(page, `${viewport.name} error`);
      await expect(page.getByTestId("delete-account-sheet")).toContainText(/nothing was deleted|nothing was confirmed/i);
    });

    test("focus stays in the sheet: Tab and Shift+Tab reach every control, never the page behind it", async ({ page }) => {
      await seedSignedIn(page);
      await mockBackend(page);
      await page.goto("/");
      await openDeleteSheet(page);
      // Where focus is after each key: inside the sheet, on the browser's own UI (document body in this headless run,
      // the native way a modal hands focus back after its last control), or on a page element behind the sheet (a failure).
      const where = () =>
        page.evaluate(() => {
          const active = document.activeElement;
          if (!active || active === document.body || active === document.documentElement) return "browser";
          const sheet = document.querySelector('[data-testid="delete-account-sheet"]');
          if (sheet && sheet.contains(active)) return `sheet:${active.getAttribute("data-testid") ?? active.tagName}`;
          return `page:${active.tagName}`;
        });
      const seen = new Set<string>();
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press("Tab");
        const at = await where();
        expect(at.startsWith("page:"), `after Tab #${i + 1}`).toBe(false);
        if (at.startsWith("sheet:")) seen.add(at.slice(6));
      }
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press("Shift+Tab");
        const at = await where();
        expect(at.startsWith("page:"), `after Shift+Tab #${i + 1}`).toBe(false);
      }
      expect([...seen].sort()).toEqual(["delete-cancel", "delete-continue", "delete-erase-device", "delete-export-first"].sort());
      // A real modal: the browser's own modal state, so the page behind is inert to keyboard and pointer.
      expect(await page.evaluate(() => document.querySelector('[data-testid="delete-account-sheet"]')?.matches(":modal") ?? false)).toBe(true);
    });

    test("Escape closes the sheet on the first step and is ignored while deleting", async ({ page }) => {
      await seedSignedIn(page);
      const server = await mockBackend(page);
      await page.goto("/");
      await openDeleteSheet(page);
      await expect(page.getByRole("heading", { name: "Delete your account?" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("delete-account-sheet")).toHaveCount(0);

      // While deleting, Escape does nothing.
      await openDeleteSheet(page);
      server.hold = true;
      await page.getByTestId("delete-continue").click();
      await page.getByTestId("delete-confirm-input").fill("DELETE");
      await page.getByTestId("delete-submit").click();
      await expect.poll(() => step(page)).toBe("working");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("delete-account-sheet")).toHaveAttribute("data-step", "working");
      server.release();
      await expect.poll(() => step(page), { timeout: 20_000 }).toBe("done");
      expect(server.deleteCalls).toBe(1);
    });

    // FINDING (medium, focus return) · RETEST: when the sheet closes, focus should go back to the button that opened it
    // (the ARIA dialog pattern and WCAG 2.4.3). Expected: `account-delete` is focused after Escape or Cancel.
    // Actual: focus lands on the document body. Cause, from a trace in Chromium: the sheet's cleanup calls
    // `opener.focus()` while the modal <dialog> is still open, so the page behind is inert and the call is ignored.
    // The dialog is not closed (`dialog.close()`) before focus is restored. A keyboard user loses their place.
    // Happy-dom has no inert semantics, so the unit suites could not see this.
    test("FINDING (medium, fixed in D2-R3) · Escape returns focus to the button that opened the sheet", async ({ page }) => {
      await seedSignedIn(page);
      await mockBackend(page);
      await page.goto("/");
      await openDeleteSheet(page);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("delete-account-sheet")).toHaveCount(0);
      await expect(page.getByTestId("account-delete")).toBeFocused();
    });

    test("FINDING (medium, fixed in D2-R3) · Cancel returns focus to the button that opened the sheet", async ({ page }) => {
      await seedSignedIn(page);
      await mockBackend(page);
      await page.goto("/");
      await openDeleteSheet(page);
      await page.getByTestId("delete-cancel").click();
      await expect(page.getByTestId("delete-account-sheet")).toHaveCount(0);
      await expect(page.getByTestId("account-delete")).toBeFocused();
    });
  });
}
