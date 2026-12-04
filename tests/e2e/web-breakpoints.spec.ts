import { expect, test, type Page } from "@playwright/test";

async function openReturningApp(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1") != null) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }));
  });
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible();
}

test("tablet context drawer is touch and keyboard dismissible", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openReturningApp(page);
  const panel = page.getByRole("complementary", { name: "Today so far" });
  await expect(panel).toBeHidden();
  const toggle = page.getByRole("button", { name: "Today so far" });
  await toggle.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.getByRole("button", { name: "Close Today so far" }).click();
  await expect(panel).toBeHidden();
});

test("screen tree and its search draft survive crossing 1024px", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openReturningApp(page);
  await page.locator(".desktop-rail").getByRole("button", { name: "Add food", exact: true }).click();
  const search = page.getByLabel("Search foods");
  await search.fill("tablet draft");
  await search.evaluate((element) => { (element as HTMLElement).dataset.testIdentity = "before-breakpoint"; });
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(page.getByLabel("Search foods")).toHaveValue("tablet draft");
  await expect(page.getByLabel("Search foods")).toHaveAttribute("data-test-identity", "before-breakpoint");
});

/* L1: 1024 and 1280 read cleanly. Nothing inside a card clips, the You cards and
   the context panel never overlap, and the rail wordmark always shows in full. */

function dayKey(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function openSeeded(page: Page, streak: number, path = "/") {
  const diary = Array.from({ length: streak }, (_, i) => ({
    id: `l1-${i}`,
    date: dayKey(-i),
    foodId: "usda-173904",
    name: "Rolled oats, dry",
    grams: 60,
    meal: "breakfast",
    addedAt: i + 1,
  }));
  await page.addInitScript((seed) => {
    if (localStorage.getItem("bloom:v1") != null) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: seed,
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike:nutrients-familiarity:v1", JSON.stringify({ macros: "basics", micros: "basics" }));
  }, diary);
  await page.goto(path);
  await expect(page.locator(".desktop-rail")).toBeVisible();
  await expect(page.locator(".desktop-main-inner")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** Elements inside main/context whose content is wider than their own box, ignoring
 *  intentional horizontal scrollers (those must be keyboard-focusable). */
async function clippedElements(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const roots = [...document.querySelectorAll<HTMLElement>(".desktop-main, .desktop-panel")]
      .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
    for (const root of roots) {
      for (const el of root.querySelectorAll<HTMLElement>("*")) {
        if (el.closest("svg") || el.closest(".sr-only")) continue;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        if (el.clientWidth <= 1 || el.clientHeight <= 1) continue; // visually hidden (sr-only) text
        if (el.scrollWidth <= el.clientWidth + 1) continue;
        const scroller = style.overflowX === "auto" || style.overflowX === "scroll";
        if (scroller) {
          if (el.tabIndex < 0) out.push(`unfocusable scroller ${el.className}`);
          continue;
        }
        if (style.overflowX === "visible") continue; // not clipped by this element
        out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} scroll ${el.scrollWidth} > client ${el.clientWidth}`);
      }
      // Also: every descendant stays inside its nearest card/main edge.
      const rootBox = root.getBoundingClientRect();
      for (const el of root.querySelectorAll<HTMLElement>("*")) {
        if (el.closest("svg") || el.closest("[hidden]") || el.closest(".sr-only") || el.closest("table")) continue;
        if (el.closest(".desktop-trends-table-wrap")) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) continue;
        if (r.right > rootBox.right + 1 || r.left < rootBox.left - 1) out.push(`outside ${root.className}: ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
      }
    }
    return out;
  });
}

