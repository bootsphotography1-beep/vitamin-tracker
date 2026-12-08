import { devices, expect, test, type CDPSession, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* Mike's shell and motion (docs/design/mike-daily-flow/README.md §"Launch,
 * header, and dock", plus docs/design/mike-motion/README.md).
 *
 *  Evidence for the header figure, the dock's one selection pill, the save
 *  celebration and the reduced-motion fallback. Every run writes into its
 *  OWN directory under test-results/runs/mike-motion/<run-id>/, so a rerun
 *  can never overwrite accepted evidence.
 *
 *  The launch intro (ms-launch, bloom:launch-intro:v1) was removed from the
 *  app, so its two tests are retired (see the commit message). */

const VER = runDir("mike-motion");

const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 568 };

const CHICKEN = "usda-171477";
const RICE = "usda-169704";

/** A returning person whose first-run walkthrough is already finished.
 *  The Vitamin guide (NutrientsScreen, mike:nutrients-tutorial-seen:v1) auto-opens
 *  on the first Trends mount until it is marked seen; a returning person has seen
 *  it, so seed that flag too. Without it the dialog races the Today click. */
async function seedFinishedDiary(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  });
}

async function clearStorage(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

/** Seed one real logged food, so Quick Log has a shortcut to commit. */
async function seedOneEntry(page: Page) {
  const today = await page.evaluate(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });
  await page.evaluate((date) => {
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [
          { id: "seed-1", date, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
        ],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      }),
    );
  }, today);
  await page.reload();
}

/** Wait for the panel entrance animation so the evidence is fully painted. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState === "finished" || a.playState === "idle"),
    undefined,
    { timeout: 5000 },
  );
  await page.waitForTimeout(250);
}

/** The state of the mascot's motion groups, read from the live document. */
async function motionState(page: Page) {
  return page.evaluate(() => {
    const read = (selector: string) => {
      const el = document.querySelector(selector) as HTMLElement | null;
      if (!el) return null;
      const style = getComputedStyle(el);
      return { animationName: style.animationName, transform: style.transform };
    };
    return {
      bounce: read(".mike-stage-pose"),
      legLeft: read(".mike-leg-left"),
      flecks: document.querySelectorAll(".mike-fleck").length,
      looping: document.getAnimations().filter((a) => {
        const timing = a.effect?.getTiming?.();
        return timing && (timing.iterations ?? 1) === Infinity;
      }).length,
    };
  });
}

/** From the first-run welcome to the meal chooser. Onboarding v2 (owner-approved 2026-12-08): Get started opens
 *  the first meal directly, with no name step, journey moment or nutrition steps before it. */
async function reachMealChooser(page: Page) {
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("fm-choose-meal")).toBeVisible();
}

/** The first meal's own Back button. */
const mealBack = (page: Page) => page.locator(".fm-back");

/** Onboarding v2 route from the welcome to "Make the targets yours": one tap on a snacks food (the tile never
 *  depends on the clock), "Save my progress", skip the account as a guest. */
async function reachMakeItYours(page: Page) {
  await reachMealChooser(page);
  await page.getByTestId("fm-meal-chip").click();
  await page.getByTestId("fm-meal-snacks").click();
  await page.getByTestId("fm-quick-usda-171688").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await page.getByTestId("fm-create-account").click();
  await page.getByTestId("signin-skip-account").click();
  await page.getByTestId("signin-skip-continue").click();
  await expect(page.getByTestId("fm-make-it-yours")).toBeVisible();
}

/** Log one food through the first-meal walkthrough and review it. */
async function logFirstMeal(page: Page) {
  await reachMealChooser(page);
  await page.getByTestId("fm-meal-chip").click();
  await page.getByTestId("fm-meal-lunch").click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await expect(page.getByTestId("fm-add-food")).toBeVisible();
  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("chicken");
  await page.getByText("Chicken breast, roasted").click();
  await expect(page.getByTestId("fm-portion")).toBeVisible();
  await page.getByLabel("Amount (g)").fill("85");
  await page.getByRole("button", { name: "Add to lunch" }).click();
  await page.getByTestId("fm-review-meal").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
}

/** Finish the first-run walkthrough in storage, so the shell is on screen.
 *  The first-run welcome has no close control any more (only replays from
 *  You do), so this seeds the same finished-onboarding record that
 *  seedOneEntry uses, with no diary rows. */
async function leaveWalkthrough(page: Page) {
  await page.evaluate(() => {
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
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
      }),
    );
  });
  await page.reload();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  // A reload is a cold launch: the splash holds at least 600 ms, then fades.
  // Wait for it to leave before any gesture on the dock.
  await expect(page.locator(".cold-start-splash")).toHaveCount(0);
}

