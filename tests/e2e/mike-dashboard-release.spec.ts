import { expect, test } from "@playwright/test";
import { openMike, openTab } from "./trainTrendsSeed";

test("the phone dashboard runs without a preview switch and remembers an explicit Full Body choice", async ({ page }) => {
  test.slow();
  await openMike(page, { reduced: true, empty: true });
  await expect(page.getByTestId("canvas-today")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".canvas-switch")).toHaveCount(0);
  await openTab(page, "Train");
  const card = page.getByTestId("train-start-card");
  await expect(card).not.toContainText("Day A");
  await expect(card).toContainText("Starts blank");
  await card.getByText("Plans & programs").click();
  const group = page.locator(".tr-plan-groups section").filter({ has: page.locator(".tr-collapse button").filter({ hasText: /^Full body/i }) }).first();
  await group.locator("button[aria-expanded]").click();
  await group.locator(".tr-collapse button").filter({ hasText: /^Full body/i }).first().click();
  await page.getByRole("button", { name: "Start this program" }).click();
  await expect(page.locator(".tr-logger")).toBeVisible();
  // End the test draft without logging a session. No history can imply this choice.
  const picked = await page.evaluate(() => {
    const key = "mike:coach:v1", data = JSON.parse(localStorage.getItem(key)!);
    const lifts = data.draft.lifts.map((l: { slot: { exerciseId: string } }) => l.slot.exerciseId);
    delete data.draft;
    localStorage.setItem(key, JSON.stringify(data));
    return { id: data.planId, lifts };
  });
  expect(picked.id).toBe("full-body");
  expect(picked.lifts.length).toBeGreaterThan(0);
  await page.reload();
  await openTab(page, "Train");
  await card.getByRole("button", { name: "Start workout", exact: true }).click();
  await expect(page.locator(".tr-logger")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).draft.lifts
    .map((l: { slot: { exerciseId: string } }) => l.slot.exerciseId))).toEqual(picked.lifts);
});

test("a highlighted logged value clears in one tap and keeps the set and timer", async ({ page }) => {
  await openMike(page, { reduced: true, lifts: [{ exerciseId: "barbell-bench-press", sets: 2, planned: [{ weight: "52.5", reps: "10" }] }] });
  await openTab(page, "Train");
  await page.getByRole("button", { name: "Resume workout", exact: true }).click();
  await page.getByRole("button", { name: "Complete set 1", exact: true }).click();
  const weight = page.getByRole("textbox", { name: "Barbell bench press weight 1" });
  const status = () => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem("mike:coach:v1")!).draft;
    return [draft.lifts[0].rows[0].done, draft.timer.endAt];
  });
  const logged = await status();
  await weight.click();
  await page.getByTestId("keypad-key-backspace").click();
  await expect(weight).toHaveValue("");
  await page.getByTestId("keypad-key-6").click();
  await page.getByTestId("keypad-key-0").click();
  await page.getByTestId("keypad-done").click();
  await expect(weight).toHaveValue("60");
  expect(await status()).toEqual(logged);
});

test("training widget links open this week and the Start card without creating a workout", async ({ page }) => {
  await openMike(page, { reduced: true });
  await openTab(page, "Train");
  const link = (target: string) => page.evaluate(page => {
    window.dispatchEvent(new CustomEvent("mike:deep-link", { detail: { route: "train", page } }));
  }, target);
  await page.getByRole("button", { name: "Previous week" }).click();
  await page.getByRole("button", { name: "Muscle map", exact: true }).click();
  await expect(page.locator(".cvg-step")).toContainText("Last week");
  await link("muscles");
  await expect(page.locator(".cvg-step")).toContainText("This week");
  await link("stats");
  await expect(page.locator(".tr-stats")).toContainText("Dec 21");
  await link("start");
  await expect(page.getByTestId("train-week")).toHaveAccessibleName(/^This week/);
  await expect(page.getByTestId("train-start-card")).toBeInViewport();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).draft)).toBeUndefined();
});