for (const width of [1024, 1280]) {
  for (const path of ["/", "/trends", "/mike", "/you"]) {
    test(`no card content clips at ${width}px on ${path}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openSeeded(page, 15, path);
      await page.waitForTimeout(400);
      expect(await clippedElements(page)).toEqual([]);
      const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(scroll).toBeLessThanOrEqual(0);
    });
  }

  test(`You cards never overlap the context panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openSeeded(page, 15, "/you");
    await expect(page.locator(".desktop-you-card").first()).toBeVisible();
    const boxes = await page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>(".desktop-panel");
      const visible = panel ? getComputedStyle(panel).visibility !== "hidden" && panel.getBoundingClientRect().right <= window.innerWidth + 1 : false;
      const rect = (el: Element) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      return {
        panelVisible: visible,
        panel: panel ? rect(panel) : null,
        cards: [...document.querySelectorAll(".desktop-you-card, .desktop-you-sections")].map(rect),
        context: document.querySelector(".desktop-you-context") ? rect(document.querySelector(".desktop-you-context")!) : null,
      };
    });
    expect(boxes.cards.length).toBeGreaterThan(0);
    if (boxes.panelVisible && boxes.panel) {
      for (const card of boxes.cards) expect(card.right).toBeLessThanOrEqual(boxes.panel.left + 1);
    }
    for (const card of boxes.cards) {
      expect(card.right).toBeLessThanOrEqual(width);
      expect(card.left).toBeGreaterThanOrEqual(0);
    }
    // Data & storage values never wrap per character: the value column is wider than 120px.
    const valueWidths = await page.locator(".desktop-you-facts dd").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
    for (const w of valueWidths) expect(w).toBeGreaterThan(120);
    await expect(page.getByRole("radio", { name: "Light" })).toBeInViewport({ ratio: 1 });
  });

  for (const streak of [15, 999]) {
    test(`rail wordmark shows "ike" in full with a streak of ${streak} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openSeeded(page, streak);
      await expect(page.locator(".desktop-rail .mike-header-stat-btn")).toContainText(String(streak));
      const m = await page.evaluate(() => {
        const rect = (s: string) => { const r = document.querySelector(s)!.getBoundingClientRect(); return { left: r.left, right: r.right }; };
        return {
          brandRow: rect(".desktop-rail > .app-header"),
          brand: rect(".desktop-rail .mike-brand"),
          tail: rect(".desktop-rail .mike-wordmark-tail"),
          tailScroll: (document.querySelector(".desktop-rail .mike-brand") as HTMLElement).scrollWidth - (document.querySelector(".desktop-rail .mike-brand") as HTMLElement).clientWidth,
          stats: rect(".desktop-rail .mike-header-stats"),
        };
      });
      expect(m.tail.left).toBeGreaterThanOrEqual(m.brand.left);
      expect(m.tail.right).toBeLessThanOrEqual(m.brand.right + 0.5);
      expect(m.brand.right).toBeLessThanOrEqual(m.stats.left);
      expect(m.stats.right).toBeLessThanOrEqual(m.brandRow.right + 0.5);
      expect(m.tailScroll).toBeLessThanOrEqual(0);
    });
  }
}

test("1024 drawer opens the context panel and the toggle is reachable by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await openSeeded(page, 15);
  const panel = page.getByRole("complementary", { name: "Today so far" });
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Today so far" }).click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(panel).toBeVisible();
});

/* M2-R5-IPAD: the floating drawer pill ("Today so far" / "This browser") sits on the
 *  content column's left edge: the same x as the first card, at every tablet width
 *  and on every page, including where the column is centred (1100–1279). */
for (const width of [768, 900, 1024, 1100, 1279]) {
  for (const [path, label] of [["/", "Today"], ["/trends", "Trends"], ["/mike", "Mike"], ["/you", "You"]] as const) {
    test(`drawer pill aligns with the content column edge at ${width}px on ${label}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openSeeded(page, 3, path);
      const edge = await page.evaluate(() => {
        const toggle = document.querySelector<HTMLElement>(".tablet-context-toggle")!.getBoundingClientRect();
        const inner = document.querySelector<HTMLElement>(".desktop-main-inner")!;
        const innerBox = inner.getBoundingClientRect();
        const contentLeft = innerBox.left + parseFloat(getComputedStyle(inner).paddingLeft);
        const card = inner.querySelector<HTMLElement>(".dtt-card, .you-nav, [class*='card']");
        return { toggle: toggle.left, contentLeft, card: card ? card.getBoundingClientRect().left : null };
      });
      expect(Math.abs(edge.toggle - edge.contentLeft), `pill ${edge.toggle} vs column ${edge.contentLeft}`).toBeLessThanOrEqual(0.5);
    });
  }
}