/** The middle of a dock destination, in page coordinates. */
async function dockPoint(page: Page, name: string): Promise<{ x: number; y: number }> {
  const box = await page.getByRole("button", { name, exact: true }).boundingBox();
  if (!box) throw new Error(`no dock target named ${name}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/* ---------- real touch, through the browser's own touch pipeline ----------
 *
 * A touch scroll makes the browser cancel the POINTER stream
 * (pointercancel) and then end the TOUCH stream (touchend). A gesture
 * tracked with pointer events therefore loses the pull exactly when it
 * matters. These helpers drive the real touch events, so the evidence is
 * the phone's behaviour and not a mouse's. */

async function touchStart(cdp: CDPSession, x: number, y: number) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }],
  });
}

async function touchMove(cdp: CDPSession, x: number, y: number) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }],
  });
}

async function touchEnd(cdp: CDPSession) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
});

test("the onboarding welcome is shown on a true first launch, with Get started and sign-in", async ({ page }) => {
  await clearStorage(page);
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await expect(page.getByTestId("fm-get-started")).toBeVisible();
  await expect(page.getByTestId("fm-welcome-signin")).toBeVisible();
  await page.screenshot({ path: `${VER}/11-launch-welcome.png`, fullPage: true });

  // The welcome records nothing about the person.
  const stored = await page.evaluate(() => window.localStorage.getItem("bloom:v1"));
  expect(stored === null || JSON.parse(stored).diary.length === 0).toBe(true);
});

test("skipping the walkthrough takes effect at once and the walkthrough records nothing", async ({ page }) => {
  await clearStorage(page);
  await reachMealChooser(page);
  await page.getByTestId("fm-not-eaten-yet").click();
  // Skipping the meal goes on to the optional account step; continuing as a guest leaves the walkthrough.
  await page.getByTestId("signin-skip-account").click();
  // Skipping now asks first ("Are you sure?", guest-mike-signup): continue as a guest.
  await page.getByTestId("signin-skip-continue").click();
  // Onboarding v2: with no meal saved there is no "Make the targets yours" or reminder; guest goes straight to Today.
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  const stored = await page.evaluate(() => window.localStorage.getItem("bloom:v1"));
  expect(stored === null || JSON.parse(stored).diary.length === 0).toBe(true);
});

test("onboarding steps spring forward and reverse when going back", async ({ page }) => {
  await clearStorage(page);
  const steps = page.locator(".fm-step-host");

  // Forward: the welcome springs into the first meal (onboarding v2: no name step).
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("fm-choose-meal")).toBeVisible();
  await expect(steps).toHaveAttribute("data-direction", "forward");

  // Back: the first meal reverses to the welcome.
  await mealBack(page).click();
  await expect(steps).toHaveAttribute("data-direction", "back");
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "First meal progress" })).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-mike-journey");

  // The meal chooser is one forward step on the progress bar.
  await reachMealChooser(page);
  await expect(steps).toHaveAttribute("data-direction", "forward");
  await expect(page.getByRole("progressbar", { name: "First meal progress" })).toHaveAttribute("aria-valuenow", "1");
});

test("the dock has one selection pill, and a scrub across Add never opens search", async ({ page }) => {
  await clearStorage(page);
  await leaveWalkthrough(page);

  // ONE full-tab pill that fits dynamically around each destination tab (both icon + label).
  const pill = page.getByTestId("ms-dock-pill");
  await expect(pill).toHaveCount(1);
  const pillBox = (await pill.boundingBox())!;
  expect(pillBox.width).toBeGreaterThanOrEqual(48);
  expect(pillBox.width).toBeLessThanOrEqual(72);
  expect(pillBox.height).toBeGreaterThanOrEqual(52);

  // It rests on the selected destination.
  const diary = await dockPoint(page, "Today");
  expect(Math.abs(pillBox.x + pillBox.width / 2 - diary.x)).toBeLessThan(2);
  await expect(page.getByRole("button", { name: "Today", exact: true })).toHaveAttribute("aria-current", "page");

  // A scrub from Trends onto the centre action selects the nearest real
  // destination (the closest one follows the finger), and never opens search.
  const nutrients = await dockPoint(page, "Trends");
  const add = await dockPoint(page, "Add food");
  await page.mouse.move(nutrients.x, nutrients.y);
  await page.mouse.down();
  await page.mouse.move(add.x, add.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByLabel("Search foods")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".tab-panel:visible").last()).toHaveCSS("animation-name", "none");
  await page.screenshot({ path: `${VER}/12-dock-scrub.png`, fullPage: true });

  // A scrub that reaches a real destination selects it.
  const you = await dockPoint(page, "Mike");
  await page.mouse.move(nutrients.x, nutrients.y);
  await page.mouse.down();
  await page.mouse.move(you.x, you.y, { steps: 16 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Search foods")).toHaveCount(0);
  await expect(page.locator(".tab-panel:visible").last()).toHaveCSS("animation-name", "none");

  // A deliberate tap on the centre action opens the add-food sheet.
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await expect(page.getByTestId("mike-add-sheet")).toBeVisible();
});

test("the header holds only the profile avatar, still, through ordinary navigation", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await seedFinishedDiary(page);
  await page.goto("/");

  const header = page.locator("header.app-header");
  await expect(page.getByTestId("ms-header-mascot")).toHaveCount(0);
  const avatar = page.getByTestId("header-profile-avatar");
  await expect(avatar).toBeVisible();

  const resting = await avatar.boundingBox();
  await page.getByRole("button", { name: "Trends", exact: true }).click();
  await expect(page.getByRole("button", { name: "Trends", exact: true })).toHaveAttribute("aria-current", "page");
  expect(await avatar.boundingBox()).toEqual(resting);
  expect(await header.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  await page.screenshot({ path: `${VER}/13-header-rest.png`, fullPage: true });
});

/* Mascot legs take the CURRENT limb token (MikeMascot.tsx LIMB =
 * var(--mike-mascot-limb), set per scheme in app.css `.mike-mascot`). The
 * expected colour is resolved from the live token through a probe, not
 * hard-coded, so a token change moves the expectation with it. */
for (const scheme of ["light", "dark"] as const) {
  test(`the mascot legs are filled with the current limb token (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await clearStorage(page);
    await leaveWalkthrough(page);
    // MikeMascot left the Today header and (Round 14) the Mike chat; Help & FAQ still shows it.
    await page.getByRole("button", { name: "Profile and settings" }).click();
    await page.getByTestId("open-help-faq").click();
    await expect(page.getByRole("heading", { name: /Help/ }).first()).toBeVisible();

    const foot = page.locator('[data-mike-part="left-leg"] path').nth(1);
    await expect(foot).toBeAttached();
    const { token, fill } = await foot.evaluate((path) => {
      const mascot = path.closest(".mike-mascot") as HTMLElement | null;
      if (!mascot) throw new Error("legs are not inside .mike-mascot");
      const raw = getComputedStyle(mascot).getPropertyValue("--mike-mascot-limb").trim();
      const probe = document.createElement("div");
      probe.style.color = raw;
      document.body.append(probe);
      const resolved = getComputedStyle(probe).color;
      probe.remove();
      return { token: resolved, fill: getComputedStyle(path).fill };
    });
    expect(token).toMatch(/^rgb\(/);
    expect(fill).toBe(token);
  });
}

test("a real touch scrub moves the dock", async ({ browser, baseURL }) => {
  // A phone context: touch events, a mobile viewport, the real touch
  // pipeline — pointer cancellation included.
  const context = await browser.newContext({ ...devices["iPhone 13"], baseURL });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await leaveWalkthrough(page);

    const cdp = await context.newCDPSession(page);
    // A finger that scrubs the dock sideways: the dock owns the gesture,
    // the closest destination follows it, and search never opens.
    const diary = await dockPoint(page, "Today");
    const you = await dockPoint(page, "Mike");
    await touchStart(cdp, diary.x, diary.y);
    for (let step = 1; step <= 12; step++) {
      await touchMove(cdp, diary.x + ((you.x - diary.x) * step) / 12, diary.y);
    }
    await touchEnd(cdp);
    await expect(page.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("Search foods")).toHaveCount(0);
    await page.screenshot({ path: `${VER}/15-touch-scrub.png`, fullPage: true });

    // A keyboard activation right after the scrub is never swallowed by the
    // click the scrub generated: the FIRST Enter works.
    await page.getByRole("button", { name: "Add food", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("mike-add-sheet")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("the first meal is saved with one hop and six paper flecks", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();

  // The celebration belongs to the save that just happened.
  const celebrating = await motionState(page);
  expect(celebrating.bounce!.animationName).toBe("mike-save-hop");
  expect(celebrating.flecks).toBe(6);
  await page.screenshot({ path: `${VER}/03-saved-celebration.png`, fullPage: true });

  // The result itself is readable while the celebration plays.
  // Onboarding v2 result headline: "+N vitamins and minerals from your lunch" (or "Lunch logged.").
  await expect(page.getByRole("heading", { name: /from your lunch|Lunch logged\./i })).toBeVisible();
  await expect(page.getByText("1 food saved for today.")).toBeVisible();
  await expect(page.getByTestId("fm-undo")).toBeVisible();

  // The color accent and the hop finish together.
  await expect(page.locator(".mike-fleck").first()).toHaveCSS("animation-duration", "0.36s, 0.36s");
  await settle(page);
  const settled = await motionState(page);
  expect(settled.flecks).toBe(6);
  const fleckOpacity = await page.evaluate(() => {
    const el = document.querySelector(".mike-fleck") as HTMLElement;
    return getComputedStyle(el).opacity;
  });
  expect(Number(fleckOpacity)).toBe(0);
});

test("relaunch opens Diary without repeating the celebration", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await settle(page);

  await page.reload();
  await expect(page.getByTestId("fm-result")).toHaveCount(0);
  // The saved food is on the Diary; the celebration does not replay.
  await expect(page.getByText("Chicken breast, roasted")).toHaveCount(1);
  await expect(page.locator(".mike-fleck")).toHaveCount(0);
  await page.screenshot({ path: `${VER}/04-reopened-diary.png`, fullPage: true });
});

test("a durable Quick Log save shows one confirmation near Undo, and Undo takes it back", async ({ page }) => {
  await clearStorage(page);
  await seedOneEntry(page);
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  // The commit bar renders only once a food is picked (StickyActions: an empty Quick Log has no bar).
  await page.getByTestId("ql-pick").first().click();
  await expect(page.getByTestId("quick-log-commit").last()).toBeVisible();
  await page.getByTestId("quick-log-commit").last().click();

  // The compact confirmation appears near Undo.
  const confirmation = page.getByTestId("undo-confirmation");
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText("Added to");
  await expect(confirmation.getByRole("button", { name: "Undo last add" })).toBeVisible();
  await page.screenshot({ path: `${VER}/05-confirmation.png`, fullPage: true });

  // Undo removes exactly the rows the save created.
  await confirmation.getByRole("button", { name: "Undo last add" }).click();
  await expect(confirmation).toHaveCount(0);
  const diary = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!).diary.length);
  expect(diary).toBe(1);
});

// Once a food is picked, the Quick Log sheet shows exactly one commit control (the sheet footer).
test("the Quick Log sheet shows exactly one commit control", async ({ page }) => {
  await clearStorage(page);
  await seedOneEntry(page);
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await page.getByTestId("ql-pick").first().click();
  // The commit control mounts after the sheet's entrance, so wait for it to settle.
  await page.waitForTimeout(1000);
  await expect(page.getByTestId("quick-log-commit")).toHaveCount(1);
});

test("no streak cue plays when Today returns: the header counters are gone", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 19, 9, 0));
  await seedFinishedDiary(page);
  await page.goto("/");
  await page.evaluate(() => {
    document.addEventListener("animationstart", (event) => {
      if (event.animationName !== "mike-streak-pulse") return;
      document.documentElement.dataset.cuedStreaks = "yes";
    });
  });

  await expect(page.getByTestId("streak-days")).toHaveCount(0);
  await page.getByRole("button", { name: "Trends", exact: true }).click();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await settle(page);
  await expect(page.getByTestId("streak-days")).toHaveCount(0);
  await expect(page.getByTestId("streak-meals")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.dataset.cuedStreaks)).toBeUndefined();
});

