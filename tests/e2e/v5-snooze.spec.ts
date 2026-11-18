import { expect, test, type Page } from "@playwright/test";

/* v5 snooze behaviour.
 *
 * The snooze state is read from the ledger, never inferred from a time
 * difference: an idea the user never snoozed says nothing at all, and an
 * idea that WAS snoozed states the true time. The rules themselves still
 * hold: 15 minutes, once per occurrence, never past the meal, never into
 * quiet hours and never past bedtime.
 *
 * The clock is fixed at 06:00 in America/Denver, so a 15-minute snooze is
 * always due at 06:15. */

const PHONE = { width: 390, height: 844 };
const FIXED_TIME = new Date("2026-11-16T13:00:00.000Z");

test.use({ timezoneId: "America/Denver" });

async function openApp(page: Page) {
  await page.clock.setFixedTime(FIXED_TIME);
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

async function openYou(page: Page) {
  const tab = page.getByRole("button", { name: "You", exact: true }).or(
    page.getByRole("button", { name: "Preferences", exact: true }),
  );
  await tab.first().click();
}

/** Save the schedule, turn reminder planning on and save it. */
async function enablePlanning(page: Page) {
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await expect(page.getByText("Your meal rhythm")).toBeVisible();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Schedule saved", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Meal reminders" }).click();
  await expect(page.getByText("Meal reminders").first()).toBeVisible();
  await page.getByRole("switch", { name: "Plan meal reminders" }).click();
  await page.getByRole("button", { name: "Save reminder settings" }).click();
  await expect(page.getByText("Reminder settings saved")).toBeVisible();
}

/** Log one food in the snacks slot so the diary is not empty. */
async function logSnack(page: Page) {
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).click();
  await expect(page.getByText("How much did you have?")).toBeVisible();
  await page.getByLabel("Meal").selectOption("snacks");
  await page.getByRole("button", { name: "Add to snacks" }).click();
  await expect(page.getByText("Added to Snacks")).toBeVisible();
}

async function gotoPlan(page: Page) {
  await page.getByRole("button", { name: "Eat better", exact: true }).click();
  await page.getByRole("button", { name: "See today's plan" }).click();
  await expect(page.getByText("Your day, gently planned").first()).toBeVisible();
}

async function openFirstIdea(page: Page) {
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await expect(page.getByText("For your next meal")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await openApp(page);
});

test("v5 an idea that was never snoozed says nothing about a snooze", async ({ page }) => {
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await openFirstIdea(page);

  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);
  // The action is still offered.
  await expect(page.getByRole("button", { name: "Snooze 15 minutes" })).toBeVisible();
});

test("v5 a real snooze is stated once, with its true time", async ({ page }) => {
  await enablePlanning(page);
  // Open the quiet window so a 06:15 snooze is allowed.
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await page.getByLabel("Quiet until").fill("05:00");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Schedule saved", { exact: true })).toBeVisible();

  await logSnack(page);
  await gotoPlan(page);
  await openFirstIdea(page);
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);

  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("Snoozed for 15 minutes.")).toBeVisible();
  // The state is now stated — with the true time.
  await expect(page.getByText("This idea is snoozed until 06:15")).toBeVisible();

  // Once per occurrence: a second snooze is refused.
  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("You have already snoozed this one.")).toBeVisible();
  await expect(page.getByText("This idea is snoozed until 06:15")).toBeVisible();
});

test("v5 a snooze that would land in quiet hours is refused", async ({ page }) => {
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await openFirstIdea(page);

  // The default quiet window runs until 07:00, so 06:15 is inside it.
  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("Snoozing would land inside your quiet hours, so it was not snoozed.")).toBeVisible();
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);
});

test("v5 a snooze that would run past the meal is refused", async ({ page }) => {
  await enablePlanning(page);
  // A five-minute lead, so the idea is still open at 06:00. The reminders
  // screen is where enablePlanning leaves the app.
  await page.getByLabel("Minutes before each meal").fill("5");
  await page.getByRole("button", { name: "Save reminder settings" }).click();
  await expect(page.getByText("Reminder settings saved")).toBeVisible();

  // The meal itself is at 06:10, so a 06:15 snooze would run past it.
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await page.getByLabel("Time for meal 1").fill("06:10");
  await page.getByLabel("Quiet until").fill("05:00");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Schedule saved", { exact: true })).toBeVisible();

  await logSnack(page);
  await gotoPlan(page);
  await openFirstIdea(page);

  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("This idea is too close to the meal time to snooze.")).toBeVisible();
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);
});
