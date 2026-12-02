import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";
import { getTrackingStreaks } from "../../src/lib/trackingStreaks";
import type { MealSlot } from "../../src/lib/nutrition";

/* The two live counters on the Diary home.
 *
 *  The capture goes to its own run directory so a rerun never overwrites
 *  accepted evidence. The expected numbers are read from the SAME pure
 *  algorithm the app uses, with the SAME clock, so this spec checks the
 *  wiring (the diary reaches the counters, the counters reach the screen)
 *  while the algorithm itself is pinned by tests/tracking-streaks.test.ts. */

const VER = runDir("tracking-streaks");

const STORAGE_KEY = "bloom:v1";

interface SeedEntry {
  id: string;
  date: string;
  foodId: string;
  grams: number;
  name: string;
  meal: MealSlot;
  addedAt: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** A local calendar day key, `delta` days from today. */
function localKey(delta = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function entry(id: string, date: string, meal: MealSlot): SeedEntry {
  return { id, date, foodId: "food-apple", grams: 100, name: "Apple", meal, addedAt: 1 };
}

/** Seed the persisted payload before the app boots. The onboarding is
 *  deferred so the Diary is the first thing on screen (the sibling owns the
 *  first-meal flow). */
async function seed(page: Page, diary: SeedEntry[]) {
  await page.addInitScript(
    ([key, payload]) => {
      window.localStorage.setItem(key as string, JSON.stringify(payload));
    },
    [
      STORAGE_KEY,
      {
        version: 1,
        diary,
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: {
          onboarding: { step: "welcome", deferred: true, finished: false, startedAt: 0 },
          draft: null,
          receipt: null,
        },
      },
    ] as const,
  );
}

async function counters(page: Page): Promise<{ days: string; meals: string }> {
  return {
    days: (await page.getByTestId("streak-days").textContent())?.trim() ?? "",
    meals: (await page.getByTestId("streak-meals").textContent())?.trim() ?? "",
  };
}

/** Wait for the entrance animations to finish, so a capture shows the
 *  settled surface and not a half-faded frame. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState !== "running"));
  await page.waitForTimeout(60);
}

test("the zero state on an empty diary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, []);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toHaveText("0");
  await expect(page.getByTestId("streak-meals")).toHaveText("0");
  await expect(page.getByRole("button", { name: "How streaks work" })).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/zero-state-390.png` });
  await page.getByTestId("tracking-streaks").screenshot({ path: `${VER}/zero-streaks-390.png` });
});

test("the counters read the saved diary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const diary = [
    entry("y-b", localKey(-1), "breakfast"),
    entry("y-l", localKey(-1), "lunch"),
    entry("y-d", localKey(-1), "dinner"),
    entry("t-b", localKey(0), "breakfast"),
    entry("t-l", localKey(0), "lunch"),
    entry("t-d", localKey(0), "dinner"),
  ];
  await seed(page, diary);
  await page.goto("/");

  const expected = getTrackingStreaks(
    diary.map((e) => ({ id: e.id, date: e.date, meal: e.meal })),
    new Date(),
  );
  const shown = await counters(page);
  expect(shown.days).toBe(String(expected.days));
  expect(shown.meals).toBe(String(expected.meals));
  expect(shown.days).toBe("2");
  await settle(page);
  await page.screenshot({ path: `${VER}/counters-390.png` });
  await page.getByTestId("tracking-streaks").screenshot({ path: `${VER}/counters-streaks-390.png` });
});

test("the counters read the saved diary in dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const diary = [
    entry("y-b", localKey(-1), "breakfast"),
    entry("t-b", localKey(0), "breakfast"),
  ];
  await seed(page, diary);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toHaveText("2");
  await settle(page);
  await page.screenshot({ path: `${VER}/counters-dark-390.png` });
  await page.getByTestId("tracking-streaks").screenshot({ path: `${VER}/counters-streaks-dark-390.png` });
});

test("the counters stay readable at 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const diary = [
    entry("y-b", localKey(-1), "breakfast"),
    entry("y-l", localKey(-1), "lunch"),
    entry("y-d", localKey(-1), "dinner"),
    entry("t-b", localKey(0), "breakfast"),
  ];
  await seed(page, diary);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toBeVisible();
  await expect(page.getByText("Days in a row")).toBeVisible();
  await expect(page.getByText("Meals in a row")).toBeVisible();

  // Two equal columns: the label boxes have the same width.
  const widths = await page.evaluate(() => {
    const cells = Array.from(document.querySelectorAll<HTMLElement>(".mike-streak"));
    return cells.map((cell) => Math.round(cell.getBoundingClientRect().width));
  });
  expect(widths.length).toBe(2);
  expect(widths[0]).toBe(widths[1]);
  await settle(page);
  await page.screenshot({ path: `${VER}/counters-320.png` });
  await page.getByTestId("tracking-streaks").screenshot({ path: `${VER}/counters-streaks-320.png` });
});

test("the desktop diary shows the same component", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, [entry("t-b", localKey(0), "breakfast")]);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toBeVisible();
  await expect(page.getByTestId("streak-meals")).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/counters-desktop-1280.png` });
  await page.getByTestId("tracking-streaks").screenshot({ path: `${VER}/counters-streaks-desktop-1280.png` });
});

test("the help sheet takes focus and gives it back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, []);
  await page.goto("/");

  const trigger = page.getByRole("button", { name: "How streaks work" });
  await trigger.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Days in a row");
  await expect(dialog).toContainText("Meals in a row");
  await expect(dialog).toContainText("Upcoming meals do not interrupt a streak.");
  await settle(page);
  await page.screenshot({ path: `${VER}/help-sheet-390.png` });

  // Focus is inside the sheet.
  const inside = await page.evaluate(() => document.activeElement?.getAttribute("role"));
  expect(inside).toBe("dialog");

  // Escape closes it and the focus returns to the control that opened it.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const restored = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
  expect(restored).toBe("streaks-help-open");
});

test("the sample diary never counts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const diary = [entry("demo-0-apple", localKey(0), "breakfast")];
  await seed(page, diary);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toHaveText("0");
  await expect(page.getByTestId("streak-meals")).toHaveText("0");
});

/** The pulse is a CSS animation, so the reduced-motion contract is a
 *  computed-style question: with reduced motion the counter still updates
 *  instantly, it simply does not move. */
async function pulseAnimationName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="streak-days"]');
    if (!el) return "missing";
    el.classList.add("mike-streak-pulse");
    const name = getComputedStyle(el).animationName;
    el.classList.remove("mike-streak-pulse");
    return name;
  });
}

test("the counter pulse is a transform animation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, [entry("t-b", localKey(0), "breakfast")]);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toBeVisible();
  expect(await pulseAnimationName(page)).toBe("mike-streak-pulse");
});

test("reduced motion keeps the counter still", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seed(page, [entry("t-b", localKey(0), "breakfast")]);
  await page.goto("/");

  // The counter is still there and still reads its final value.
  await expect(page.getByTestId("streak-days")).toHaveText("1");
  expect(await pulseAnimationName(page)).toBe("none");
});
