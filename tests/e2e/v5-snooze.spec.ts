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

/* Desktop width. A phone (<768 px) has no route into a meal idea any more:
 *  the daily-plan screen has no phone entry, and web routes (including
 *  /mike/idea/<key>) are only applied at wide widths. The idea screen and its
 *  snooze rules are the same on desktop, so these checks run there. */
const VIEWPORT = { width: 1280, height: 900 };
const FIXED_TIME = new Date("2026-11-16T13:00:00.000Z");
const TODAY = "2026-11-16";
const CONSENT_VERSION = "bloom-meal-reminders-2026-11-16-v1";
const BREAKFAST = "meal-breakfast";

test.use({ timezoneId: "America/Denver" });

interface ReminderSeed {
  /** "HH:mm" time of the breakfast slot. */
  mealTime?: string;
  /** "HH:mm" end of the quiet window that starts at 21:30. */
  quietUntil?: string;
  /** Minutes before the meal the idea is prepared. */
  leadMinutes?: number;
}

/** The phone no longer has the rhythm / reminder editor (`saveSchedule`,
 *  `grantConsent` and `setLeadMinutes` have no UI caller any more) and no phone
 *  entry into a food idea (the daily-plan screen is not built yet). So each
 *  test writes the same persisted state the editor would — `bloom:reminders:v1`
 *  — plus a finished first run and one logged snack in `bloom:v1`, and opens
 *  the idea by its web route `/mike/idea/<mealId>@<date>` at desktop width. The snooze rules
 *  under test are unchanged: they run in ReminderContext on that stored state. */
async function seed(page: Page, opts: ReminderSeed = {}) {
  const { mealTime = "08:00", quietUntil = "07:00", leadMinutes = 60 } = opts;
  await page.addInitScript(
    ({ mealTime, quietUntil, leadMinutes, consentVersion, today }) => {
      if (localStorage.getItem("bloom:v1") == null) {
        localStorage.setItem("bloom:v1", JSON.stringify({
          version: 1,
          diary: [{ id: "e-banana", date: today, foodId: "usda-173944", name: "Banana", grams: 120, meal: "snacks", addedAt: 1 }],
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions: [],
          firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
        }));
      }
      if (localStorage.getItem("bloom:reminders:v1") == null) {
        localStorage.setItem("bloom:reminders:v1", JSON.stringify({
          version: 1,
          schedule: {
            id: "schedule-v5",
            meals: [
              { id: "meal-breakfast", name: "Breakfast", time: mealTime, dayOffset: 0, enabled: true },
              { id: "meal-lunch", name: "Lunch", time: "12:30", dayOffset: 0, enabled: true },
              { id: "meal-dinner", name: "Dinner", time: "18:30", dayOffset: 0, enabled: true },
            ],
            bedtime: "22:30",
            quietFrom: "21:30",
            quietUntil,
            timeZone: "America/Denver",
            revision: 1,
            savedAt: 1,
          },
          consent: { version: consentVersion, granted: true, grantedAt: 1, revokedAt: null },
          preferences: { leadMinutes },
          ledger: {},
          pausedDates: [],
          planRevision: 0,
          inputRevision: null,
        }));
      }
    },
    { mealTime, quietUntil, leadMinutes, consentVersion: CONSENT_VERSION, today: TODAY },
  );
}

/** Open the breakfast idea by its web route. */
async function openIdea(page: Page) {
  await page.goto(`/mike/idea/${BREAKFAST}@${TODAY}`);
  await expect(page.getByText("For your next meal")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.setFixedTime(FIXED_TIME);
});

test("v5 an idea that was never snoozed says nothing about a snooze", async ({ page }) => {
  await seed(page);
  await openIdea(page);

  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);
  // The action is still offered.
  await expect(page.getByRole("button", { name: "Snooze 15 minutes" })).toBeVisible();
});

test("v5 a real snooze is stated once, with its true time", async ({ page }) => {
  // Open the quiet window so a 06:15 snooze is allowed.
  await seed(page, { quietUntil: "05:00" });
  await openIdea(page);
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);

  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("Snoozed for 15 minutes.")).toBeVisible();
  // The state is now stated — with the true time (12-hour copy).
  await expect(page.getByText("This idea is snoozed until 6:15 AM")).toBeVisible();

  // Once per occurrence: a second snooze is refused.
  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("You have already snoozed this one.")).toBeVisible();
  await expect(page.getByText("This idea is snoozed until 6:15 AM")).toBeVisible();
});

test("v5 a snooze that would land in quiet hours is refused", async ({ page }) => {
  await seed(page);
  await openIdea(page);

  // The default quiet window runs until 07:00, so 06:15 is inside it.
  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("Snoozing would land inside your quiet hours, so it was not snoozed.")).toBeVisible();
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);
});

test("v5 a snooze that would run past the meal is refused", async ({ page }) => {
  // A five-minute lead, so the idea is still open at 06:00, and a meal at
  // 06:10, so a 06:15 snooze would run past it.
  await seed(page, { mealTime: "06:10", quietUntil: "05:00", leadMinutes: 5 });
  await openIdea(page);

  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText("This idea is too close to the meal time to snooze.")).toBeVisible();
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);
});
