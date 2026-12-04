import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* Owner feedback, shell and Today (2026-12-04):
 *   - the score card has no "Low today" row;
 *   - Today has no "Today was…" day-context chips;
 *   - leaving the Mike tab wipes its saved chat, and the diary notes are kept.
 *
 * Seeded storage stands in for a returning person, so the walkthrough is not
 * on the path. Captures go to their own run directory. */

const VER = runDir("owner-feedback-shell");

const DIARY_KEY = "bloom:v1";
const CHAT_KEY = "mike:chat-history:v1";
const CHAT_ACTIVE_KEY = "mike:chat-active:v1";
const NOTES_KEY = "mike:notes:v1";

const NOTES_SEED = JSON.stringify({ version: 1, migratedChatHistory: true, days: {} });

/** A returning person with the walkthrough finished and one logged apple. */
async function seedReturningDiary(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(2026, 10, 24, 12));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "shell-apple", date: "2026-11-24", meal: "breakfast", foodId: "food-apple",
        name: "Apple", grams: 150, addedAt: 1,
      }],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/");
}

test("the score card has no Low today row", async ({ page }) => {
  await seedReturningDiary(page);
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();

  await expect(page.getByTestId("score-low")).toHaveCount(0);
  await expect(page.locator(".mike-score-low")).toHaveCount(0);
  await expect(page.getByText("Low today", { exact: false })).toHaveCount(0);
  await page.getByTestId("diary-nutrient-preview").screenshot({ path: `${VER}/score-card-no-low-row-390.png` });
});

test("Today has no Today was day-context chips", async ({ page }) => {
  await seedReturningDiary(page);
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();

  await expect(page.getByTestId("day-context-section")).toHaveCount(0);
  await expect(page.getByTestId("day-context-cycle")).toHaveCount(0);
  await expect(page.getByText("Today was", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Day context" })).toHaveCount(0);
});

test("leaving the Mike tab wipes the saved chat and keeps the diary notes", async ({ page }) => {
  await seedReturningDiary(page);
  const session = {
    id: "chat-shell-1",
    title: "Lunch ideas",
    createdAt: 1,
    updatedAt: 1,
    lookingFor: "anything",
    messages: [{ id: "u1", role: "user", text: "lunch ideas" }],
  };
  await page.evaluate(([chat, active, notes, chatKey, activeKey, notesKey]) => {
    localStorage.setItem(chatKey, chat);
    localStorage.setItem(activeKey, active);
    localStorage.setItem(notesKey, notes);
  }, [JSON.stringify([session]), session.id, NOTES_SEED, CHAT_KEY, CHAT_ACTIVE_KEY, NOTES_KEY] as const);
  await page.reload();

  await page.getByRole("button", { name: "Mike", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");
  // The tab is a visit: the saved chat is still there while the person is on it.
  expect(await page.evaluate((key) => localStorage.getItem(key), CHAT_KEY)).not.toBeNull();

  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();

  expect(await page.evaluate((key) => localStorage.getItem(key), CHAT_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), CHAT_ACTIVE_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), NOTES_KEY)).toBe(NOTES_SEED);

  // Coming back starts with no saved conversation to resume.
  await page.getByRole("button", { name: "Mike", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("mike-chat-continue")).toHaveCount(0);
  await page.screenshot({ path: `${VER}/mike-after-leave-390.png` });
});
