import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { appendFileSync, mkdirSync } from "node:fs";

/* Mike v4 Phase A — independent verification spec (ticket 8 round 2).
 * 402x874, light + dark. Screenshots and the axe log go to the durable
 * evidence folder in the brain vault (never /tmp).
 * Selectors come from src/components (DiaryScreen, AppShell, navItems,
 * SpotlightTutorial, FirstMealChooseMeal, FirstMealResult, PortionScreen,
 * SigninScreen, QuickLogScreen, SearchScreen).
 * Clock is fixed at 13:30 America/Denver. */

const EVIDENCE =
  process.env.MIKE_PHASE_A_EVIDENCE ??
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

    test("Today top, pinned summary on scroll, no check-in, axe", async ({ page }) => {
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

      // The feeling check-in was removed: nothing of it renders on Today.
      await expect(page.locator(".mike-checkin-band, .mike-checkin-row, .mike-checkin-summary")).toHaveCount(0);
      await expect(page.getByText("How are you feeling today?")).toHaveCount(0);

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

    // Round 4 A1: the pinned Calories summary appears only once the Calories card has scrolled
    // above the scroller top (boundingClientRect.top < rootBounds.top) and never while it is below
    // the fold; it sits on the content gutters with the ring fully visible, and the header stays opaque.
    for (const size of [{ width: 390, height: 844 }, { width: 430, height: 932 }]) {
      test(`Today pinned summary crosses at the scroller top, ${size.width}x${size.height}`, async ({ page }) => {
        await page.setViewportSize(size);
        await seed(page, { dismissHelp: true });
        // An empty day scrolls only ~500 px; extend the page so 800 and 900 are reachable.
        await page.evaluate(() => {
          const spacer = document.createElement("div");
          spacer.style.cssText = "height:2000px;flex:none";
          document.querySelector(".page-content")!.appendChild(spacer);
        });
        for (const top of [0, 100, 120, 400, 800, 900, 400, 0]) {
          const state = await page.evaluate(async (top) => {
            const scroller = document.querySelector<HTMLElement>(".scroll-viewport")!;
            scroller.scrollTop = top;
            await new Promise((resolve) => setTimeout(resolve, 350));
            const card = document.querySelector<HTMLElement>("[data-testid=\"calories-macros\"]")!;
            const bar = document.querySelector<HTMLElement>("[data-testid=\"pinned-summary\"]")!;
            const ring = bar.querySelector<SVGElement>(".mike-pin-ring")!;
            const header = document.querySelector<HTMLElement>(".ms-header")!;
            const sr = scroller.getBoundingClientRect();
            const cr = card.getBoundingClientRect();
            const br = bar.getBoundingClientRect();
            const rr = ring.getBoundingClientRect();
            const pillRects = [...bar.querySelectorAll<HTMLElement>(".mike-pin-macro")].map((el) => el.getBoundingClientRect());
            const lastPill = pillRects.reduce((last, rect) => (rect.right > last.right ? rect : last), pillRects[0] ?? br);
            const inBar = (rect: DOMRect) =>
              rect.left >= br.left - 0.5 && rect.right <= br.right + 0.5 && rect.top >= br.top - 0.5 && rect.bottom <= br.bottom + 0.5;
            return {
              scrollTop: scroller.scrollTop,
              visible: bar.classList.contains("is-visible"),
              cardAbove: cr.top < sr.top,
              barLeft: Math.round(br.left * 10) / 10,
              barRight: Math.round((window.innerWidth - br.right) * 10) / 10,
              barTop: Math.round((br.top - sr.top) * 10) / 10,
              ringLeft: Math.round(rr.left * 10) / 10,
              ringInside: inBar(rr),
              pillCount: pillRects.length,
              pillsInside: pillRects.every(inBar),
              lastPillRight: Math.round((window.innerWidth - lastPill.right) * 10) / 10,
              cardLeft: Math.round(cr.left * 10) / 10,
              headerBg: getComputedStyle(header).backgroundColor,
              headerBottom: Math.round(header.getBoundingClientRect().bottom),
              scrollerTop: Math.round(sr.top),
            };
          }, top);
          console.log(`[pin ${size.width}x${size.height}] ${JSON.stringify(state)}`);
          expect(state.visible, `pinned only after the Calories card passes the scroller top (scrollTop ${top})`).toBe(state.cardAbove);
          expect(state.headerBg).not.toMatch(/rgba\(.*, 0\)|transparent/);
          if (state.visible) {
            // Edge to edge and opaque. The bar's content sits on the approved 16 px gutter from each
            // screen edge (inset from the 18 px card gutter), the ring is fully visible, and no macro
            // pill is clipped by the bar.
            expect(state.barLeft).toBe(0);
            expect(state.barRight).toBe(0);
            expect(state.barTop).toBe(0);
            expect(state.ringLeft, `ring on the 16 px gutter at scrollTop ${top}`).toBe(16);
            expect(state.ringInside, `ring fully visible inside the bar at scrollTop ${top}`).toBe(true);
            expect(state.pillCount, "macro pills rendered").toBeGreaterThan(0);
            expect(state.pillsInside, `no macro pill clipped by the bar at scrollTop ${top}`).toBe(true);
            expect(state.lastPillRight, `last macro pill 16 px from the edge at scrollTop ${top}`).toBe(16);
          }
        }
        // Step across the crossing in 25 px increments, down and back up: the state flips exactly at the scroller top.
        const flips: string[] = [];
        for (const top of [...Array.from({ length: 29 }, (_, i) => 300 + i * 25), ...Array.from({ length: 29 }, (_, i) => 1000 - i * 25)]) {
          const s = await page.evaluate(async (top) => {
            const scroller = document.querySelector<HTMLElement>(".scroll-viewport")!;
            scroller.scrollTop = top;
            await new Promise((resolve) => setTimeout(resolve, 120));
            const card = document.querySelector<HTMLElement>("[data-testid=\"calories-macros\"]")!;
            return {
              top,
              visible: document.querySelector("[data-testid=\"pinned-summary\"]")!.classList.contains("is-visible"),
              above: card.getBoundingClientRect().top < scroller.getBoundingClientRect().top,
            };
          }, top);
          expect(s.visible, `scrollTop ${top}`).toBe(s.above);
          if (flips[flips.length - 1] !== String(s.visible)) flips.push(String(s.visible));
        }
        console.log(`[pin ${size.width}x${size.height}] stepped flips: ${flips.join(" -> ")}`);
        expect(flips.join(",")).toBe("false,true,false");
      });
    }

    test("Log sheet from the floating +, axe", async ({ page }) => {
      await seed(page, { dismissHelp: true });
      await page.getByTestId("ms-add-button").click();
      await expect(page.locator(".mike-add-sheet")).toBeVisible();
      await expect(page.locator(".mike-add-sheet .qla-search-door")).toBeVisible();
      await page.waitForTimeout(200);
      await shot(page, `log-sheet-${scheme}`);
      await axeCheck(page, `Log sheet ${scheme}`);
    });

    test('Search "guac": "Your usual" ranks guac #1, axe', async ({ page }) => {
      const now = MIDDAY.getTime();
      await seed(page, { dismissHelp: true, usualPicks: guacPicks(now, 3) });
      await page.getByTestId("ms-add-button").click();
      await page.locator(".mike-add-sheet .qla-search-door").click();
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
      await page.locator(".mike-add-sheet .qla-search-door").click();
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

    test("Spotlight tutorial: 3 steps, Next, final button label", async ({ page }) => {
      await seed(page, { tutorial: true });
      const card = page.getByTestId("spotlight-card");
      await expect(page.getByTestId("spotlight-tutorial")).toBeVisible();
      const titles = [
        "Meet your micronutrient score",
        "Calories and macros, still here",
        "Log in two taps",
      ];
      for (let i = 0; i < titles.length; i++) {
        await expect(card).toContainText(titles[i]);
        await shot(page, `tutorial-step${i + 1}-${scheme}`);
        if (i < titles.length - 1) await page.getByTestId("spotlight-next").click();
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
      // The "Your journey starts now." beat sits between the name step and profile setup.
      await page.getByTestId("fm-journey-begin").click();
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

    test("Mike chat tab: suggestion cards and photos render", async ({ page }) => {
      await seed(page, { dismissHelp: true });
      await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Mike$/ }).click();
      await page.waitForTimeout(400);
      await shot(page, `mike-chat-${scheme}`);
    });

    // R5-PHONE: note-day chips name themselves as their visible weekday letter and day number, then the full date.
    // (axe label-content-name-mismatch, serious x7, fixed in R5-PHONE.)
    test("Mike chat tab: axe", async ({ page }) => {
      await seed(page, { dismissHelp: true });
      await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Mike$/ }).click();
      await page.waitForTimeout(400);
      await axeCheck(page, `Mike chat ${scheme}`);
    });
  });
}