test("reduced motion keeps Mike still and the copy instant", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await clearStorage(page);
  await expect(page.getByTestId("fm-welcome")).toBeVisible();

  // The title and both controls are there at once: nothing waits.
  await expect(page.getByRole("heading", { name: "Log one meal. See what it does for you." })).toBeVisible(); // onboarding v2 Welcome headline (owner-approved 2026-12-08)
  await expect(page.getByTestId("fm-get-started")).toBeVisible();
  await expect(page.getByTestId("fm-welcome-signin")).toBeVisible();
  await page.screenshot({ path: `${VER}/06-reduced-motion-welcome.png`, fullPage: true });

  // The same save copy, Undo and the final counts, with no celebration.
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  // Onboarding v2 result headline: "+N vitamins and minerals from your lunch" (or "Lunch logged.").
  await expect(page.getByRole("heading", { name: /from your lunch|Lunch logged\./i })).toBeVisible();
  const celebrated = await motionState(page);
  expect(celebrated.bounce!.animationName).toBe("none");
  const fleckOpacity = await page.evaluate(() => {
    const el = document.querySelector(".mike-fleck") as HTMLElement | null;
    return el ? getComputedStyle(el).opacity : "0";
  });
  expect(Number(fleckOpacity)).toBe(0);
  await page.screenshot({ path: `${VER}/07-reduced-motion-saved.png`, fullPage: true });
});

