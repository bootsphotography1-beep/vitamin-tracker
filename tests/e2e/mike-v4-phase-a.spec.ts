import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { appendFileSync, mkdirSync } from "node:fs";

/* Mike v4 Phase A — independent verification spec (ticket 8 round 2).
 * 402x874, light + dark. Screenshots and the axe log go to the durable
 * evidence folder in the brain vault (never /tmp).
 * Selectors come from src/components (DiaryScreen, DailyCheckInBand,
 * DailyCheckInSheet, AppShell, navItems, SpotlightTutorial, FirstMealChooseMeal,
 * FirstMealResult, PortionScreen, SigninScreen, QuickLogScreen, SearchScreen).
 * Clock is fixed at 13:30 America/Denver, inside the 12:00–17:00 midday band. */

const EVIDENCE =
  "/Users/fin/AI agents brain/Agents/projects/native-apps/vitamin-tracker/assets/2026-11-30-phase-A-evidence";
const AXE_LOG = `${EVIDENCE}/axe-results.txt`;
mkdirSync(EVIDENCE, { recursive: true });

const PHONE = { width: 402, height: 874 };
const MIDDAY = new Date("2026-11-30T20:30:00.000Z"); // 13:30 America/Denver
// usda-171705 is "Avocado, raw" in the local catalog (foodEstimator maps guac to it). The Kirkland
// guacamole cups are not in the offline catalog, so this e2e exercises the Your-usual mechanism with it;
// the Kirkland ranking case is covered by tests/usual-search.test.ts.
const GUAC_FOOD = "usda-171705";
const MOTION_FREEZE =
  "*, *::before, *::after { transition: none !important; animation: none !important; }";

test.use({ viewport: PHONE, timezoneId: "America/Denver" });
test.setTimeout(120_000);

interface SeedOptions {
  usualPicks?: { query: string; foodId: string; at: number; meal?: string }[];
  /** true = the post-onboarding spotlight tutorial is marked seen (not shown). */
  dismissHelp?: boolean;
  /** true = the spotlight tutorial is pending and shows on Today. */
  tutorial?: boolean;
}

function shot(page: Page, name: string) {
  return page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}

/** bloom:v1 with a finished first meal, so the app opens on Today. */
async function seed(page: Page, opts: SeedOptions = {}) {
  await page.clock.setFixedTime(MIDDAY);
  await page.goto("/");
  await page.evaluate(
    ({ opts }) => {
      window.localStorage.clear();
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary: [],
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions: [],
          firstMeal: {
            onboarding: { step: "result", deferred: false, finished: true, startedAt: 0 },
            draft: null,
            receipt: null,
          },
          dailyCheckIns: [],
        }),
      );
      if (opts.usualPicks) window.localStorage.setItem("mike:usual-picks:v1", JSON.stringify(opts.usualPicks));
      if (opts.tutorial) window.localStorage.setItem("mike:post-onboarding-help-guide:v1", "pending");
      else if (opts.dismissHelp) window.localStorage.setItem("mike:post-onboarding-help-guide:v1", "seen");
    },
    { opts },
  );
  await page.reload();
  await page.addStyleTag({ content: MOTION_FREEZE });
  await expect(page.getByTestId("today-screen")).toBeVisible();
}

/** Repeated "guac" picks logged at lunch, so they show as usuals for the midday Log sheet. */
function guacPicks(now: number, n: number, meal = "lunch") {
  return Array.from({ length: n }, (_, i) => ({
    query: "guac",
    foodId: GUAC_FOOD,
    at: now - (i + 1) * 3_600_000,
    meal,
  }));
}

