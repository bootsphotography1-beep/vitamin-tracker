import { expect, test, type Locator, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* v5 evidence, revision 2.
 *
 * The 24 accepted v5 images in docs/verification/v5/ are HISTORY and are
 * never overwritten: this spec writes ONLY into its own sub-directory, so a
 * full-suite run can never overwrite the accepted v2/v3/v4 evidence either.
 *
 * DETERMINISM. Every capture is taken with motion frozen (no CSS
 * transition, no CSS animation, no Web Animation), with the web fonts
 * loaded, with three animation frames painted and with a final settle
 * delay. Two consecutive runs therefore produce byte-identical files.
 *
 * NAMED SEGMENTS. A capture that has to show something below the fold is
 * taken as an explicitly named segment: the anchor is scrolled into view,
 * the target elements are asserted to be inside the viewport, and only then
 * is the screenshot taken.
 *
 * 2026-11-17 (v6): `docs/verification/v5/r2/` was promoted to ACCEPTED
 * EVIDENCE. This spec no longer writes there — it writes only to its own
 * runs directory, so a suite run cannot regenerate an accepted image. */
const VER = runDir("v5");

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/* A fixed clock and a fixed zone make the plan deterministic: 06:00 in
   America/Denver on 2026-11-16, an hour before the breakfast idea is
   prepared. */
const FIXED_TIME = new Date("2026-11-16T13:00:00.000Z");

/* Motion is frozen for the whole capture session: a transition that is
   still running is the classic source of a byte-different screenshot. */
const MOTION_FREEZE =
  "*, *::before, *::after { transition: none !important; animation: none !important; }";

test.use({ timezoneId: "America/Denver" });

async function openApp(page: Page) {
  await page.clock.setFixedTime(FIXED_TIME);
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.addStyleTag({ content: MOTION_FREEZE });
}

async function resetView(page: Page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const vp = document.querySelector(".scroll-viewport") || document.querySelector(".desktop-main-inner");
    if (vp) (vp as HTMLElement).scrollTop = 0;
  });
}

/** Wait until the frame is settled: fonts loaded, no running animation,
    nothing left to transition, and the compositor has had time to paint. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      ),
  );
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
    undefined,
    { timeout: 5000 },
  );
  await page.waitForTimeout(200);
}

async function noToast(page: Page) {
  await expect(page.locator(".toast")).not.toBeVisible({ timeout: 8000 });
}

/** Dismiss the toast explicitly rather than waiting for it to time out: a
    clean capture state, reached the same way every time. */
async function dismissToast(page: Page) {
  const toast = page.locator(".toast");
  if ((await toast.count()) === 0) return;
  const dismiss = toast.getByRole("button", { name: "Dismiss" });
  if ((await dismiss.count()) > 0) {
    await dismiss.click();
    await expect(toast).toHaveCount(0);
    return;
  }
  await noToast(page);
}

/** Take the screenshot itself. `animations: "disabled"` finishes any
    remaining animation at capture time. */
async function shoot(page: Page, name: string) {
  await page.screenshot({ path: `${VER}/${name}.png`, animations: "disabled" });
}

/** A fresh top-of-page capture. */
async function capture(page: Page, name: string) {
  await resetView(page);
  await dismissToast(page);
  await settle(page);
  await shoot(page, name);
}

/** A named scrolled segment: the anchor is brought into view, the targets
    are asserted to be inside the viewport, and the segment is captured. */
async function captureSegment(page: Page, name: string, anchor: Locator, targets: Locator[]) {
  await dismissToast(page);
  await anchor.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  await settle(page);
  for (const target of targets) {
    await expect(target).toBeVisible();
    await assertInViewport(page, target, name);
  }
  await shoot(page, name);
}

