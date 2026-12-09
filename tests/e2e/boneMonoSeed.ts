import { expect, type Page } from "@playwright/test";

/** Shared seed for the Bone Mono capture specs (round 17). Not a test itself.
 *  `seedSignedIn` lands on Today with an onboarded, premium-claimed local user
 *  and (optionally) a realistic diary for 2026-12-09. `seedFresh` leaves
 *  storage empty so the first-run onboarding starts. */

export const BONE_DATE = "2026-12-09";
const CLAIMED = "2026-12-01T10:00:00.000Z";

const diary: [string, string, string, string, number][] = [
  ["b1", "breakfast", "usda-173905", "Oatmeal, cooked with water", 240],
  ["b2", "breakfast", "usda-173944", "Banana", 118],
  ["b3", "breakfast", "usda-170872", "Milk, low-fat 1%", 240],
  ["l1", "lunch", "usda-171477", "Chicken breast, roasted", 120],
  ["l2", "lunch", "usda-169704", "Brown rice, cooked", 150],
  ["l3", "lunch", "usda-169967", "Broccoli, cooked", 90],
  ["l4", "lunch", "usda-171705", "Avocado, raw", 50],
  ["s1", "snacks", "usda-170567", "Almonds", 28],
  ["s2", "snacks", "usda-169097", "Orange", 130],
];

export async function seedSignedIn(page: Page, opts: { hour?: number; minute?: number; withDiary?: boolean } = {}) {
  const { hour = 18, minute = 40, withDiary = true } = opts;
  await page.clock.setFixedTime(new Date(2026, 11, 9, hour, minute));
  await page.addInitScript(({ diary, D, CLAIMED, withDiary }) => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: withDiary ? diary.map(([id, meal, foodId, name, grams], i) => ({ id, date: D, meal, foodId, name, grams, addedAt: i + 1 })) : [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-bone", refreshToken: "local-bone-r", expiresAt: Date.now() + 86_400_000,
      user: { id: "user-bone", email: "bone@example.com", firstName: "Fin", foundingPremiumClaimedAt: CLAIMED },
    }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: CLAIMED, dismissedAt: CLAIMED, claimedAt: CLAIMED }));
  }, { diary, D: BONE_DATE, CLAIMED, withDiary });
  await page.route(/posthog/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1200);
}

export async function seedFresh(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 11, 9, 9, 30));
  await page.route(/posthog/, (r) => r.abort());
  await page.goto("/");
  await page.waitForTimeout(1500);
}

export const tab = (page: Page, name: "Today" | "Trends" | "Mike") =>
  page.getByRole("navigation", { name: "Main" }).getByRole("button", { name, exact: true }).click();
