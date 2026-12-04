import { expect, test, type Page } from "@playwright/test";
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

test("the desktop diary shows no streak counter either", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, STREAKY_DIARY);
  await page.goto("/");
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();

  await expect(page.getByTestId("tracking-streaks")).toHaveCount(0);
  await expect(page.getByTestId("streak-days")).toHaveCount(0);
  await settle(page);
  await page.screenshot({ path: `${VER}/desktop-no-streak-1280.png` });
});

test("the stored diary is kept, not cleared, when Today renders without the counters", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, STREAKY_DIARY);
  await page.goto("/");
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();
  const diary = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key)!).diary.length, STORAGE_KEY);
  expect(diary).toBe(STREAKY_DIARY.length);
});