/** The element must be fully inside the viewport — not clipped by it. */
async function assertInViewport(page: Page, locator: Locator, label: string) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  expect(box, `${label}: the element has no box`).not.toBeNull();
  expect(viewport, `${label}: the page has no viewport`).not.toBeNull();
  const { x, y, width, height } = box!;
  expect(x, `${label}: clipped on the left`).toBeGreaterThanOrEqual(0);
  expect(y, `${label}: clipped at the top`).toBeGreaterThanOrEqual(0);
  expect(x + width, `${label}: clipped on the right`).toBeLessThanOrEqual(viewport!.width);
  expect(y + height, `${label}: clipped at the bottom`).toBeLessThanOrEqual(viewport!.height);
}

/** The element must sit fully ABOVE the floating dock: reachable, never
    covered by it. */
async function assertAboveDock(page: Page, locator: Locator, label: string) {
  const box = await locator.boundingBox();
  const dock = await page.locator(".bottom-nav").boundingBox();
  expect(box, `${label}: the element has no box`).not.toBeNull();
  expect(dock, `${label}: the floating dock has no box`).not.toBeNull();
  expect(
    box!.y + box!.height,
    `${label}: the floating dock covers it`,
  ).toBeLessThanOrEqual(dock!.y);
}

/** Open the preferences screen (mobile dock or desktop rail). */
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

/** Open the day plan from the Eat better tab. */
async function gotoPlan(page: Page) {
  await page.getByRole("button", { name: "Eat better", exact: true }).click();
  await page.getByRole("button", { name: "See today's plan" }).click();
  await expect(page.getByText("Your day, gently planned").first()).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("v5 preferences entry card opens the rhythm editor", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await openYou(page);
  await expect(page.getByText("Meal rhythm & reminders")).toBeVisible();
  // The entry card sits after Account & sync, below the fold.
  await page.getByText("Meal rhythm & reminders").scrollIntoViewIfNeeded();
  await dismissToast(page);
  await settle(page);
  await shoot(page, "v5-entry-light");
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await expect(page.getByText("Your meal rhythm")).toBeVisible();
});

test("v5 rhythm editor, default and saved", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await expect(page.getByText("Your meal rhythm")).toBeVisible();
  await capture(page, "v5-rhythm-default-light");

  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Schedule saved", { exact: true })).toBeVisible();
  // The toast is dismissed explicitly: the bottom segment is a clean state.
  await dismissToast(page);
  // The saved state and the routes onwards live below the fold.
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport");
    if (vp) (vp as HTMLElement).scrollTop = (vp as HTMLElement).scrollHeight;
  });
  await settle(page);
  await expect(page.locator(".toast")).toHaveCount(0);
  await shoot(page, "v5-rhythm-saved-bottom-light");
});

test("v5 rhythm editor, dark theme", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await expect(page.getByText("Your meal rhythm")).toBeVisible();
  await capture(page, "v5-rhythm-default-dark");
});

test("v5 rhythm editor, overnight meal options", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await page.getByRole("button", { name: "Overnight meal options" }).click();
  await expect(page.getByLabel("Day for meal 1")).toBeVisible();
  await capture(page, "v5-rhythm-overnight-light");
});

test("v5 rhythm editor, invalid input is explained", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await page.getByRole("combobox", { name: "Time zone" }).fill("Mars/Olympus");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("We don't recognise that time zone.")).toBeVisible();
  await capture(page, "v5-rhythm-invalid-light");
});

test("v5 rhythm editor, the invalid time zone field and its message", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await page.getByRole("combobox", { name: "Time zone" }).fill("Mars/Olympus");
  await page.getByRole("button", { name: "Save schedule" }).click();

  const field = page.getByRole("combobox", { name: "Time zone" });
  const message = page.getByText("We don't recognise that time zone.");
  await expect(message).toBeVisible();
  // A named segment: the field AND its validation message are on screen.
  await captureSegment(page, "v5-rhythm-invalid-field-light", message, [field, message]);
});

