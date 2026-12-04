import { expect, test, type Page } from "@playwright/test";
import { getTrackingStreaks } from "../../src/lib/trackingStreaks";
import { runDir } from "./runDir";
import type { MealSlot } from "../../src/lib/nutrition";

/* The streak counters left the Today header on the owner's feedback (2026-12-04):
 * the flame and its two counters are no longer on screen at any width.
 *
 *  This spec pins that absence on a diary that WOULD earn a streak, so the
 *  check cannot pass by accident of an empty diary. The counting algorithm and
 *  its stored data are untouched and stay pinned by tests/tracking-streaks.test.ts.
 *  Captures go to their own run directory, so accepted evidence is never overwritten. */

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

/** Seed a returning person's diary, with the first-run walkthrough already finished. */
async function seed(page: Page, diary: SeedEntry[]) {
  await page.addInitScript(
    ([key, payload]) => {
      if (window.localStorage.getItem(key as string)) return;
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
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      },
    ] as const,
  );
}

/** The header chip carries the day count; its commitment sheet carries the
 *  meal count and the streak rules. The Diary no longer mounts its own
 *  streak panel, so both counters are read through the chip and the sheet. */
async function dayCount(page: Page): Promise<string> {
  return (await page.getByTestId("streak-days").textContent())?.trim() ?? "";
}

async function openProgress(page: Page): Promise<void> {
  await page.getByTestId("tracking-streaks").click();
  await expect(page.getByTestId("streak-commitment-modal")).toBeVisible();
}

/** The meal count as the sheet words it: "<n> meals logged in a row". */
async function mealCountText(page: Page): Promise<string> {
  return (await page.locator(".mike-streak-commit-meals").textContent())?.trim() ?? "";
}

/** Wait for the entrance animations to finish, so a capture shows the
 *  settled surface and not a half-faded frame. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState !== "running"));
  await page.waitForTimeout(60);
}

/** A diary that would show a streak if the counters were still on screen. */
const STREAKY_DIARY = [
  entry("streak-a", localKey(0), "breakfast"),
  entry("streak-b", localKey(-1), "lunch"),
  entry("streak-c", localKey(-2), "dinner"),
];

test("Today's header shows no streak counter, even with a streak to show", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, STREAKY_DIARY);
  await page.goto("/");
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();

  await expect(page.getByTestId("tracking-streaks")).toHaveCount(0);
  await expect(page.getByTestId("streak-days")).toHaveCount(0);
  await expect(page.getByTestId("streak-meals")).toHaveCount(0);
  await expect(page.locator("header.app-header button")).toHaveCount(1);
  await expect(page.getByTestId("header-profile-avatar")).toBeVisible();
  await settle(page);
  await page.locator("header.app-header").screenshot({ path: `${VER}/header-no-streak-390.png` });
});

test("no streak counter at 320 px either", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await seed(page, STREAKY_DIARY);
  await page.goto("/");
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();

  await expect(page.getByTestId("tracking-streaks")).toHaveCount(0);
  await expect(page.getByTestId("header-profile-avatar")).toBeVisible();
  await settle(page);
  await page.locator("header.app-header").screenshot({ path: `${VER}/header-no-streak-320.png` });
});

test("the stored diary is kept, not cleared, when Today renders without the counters", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, STREAKY_DIARY);
  await page.goto("/");
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();
  const diary = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key)!).diary.length, STORAGE_KEY);
  expect(diary).toBe(STREAKY_DIARY.length);
});

/* The desktop rail keeps the full brand header, streak counter included; only the phone bar dropped it.
 * The component's own behaviour is checked at a web width. */
test("the desktop diary shows the same component", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const diary = [entry("t-b", localKey(0), "breakfast")];
  await seed(page, diary);
  await page.goto("/");

  const expected = getTrackingStreaks(
    diary.map((e) => ({ id: e.id, date: e.date, meal: e.meal })),
    new Date(),
  );
  await expect(page.getByTestId("streak-days")).toHaveText(String(expected.days));
  await settle(page);
  await page.screenshot({ path: `${VER}/counters-desktop-1280.png` });
  await page.getByTestId("tracking-streaks").screenshot({ path: `${VER}/counters-streaks-desktop-1280.png` });

  await openProgress(page);
  await expect(page.locator(".mike-streak-commit-meals")).toContainText(`${expected.meals} meal`);
});

test("the help sheet takes focus and gives it back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, []);
  await page.goto("/");

  const trigger = page.getByTestId("tracking-streaks");
  await trigger.click();

  const dialog = page.getByTestId("streak-commitment-modal");
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "How streaks work" }).click();
  await expect(dialog).toContainText("Days in a row");
  await expect(dialog).toContainText("Meals in a row");
  await expect(dialog).toContainText("Upcoming meals never break a streak.");
  await settle(page);
  await page.screenshot({ path: `${VER}/help-sheet-390.png` });

  // Focus is inside the sheet.
  const focusInside = await dialog.evaluate((el) => el.contains(document.activeElement));
  expect(focusInside).toBe(true);

  // Escape closes it and the focus returns to the control that opened it.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const restored = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
  expect(restored).toBe("tracking-streaks");
});

test("the sample diary never counts", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const diary = [entry("demo-0-apple", localKey(0), "breakfast")];
  await seed(page, diary);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toHaveText("0");
  await openProgress(page);
  await expect(page.locator(".mike-streak-commit-meals")).toContainText("0 meals logged in a row");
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
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, [entry("t-b", localKey(0), "breakfast")]);
  await page.goto("/");

  await expect(page.getByTestId("streak-days")).toBeVisible();
  expect(await pulseAnimationName(page)).toBe("mike-streak-pulse");
});

test("reduced motion keeps the counter still", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seed(page, [entry("t-b", localKey(0), "breakfast")]);
  await page.goto("/");

  // The counter is still there and still reads its final value.
  await expect(page.getByTestId("streak-days")).toHaveText("1");
  expect(await pulseAnimationName(page)).toBe("none");
});