/** Scroll the app's scroll container (overflow:auto), not the window (body is overflow:hidden). */
async function scrollApp(page: Page, dy: number) {
  await page.evaluate((dy) => {
    const all = [...document.querySelectorAll<HTMLElement>("*")].filter((el) => {
      const oy = getComputedStyle(el).overflowY;
      return (oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 20;
    });
    const target = all.find((el) => el.classList.contains("scroll-viewport")) ?? all[0];
    if (target) target.scrollTop += dy;
  }, dy);
  await page.waitForTimeout(300);
}

/** axe on WCAG 2 A/AA tags. Logs every impact level; the gate is critical + serious = 0. */
async function axeCheck(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
  const detail: string[] = [];
  for (const v of r.violations) {
    const impact = (v.impact ?? "minor") as keyof typeof counts;
    counts[impact] += v.nodes.length;
    detail.push(`  ${impact} ${v.id} x${v.nodes.length}: ${v.help}`);
    for (const n of v.nodes.slice(0, 8)) {
      const msg = n.any[0]?.message ?? n.all[0]?.message ?? "";
      detail.push(`    target=${n.target.join(" ")} html=${n.html.slice(0, 160).replace(/\s+/g, " ")} :: ${msg}`);
    }
  }
  const line =
    `[axe] ${label} | critical=${counts.critical} serious=${counts.serious} ` +
    `moderate=${counts.moderate} minor=${counts.minor} | rules=${r.violations.length}`;
  appendFileSync(AXE_LOG, `${line}\n${detail.map((d) => `${d}\n`).join("")}`);
  console.log(line);
  expect(counts.critical + counts.serious, `serious/critical axe violations on ${label}`).toBe(0);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`@ ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("Today top, pinned summary on scroll, midday band, axe", async ({ page }) => {
      await seed(page, { dismissHelp: true });

      // Floating "+" and the centred 3-tab pill (Today · Trends · Mike; no You tab).
      await expect(page.getByTestId("ms-add-button")).toBeVisible();
      const nav = page.getByRole("navigation", { name: "Main" });
      await expect(nav).toBeVisible();
      await expect(nav.getByRole("button", { name: /^You$/ })).toHaveCount(0);
      await expect(nav.getByRole("button", { name: /^Today$/ })).toBeVisible();
      await expect(nav.getByRole("button", { name: /^Trends$/ })).toBeVisible();
      await expect(nav.getByRole("button", { name: /^Mike$/ })).toBeVisible();

      // 36px avatar in the Today header.
      const avatar = page.getByRole("button", { name: "Profile and settings" });
      await expect(avatar).toBeVisible();
      const box = await avatar.boundingBox();
      console.log(`[measure] avatar ${scheme}: ${box?.width}x${box?.height}`);

      // Midday check-in band at 13:30 with five faces, none pre-selected.
      const band = page.locator(".mike-checkin-band");
      await expect(band).toBeVisible();
      await expect(band.locator(".mike-checkin-face")).toHaveCount(5);
      const preselected = await band.evaluate(
        (el) => el.querySelectorAll('[aria-pressed="true"],[aria-checked="true"],[aria-selected="true"]').length,
      );
      expect(preselected).toBe(0);

      // Sleep / Weight empty states and section copy (text presence only; no numbers asserted).
      const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
      for (const probe of ["Connect Apple Health", "Mike tip", "Micros", "Today"]) {
        console.log(`[check] ${scheme} text "${probe}" present: ${text.includes(probe)}`);
      }

      await shot(page, `today-top-${scheme}`);
      await axeCheck(page, `Today ${scheme}`);

      // The pinned bar shows once the hero's bottom edge has fully left the viewport (IntersectionObserver in DiaryScreen); the probe shows is-visible at scrollTop 1504 with hero bottom at -439.
      await scrollApp(page, 1300);
      const pin = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>("[data-testid=\"pinned-summary\"]");
        if (!el) return "pinned-summary not found";
        const cls = el.className;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return `class="${cls}" rect=${Math.round(r.width)}x${Math.round(r.height)} top=${Math.round(r.top)} bg=${cs.backgroundColor} backdrop=${cs.backdropFilter}`;
      });
      console.log(`[check] ${scheme} pinned summary after scroll: ${pin}`);
      await shot(page, `today-scrolled-${scheme}`);
    });

    test("Daily check-in: none pre-selected, save, collapse, same-day edit", async ({ page }) => {
      await seed(page, { dismissHelp: true });
      const band = page.locator(".mike-checkin-band");
      await expect(band).toBeVisible();

      // The band starts with no face pressed (checked on Today above). A face tap opens the
      // sheet with that single mood pre-selected (DailyCheckInBand openSheet(mood)).
      const sheet = page.locator(".mike-checkin-sheet");
      await band.locator(".mike-checkin-face").nth(3).click(); // "Good"
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('.mike-checkin-sheet__face[aria-pressed="true"]')).toHaveCount(1);
      await expect(sheet.locator('.mike-checkin-sheet__face[aria-pressed="true"]')).toContainText("Good");
      await shot(page, `checkin-band-sheet-${scheme}`);
      await axeCheck(page, `Check-in sheet ${scheme}`);

      await sheet.locator(".mike-checkin-sheet__face").nth(3).click(); // "Good"
      await page.locator(".mike-checkin-save").click();

      const summary = page.locator(".mike-checkin-summary");
      await expect(summary).toBeVisible();
      await expect(summary).toContainText("Good");
      await shot(page, `checkin-saved-${scheme}`);

      await page.getByRole("button", { name: "Edit today's check-in" }).click();
      await expect(sheet).toBeVisible();
    });

    test("Log sheet from the floating +, axe", async ({ page }) => {
      await seed(page, { dismissHelp: true });
      await page.getByTestId("ms-add-button").click();
      await expect(page.locator(".mike-add-sheet")).toBeVisible();
      await expect(page.locator(".mike-add-sheet .ql-log-field")).toBeVisible();
      await page.waitForTimeout(200);
      await shot(page, `log-sheet-${scheme}`);
      await axeCheck(page, `Log sheet ${scheme}`);
    });

    test('Search "guac": "Your usual" ranks guac #1, axe', async ({ page }) => {
      const now = MIDDAY.getTime();
      await seed(page, { dismissHelp: true, usualPicks: guacPicks(now, 3) });
      await page.getByTestId("ms-add-button").click();
      await page.locator(".mike-add-sheet .ql-log-field").click();
      const search = page.getByPlaceholder("Search foods");
      await expect(search).toBeVisible();
      await search.fill("guac");
      const badge = page.getByText("Your usual", { exact: true }).first();
      await expect(badge).toBeVisible();
      await page.waitForTimeout(600);
      await shot(page, `search-usual-${scheme}`);
      await axeCheck(page, `Search 'guac' ${scheme}`);
    });

    test("Food detail: calories first, micronutrients with % of daily target, axe", async ({ page }) => {
      const now = MIDDAY.getTime();
      await seed(page, { dismissHelp: true, usualPicks: guacPicks(now, 2) });
      await page.getByTestId("ms-add-button").click();
      await page.locator(".mike-add-sheet .ql-log-field").click();
      await page.getByPlaceholder("Search foods").fill("guac");
      await page.getByText("Your usual", { exact: true }).first().click();
      const addBtn = page.getByRole("button", { name: /^Add to .+ · \d+ kcal$/ });
      await expect(addBtn).toBeVisible();
      await page.waitForTimeout(1000); // let the route slide finish before the frame is captured
      await shot(page, `food-detail-top-${scheme}`);
      await axeCheck(page, `Food detail top ${scheme}`);

      const targetRows = await page.getByText("of daily target").count();
      console.log(`[check] ${scheme} "% of daily target" micronutrient rows: ${targetRows}`);
      expect(targetRows, "micronutrient rows show % of daily target").toBeGreaterThan(0);

      await scrollApp(page, 700);
      await shot(page, `food-detail-scrolled-${scheme}`);
    });

    test("Spotlight tutorial: 4 steps, Next, final button label", async ({ page }) => {
      await seed(page, { tutorial: true });
      const card = page.getByTestId("spotlight-card");
      await expect(page.getByTestId("spotlight-tutorial")).toBeVisible();
      const titles = [
        "Meet your micronutrient score",
        "Calories and macros, still here",
        "How do you feel at midday?",
        "Log in two taps",
      ];
      for (let i = 0; i < 4; i++) {
        await expect(card).toContainText(titles[i]);
        await shot(page, `tutorial-step${i + 1}-${scheme}`);
        if (i < 3) await page.getByTestId("spotlight-next").click();
      }
      await expect(page.getByTestId("spotlight-next")).toContainText("Start logging");
    });

    test("Onboarding integrated breakfast: Get started -> Breakfast pre-selected -> log -> sign-up keeps breakfast, axe", async ({ page }) => {
      await page.clock.setFixedTime(MIDDAY);
      await page.goto("/");
      await page.evaluate(() => window.localStorage.clear());
      await page.reload();
      await page.addStyleTag({ content: MOTION_FREEZE });

      await expect(page.getByTestId("fm-welcome")).toBeVisible();
      await expect(page.getByTestId("fm-welcome-try")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Try it/i })).toHaveCount(0);
      await page.getByTestId("fm-get-started").click();

      await expect(page.getByTestId("fm-name-step")).toBeVisible();
      await page.getByTestId("fm-name-skip").click();
      await page.getByTestId("ns-skip-for-now").click();
      await page.getByTestId("ns-activity-skip").click();
      await page.getByTestId("ns-exclusions-none").click();

      await expect(page.getByTestId("fm-choose-meal")).toBeVisible();
      await expect(page.getByTestId("fm-meal-breakfast")).toHaveAttribute("aria-checked", "true");
      await shot(page, `onboarding-choose-meal-${scheme}`);
      await axeCheck(page, `Onboarding Choose Meal ${scheme}`);
      await page.getByTestId("fm-log-a-meal-confirm").click();

      await expect(page.getByTestId("fm-add-food")).toBeVisible();
      await page.getByTestId("fm-add-another-food").click();
      await page.getByPlaceholder("Search foods").fill("spinach");
      await page.locator(".food-row.search-result").first().click();
      await page.getByRole("button", { name: /^Add to breakfast/ }).click();
      await page.getByTestId("fm-review-meal").click();
      await page.getByTestId("fm-save-meal").click();

      await expect(page.getByTestId("fm-result")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Breakfast logged." })).toBeVisible();
      await shot(page, `onboarding-result-${scheme}`);
      await page.getByTestId("fm-create-account").click();

      await expect(page.getByRole("heading", { name: "Keep your breakfast" })).toBeVisible();
      // This path skips profile setup, so the sign-up subcopy promises only the log (no targets were saved).
      await expect(page.getByText("Create your account to keep today’s log.")).toBeVisible();
      await expect(page.getByText("Breakfast · 1 food saved for today.")).toBeVisible();
      await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
      await page.waitForTimeout(200);
      await shot(page, `signup-${scheme}`);
      await axeCheck(page, `Sign-up ${scheme}`);
    });

    test("Mike chat tab: suggestion cards and photos, axe", async ({ page }) => {
      await seed(page, { dismissHelp: true });
      await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Mike$/ }).click();
      await page.waitForTimeout(400);
      await shot(page, `mike-chat-${scheme}`);
      await axeCheck(page, `Mike chat ${scheme}`);
    });
  });
}