test("v5 reminders, planning off by default", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await page.getByRole("button", { name: "Meal reminders" }).click();
  await expect(page.getByRole("switch", { name: "Plan meal reminders" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await capture(page, "v5-reminders-default-off-light");
});

test("v5 reminders, saved settings", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await expect(page.getByRole("switch", { name: "Plan meal reminders" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await capture(page, "v5-reminders-saved-light");
});

test("v5 reminders, saved settings, dark theme", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await enablePlanning(page);
  await capture(page, "v5-reminders-saved-dark");
});

test("v5 reminders, an unusable lead time is refused", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await page.getByLabel("Minutes before each meal").fill("0");
  await page.getByRole("button", { name: "Save reminder settings" }).click();
  await expect(page.getByText(/lead time between/i)).toBeVisible();
  await capture(page, "v5-reminders-invalid-lead-light");
});

test("v5 daily plan, empty diary", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await gotoPlan(page);
  await expect(page.getByText("No foods logged yet")).toBeVisible();
  await capture(page, "v5-plan-empty-light");
});

test("v5 daily plan, populated", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await expect(page.getByText("Start with a calcium food idea")).toBeVisible();
  await expect(page.getByText("Plain yogurt · 170 g")).toBeVisible();
  await capture(page, "v5-plan-populated-light");
});

test("v5 daily plan, populated, dark theme", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await expect(page.getByText("Start with a calcium food idea")).toBeVisible();
  await capture(page, "v5-plan-populated-dark");
});

test("v5 daily plan, quiet hours suppress an idea", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  // Move the quiet window over the 07:00 breakfast idea.
  await page.getByRole("button", { name: "Edit meal times" }).click();
  await page.getByLabel("Quiet from").fill("05:00");
  await page.getByLabel("Quiet until").fill("09:00");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await page.getByRole("button", { name: "Your day, gently planned" }).click();
  await expect(page.getByText("Quiet hours are on").first()).toBeVisible();
  await capture(page, "v5-plan-quiet-light");
});

test("v5 daily plan, the suppressed occurrence and why", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  // Move the quiet window over the 07:00 breakfast idea.
  await page.getByRole("button", { name: "Edit meal times" }).click();
  await page.getByLabel("Quiet from").fill("05:00");
  await page.getByLabel("Quiet until").fill("09:00");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await page.getByRole("button", { name: "Your day, gently planned" }).click();

  // A named segment: the suppressed occurrence and the reason it was
  // suppressed, both on screen.
  const label = page.getByText("Quiet hours are on").first();
  const detail = page.getByText("No new reminder now. Past reminders expire instead of arriving in a burst later.");
  await expect(label).toBeVisible();
  await expect(detail).toBeVisible();
  await captureSegment(page, "v5-plan-quiet-suppressed-light", detail, [label, detail]);
});

test("v5 daily plan, paused", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Pause today's plan" }).click();
  await expect(page.getByText("Today's plan is paused")).toBeVisible();
  await capture(page, "v5-plan-paused-light");
});

test("v5 meal idea, choose a portion and ask for another idea", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await expect(page.getByText("For your next meal")).toBeVisible();
  await expect(page.getByText(/Plain yogurt · 170 g/)).toBeVisible();
  await capture(page, "v5-idea-light");

  await page.getByRole("button", { name: "Another food idea" }).click();
  await expect(page.getByText("Here is another idea.")).toBeVisible();
  await capture(page, "v5-idea-another-light");
});

test("v5 meal idea, the actions below the fold", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await expect(page.getByText("For your next meal")).toBeVisible();

  // A never-snoozed idea says so by saying nothing at all.
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);

  // A named segment: the snooze action, the source line and the timing
  // route are all on screen.
  const snooze = page.getByRole("button", { name: "Snooze 15 minutes" });
  const source = page.getByText(/^Source: /);
  const timing = page.getByRole("button", { name: "Food and supplement timing" });
  await captureSegment(page, "v5-idea-bottom-light", snooze, [snooze, source, timing]);
  // The false snoozed line is still absent in the segment.
  await expect(page.getByText(/This idea is snoozed until/)).toHaveCount(0);
});