test("a failed write never celebrates", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "bloom:v1" && JSON.parse(value).firstMeal?.receipt) {
        Storage.prototype.setItem = setItem;
        throw new DOMException("Test storage failure", "QuotaExceededError");
      }
      return setItem.call(this, key, value);
    };
  });
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-save-error")).toBeVisible();
  await expect(page.getByTestId("fm-result")).toHaveCount(0);
  const diary = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!).diary.length);
  expect(diary).toBe(0);
});

test("the optional nutrition entry opens inside the walkthrough dialog and returns to Make it yours", async ({ page }) => {
  await clearStorage(page);
  // Onboarding v2 (owner-approved 2026-12-08): the setup comes after the first meal and the account step,
  // opened from "Make the targets yours"; there is no name step or journey moment on the way in.
  await reachMakeItYours(page);
  await page.getByTestId("fm-make-it-yours-start").click();

  // The setup mounts INSIDE the existing walkthrough dialog.
  await expect(page.getByTestId("nutrition-setup")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Log your first meal — Nutrition setup" })).toBeVisible();
  await page.screenshot({ path: `${VER}/09-nutrition-setup.png`, fullPage: true });

  // Going back returns to Make it yours (the welcome is behind the first meal now).
  await page.getByTestId("ns-back").click();
  await expect(page.getByTestId("fm-make-it-yours")).toBeVisible();

  // The first meal logged with one tap is untouched by the round trip.
  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1") ?? "null"));
  expect(stored?.diary ?? []).toHaveLength(1);
  expect(stored?.firstMeal?.draft ?? null).toBeNull();

  // Skipping it still takes effect at once and goes on to the reminder.
  await page.getByTestId("fm-make-it-yours-skip").click();
  await expect(page.getByTestId("fm-reminder")).toBeVisible();
});

// PRODUCT BUG: on return from the nutrition setup, focus lands on the dialog, not on "Make them mine" (the entry that opened the setup).
test.fail("returning from the nutrition setup gives focus back to the entry that opened it", async ({ page }) => {
  await clearStorage(page);
  await reachMakeItYours(page);
  await page.getByTestId("fm-make-it-yours-start").click();
  await expect(page.getByTestId("nutrition-setup")).toBeVisible();
  await page.getByTestId("ns-back").click();
  await expect(page.getByTestId("fm-make-it-yours")).toBeVisible();
  await expect(page.getByTestId("fm-make-it-yours-start")).toBeFocused();
});

test("320 px keeps the stage, the character and the controls", async ({ page }) => {
  await page.setViewportSize(SMALL);
  await clearStorage(page);
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await settle(page);

  const stage = page.getByTestId("lf-stage");
  const box = (await stage.boundingBox())!;
  // The stage fits the phone width.
  expect(box.width).toBeLessThanOrEqual(320);
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(overflow.doc).toBeLessThanOrEqual(320);
  expect(overflow.viewport).toBe(320);
  // The controls are reachable.
  await expect(page.getByTestId("fm-get-started")).toBeVisible();
  await page.screenshot({ path: `${VER}/08-320-welcome.png`, fullPage: true });
});

// PRODUCT BUG (candidate): the welcome stage is full-bleed at 320 px (no side gutter); the 280 px width was set for the removed mike-stage.
test.fail("320 px welcome stage keeps a 280 px width", async ({ page }) => {
  await page.setViewportSize(SMALL);
  await clearStorage(page);
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await settle(page);
  const box = (await page.getByTestId("lf-stage").boundingBox())!;
  expect(Math.round(box.width)).toBe(280);
});

test("a second save is a second event: the confirmation replays and the reward is new", async ({ page }) => {
  await clearStorage(page);
  await seedOneEntry(page);
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await page.getByTestId("ql-pick").first().click();
  await expect(page.getByTestId("quick-log-commit").last()).toBeVisible();
  await page.getByTestId("quick-log-commit").last().click();
  await expect(page.getByTestId("undo-confirmation")).toBeVisible();
  const first = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!).diary.length);
  expect(first).toBe(2);

  // Save again: the confirmation enters again for the new rows.
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await page.getByTestId("ql-pick").first().click();
  await page.getByTestId("quick-log-commit").last().click();
  await expect(page.getByTestId("undo-confirmation")).toBeVisible();
  const entries = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!).diary.length);
  expect(entries).toBe(3);
});