test("v5 meal idea, dark theme", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await expect(page.getByText("For your next meal")).toBeVisible();
  await capture(page, "v5-idea-dark");
});

test("v5 choosing a portion opens the existing portion flow", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await page.getByRole("button", { name: "Choose portion" }).click();
  await expect(page.getByText("How much did you have?")).toBeVisible();
  // Nothing is marked as eaten until the user saves it.
  await expect(page.getByRole("button", { name: "Add to breakfast" })).toBeVisible();
  await capture(page, "v5-idea-portion-light");
});

test("v5 the portion action is reachable above the floating dock", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await page.getByRole("button", { name: "Choose portion" }).click();
  await expect(page.getByText("How much did you have?")).toBeVisible();

  // Reachability proof: the final action is fully above the floating dock
  // and inside the viewport — before any click.
  const add = page.getByRole("button", { name: "Add to breakfast" });
  await dismissToast(page);
  await add.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  await settle(page);
  await assertAboveDock(page, add, "the Add action");
  await assertInViewport(page, add, "the Add action");
  await shoot(page, "v5-portion-bottom-light");
});

test("v5 timing education, top and bottom", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await page.getByRole("button", { name: "Food and supplement timing" }).click();
  await expect(page.getByText("Food, supplements & rest")).toBeVisible();
  await capture(page, "v5-timing-top-light");

  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport");
    if (vp) (vp as HTMLElement).scrollTop = (vp as HTMLElement).scrollHeight;
  });
  await settle(page);
  await shoot(page, "v5-timing-bottom-light");
});

test("v5 timing education, dark theme", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await page.getByRole("button", { name: "Food and supplement timing" }).click();
  await expect(page.getByText("Food, supplements & rest")).toBeVisible();
  await capture(page, "v5-timing-top-dark");
});

test("v5 narrow phone, 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await gotoPlan(page);
  await expect(page.getByText("Start with a calcium food idea")).toBeVisible();
  await capture(page, "v5-narrow-320-plan-light");
});

test("v5 desktop, the day plan", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await page.getByRole("button", { name: "Your day, gently planned" }).click();
  await expect(page.getByText("Start with a calcium food idea")).toBeVisible();
  await capture(page, "v5-desktop-plan-light");
});

test("v5 navigation reaches every view", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await enablePlanning(page);
  await logSnack(page);

  // The rhythm editor and the reminders screen.
  await openYou(page);
  await page.getByRole("button", { name: "Set your rhythm" }).click();
  await expect(page.getByText("Your meal rhythm")).toBeVisible();
  await page.getByRole("button", { name: "Meal reminders" }).click();
  await expect(page.getByText("Meal reminders").first()).toBeVisible();

  // The day plan.
  await page.getByRole("button", { name: "Your day, gently planned" }).click();
  await expect(page.getByText("Your day, gently planned")).toBeVisible();

  // The meal idea.
  await page.getByRole("button", { name: "Open food idea" }).first().click();
  await expect(page.getByText("For your next meal")).toBeVisible();

  // The timing education, and back to the idea it came from.
  await page.getByRole("button", { name: "Food and supplement timing" }).click();
  await expect(page.getByText("Food, supplements & rest")).toBeVisible();
  await page.getByRole("button", { name: "Back to your meal idea" }).click();
  await expect(page.getByText("For your next meal")).toBeVisible();

  // Skip and snooze are real actions.
  await page.getByRole("button", { name: "Snooze 15 minutes" }).click();
  await expect(page.getByText(/Snoozed for 15 minutes|quiet hours|past your bedtime|too close/)).toBeVisible();
  await page.getByRole("button", { name: "Skip this meal reminder" }).click();
  await expect(page.getByText("Your day, gently planned")).toBeVisible();

  // The Eat better tab reaches the plan too.
  await page.getByRole("button", { name: "Eat better", exact: true }).click();
  await page.getByRole("button", { name: "See today's plan" }).click();
  await expect(page.getByText("Your day, gently planned")).toBeVisible();
});
