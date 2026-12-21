import { expect, test, type Page } from "@playwright/test";

test.use({ hasTouch: true });

async function seed(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "sprig", glp1: "no", glp1Schedule: null, introDone: true, agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-test", refreshToken: "local-refresh", expiresAt: Date.now() + 3600000,
      user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "tester@example.invalid", foundingPremiumClaimedAt: claimed },
    }));
    localStorage.setItem("mike:entitlements:v1", JSON.stringify({
      userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", fetchedAt: Date.now(),
      rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }],
    }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  // Navigation waits get an explicit timeout: tests set a tight default (7 s)
  // before seeding, but a cold Vite dev server can take longer to transform
  // the module graph on the first load. No assertion is relaxed.
  await page.goto("/", { timeout: 30000 });
  await expect(page.getByTestId("ms-add-button")).toBeVisible({ timeout: 15000 });
}

async function checkLayout(page: Page, label: string) {
  await page.waitForTimeout(320);
  const overflow = await page.locator(".tr-completion, .tr-hist-card, .local-log, .local-log .tr-scroll, .local-item, .tr-hr-fold, .tr-logger .tr-lift, .mike-undo-toast--train, .v7-when-sheet, .v7-connect, .agent-workouts, .agent-review").evaluateAll(nodes =>
    nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className));
  expect(overflow).toEqual([]);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + "/" + label + ".png" });
}

for (const [width, height, dark] of [[320, 568, false], [390, 844, true]] as const) {
  test("local meal, Vision review and Train at " + width, async ({ page }) => {
    test.setTimeout(45000);
    page.setDefaultTimeout(7000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.emulateMedia({ colorScheme: dark ? "dark" : "light", reducedMotion: dark ? "reduce" : "no-preference" });
    await seed(page, width, height);
    // Quick log requires an active Premium week when QUICK_LOG_ENABLED is on.
    await page.evaluate(() => {
      const key = "mike:coach:v1";
      const training = JSON.parse(localStorage.getItem(key)!);
      training.earnedOn = new Date().toLocaleDateString("sv-SE");
      localStorage.setItem(key, JSON.stringify(training));
    });
    await page.reload({ timeout: 30000 });
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-quick-log").click();
    const field = page.locator(".local-log:not(.mike-exit-ghost) textarea");
    await page.evaluate(() => {
      const phases: string[] = [];
      document.addEventListener("transitionrun", event => {
        const node = event.target;
        if (node instanceof HTMLElement && node.matches(".local-log .mike-inline-reveal")) {
          phases.push(node.dataset.state + "-" + event.propertyName);
          document.body.dataset.folds = phases.join(" ");
        }
      });
    });
    // Match the reduced visible height above the iOS keyboard.
    await page.locator(".local-log:not(.mike-exit-ghost)").evaluate(el => el.style.setProperty("--vv-visible", "440px"));
    await field.fill("ban");
    await expect(page.locator(".local-options button").first()).toBeVisible();
    await expect(page.locator(".local-options button").first()).toBeInViewport({ ratio: 0.99 });
    await checkLayout(page, width + "-suggest");
    await page.locator(".local-options button").first().click();
    await expect(field).toHaveValue(/Banana /i);
    await page.locator(".local-log:not(.mike-exit-ghost)").evaluate(el => el.style.removeProperty("--vv-visible"));
    await expect(page.locator(".local-options")).toHaveCount(0);
    const folds = await page.locator("body").getAttribute("data-folds");
    if (!dark) {
      expect(folds).toContain("open-grid-template-rows");
      expect(folds).toContain("closing-grid-template-rows");
    } else {
      expect(folds ?? "").not.toContain("transform");
    }
    await field.fill("2 eggs and a banana for breakfast");
    await page.locator(".tab-count").click();
    await expect(page.locator(".local-item")).toHaveCount(2);
    await checkLayout(page, width + "-meal");
    await page.locator(".local-item input").first().fill("0");
    await expect(page.locator(".tab-done")).toBeDisabled();
    await expect(field).toHaveValue("2 eggs and a banana for breakfast");
    await page.locator(".local-item input").first().fill("100");
    await page.getByTestId("local-log-when").locator("button").first().click();
    const sheet = page.getByTestId("local-log-when-sheet");
    await sheet.getByRole("radio", { name: "Lunch" }).click();
    await checkLayout(page, width + "-when");
    await sheet.getByRole("button", { name: "Done" }).click();
    await page.locator(".local-item [role=checkbox]").first().click();
    await page.locator(".tab-done").click();
    await expect(page.locator(".local-log:not(.mike-exit-ghost)")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toMatchObject([{ meal:"lunch", foodId:"usda-173944" }]);
    await page.evaluate(async () => {
      const modulePath = "/src/lib/mikeFeatures.ts";
      (await import(modulePath)).setMealPhotosEnabled(true);
    });
    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-quick-log").click();
    await page.evaluate(() => {
      const results = [{ status: "permission_denied" }, { status: "cancelled" },
        { status: "analyzed", labels: [] },
        { status: "analyzed", labels: [{ identifier:"banana", confidence:0.91 }], suggestedAnchorId:"palm", suggestedFineTunePercent:0 }];
      Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate: async () => results.shift() } } } });
    });
    await button("Take photo").click();
    await expect(page.locator(".local-feedback")).toContainText("camera access");
    await button("Library").click();
    await expect(page.locator(".local-feedback")).toHaveCount(0);
    await button("Library").click();
    await expect(page.locator(".local-feedback")).toContainText("No food recognized");
    await button("Library").click();
    await button("Fix results").click();
    await page.locator(".local-item input").first().fill("123");
    await checkLayout(page, width + "-photo");
    await page.locator(".review-footer .mc-log-recipe").click();
    await expect(page.locator(".local-log:not(.mike-exit-ghost)")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toMatchObject([{ meal:"lunch" }, { grams:123, foodId:"usda-173944" }]);
    await expect(page.getByTestId("tab-change-notice")).toBeEmpty();
    await page.getByTestId("nav-tab-recommendations").click();
    await page.getByRole("button", { name: /Type a workout/ }).click();
    await field.fill("bench");
    await expect(page.locator(".local-options button").first()).toBeVisible();
    await field.fill("Bench press 60kg 3x8\nPush-ups 2x10");
    await button("Review workout").click();
    await expect(page.locator(".workout-preview strong")).toHaveCount(2);
    await checkLayout(page, width + "-workout");
    await button("Log workout").click();
    await expect(page.locator(".local-log:not(.mike-exit-ghost)")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).sessions)).toHaveLength(1);
    await expect(page.locator(".tr-completion")).toContainText("5 sets");
    await expect(page.locator(".tr-completion")).not.toContainText("1 min");
    await checkLayout(page, width + "-complete");
    await page.locator(".tr-completion").getByRole("button", { name:"Close", exact:true }).click();
    await page.getByRole("button", { name:"Past lifts", exact:true }).first().click();
    await expect(page.getByText("Quick log", { exact:true }).first()).toBeVisible();
    await checkLayout(page, width + "-history");
    await page.reload();
    await page.getByTestId("nav-tab-recommendations").click();
    await button("Train settings").click();
    await page.getByRole("switch", { name:"Detect sets from heart rate" }).click();
    await page.getByRole("radio", { name:"Bluetooth wearable" }).click();
    await checkLayout(page, width + "-strap");
    expect(errors).toEqual([]);
  });
}

test("MCP setup, workout review, retry, explicit sharing and revoke", async ({ page }) => {
  test.skip(process.env.VITE_AGENT_MCP_URL !== "https://mcp.test.invalid", "Uses only the local grant fixture.");
  page.setDefaultTimeout(8000);
  await seed(page, 320, 640);
  await page.evaluate(() => localStorage.setItem("mike:auth-session:v1", JSON.stringify({
    accessToken: "synthetic-only", refreshToken: "test-only", expiresAt: Date.now() + 3600000,
    user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.invalid", foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
  })));
  const writes: unknown[] = [];
  let clears = 0;
  await page.route("https://mcp.test.invalid/**", route => {
    const request = route.request();
    if (request.method() === "GET" && request.url().endsWith("/api/grants")) {
      return route.fulfill({ json: { grants:[{ id:"qa-grant",client_name:"Example assistant",scopes:["diary:read","diary:write","workout:read","workout:write"] }] } });
    }
    if (request.method() === "GET") return route.fulfill({ json:{ pending: {request_id:"workout-123",text:"Bench press 3x8 60kg"} } });
    if (request.method() === "PUT") writes.push(request.postDataJSON());
    if (request.method() === "DELETE" && request.url().endsWith("/workout") && clears++ === 0) return route.abort();
    return route.fulfill({ status:204 });
  });
  await page.reload();
  await page.getByTestId("header-profile-avatar").click();
  await page.getByTestId("open-connected-agents").click();
  const screen = page.getByTestId("connected-agents-screen");
  const action = (name:string) => screen.getByRole("button", { name, exact:true });
  await expect(screen).toContainText("https://mcp.test.invalid/mcp");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value: string) => { document.body.dataset.copied = value; },
    } });
  });
  await action("Copy server URL").click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", "https://mcp.test.invalid/mcp");
  await action("Refresh").click();
  await checkLayout(page, "agent");
  await action("Check for a workout").click();
  await action("Log workout today").scrollIntoViewIfNeeded();
  await checkLayout(page, "import");
  await action("Log workout today").click();
  await expect(action("Clear suggestion")).toBeVisible();
  await action("Clear suggestion").click();
  await action("Preview latest workout").click();
  expect(writes).toHaveLength(0);
  await action("Share with Example assistant").scrollIntoViewIfNeeded();
  await checkLayout(page, "sharing");
  await action("Share with Example assistant").click();
  await expect(screen).toContainText("Workout shared");
  expect(writes).toHaveLength(1);
  await page.emulateMedia({ colorScheme:"dark", reducedMotion:"reduce" });
  await action("Stop sharing").click();
  await expect(screen).toContainText("Shared summary removed");
  expect(writes[1]).toEqual({ summary:"" });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).sessions)).toHaveLength(1);
  await action("Revoke Example assistant").click();
  await action("Cancel").scrollIntoViewIfNeeded();
  await checkLayout(page, "revoke");
  await action("Cancel").click();
  await action("Revoke Example assistant").click();
  await page.getByTestId("agent-confirm-disconnect-qa-grant").click();
  await expect(screen).toContainText("No agents yet");
  await screen.getByRole("button", {name:"Back"}).click();
  await expect(page.getByTestId("open-connected-agents")).toBeVisible();
});

test("a heart rate recovery logs once, starts rest and supports Undo", async ({ page }) => {
  await seed(page, 320, 640);
  await page.evaluate(async () => {
    const modulePath = "/src/lib/train/workout.ts";
    const { initialTraining, startDraft, newLift } = await import(modulePath);
    const training = initialTraining();
    const lift = newLift("barbell-bench-press");
    Object.assign(lift.rows[0], { weight: "40", reps: "8" });
    training.settings.heartRate = { source: "health" };
    training.draft = { ...startDraft("kg"), lifts: [lift] };
    localStorage.setItem("mike:coach:v1", JSON.stringify(training));
  });
  await page.clock.install();
  await page.goto("/?mockHeartRate=1");
  await page.locator(".tr-bubble-main").click();
  await expect(page.getByText("Heart rate live", { exact:false }).first()).toBeVisible({timeout:8000});
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).draft);
  await page.clock.runFor(45000);
  expect((await draft()).lifts[0].rows[0].done).toBeFalsy();
  await page.clock.runFor(25000);
  const undo = page.getByTestId("undo-toast-action");
  await expect(undo).toBeVisible();
  await expect(page.locator(".tr-logger [data-auto-logged=true]")).toHaveCount(1);
  await expect(page.getByTestId("workout-rest-bar")).toBeVisible();
  expect((await draft()).timer.endAt).toBeGreaterThan(0);
  await checkLayout(page, "hr-auto-log");
  await undo.click();
  expect((await draft()).lifts[0].rows[0].done).toBeFalsy();
  expect((await draft()).timer).toBeUndefined();
  await page.getByRole("button", { name: "Complete set 1" }).click();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(page.locator(".tr-completion")).toBeVisible();
});

test("Start workout connects Apple Watch and logs heart rate recovery on an added exercise", async ({ page }) => {
  await seed(page, 390, 844);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.evaluate(() => {
    let started = false;
    const health = {
      heartRateStatus: async () => ({ needsRequest: true }),
      startHeartRate: async () => { throw Error("Unexpected Health query"); },
      startWatchHeartRate: async () => { started = true; },
      stopHeartRate: async () => { started = false; },
      addListener(name: string, receive: (reading: unknown) => void) {
        const listener = (event: Event) => { if (started) receive((event as CustomEvent).detail); };
        window.addEventListener(name, listener);
        return { remove: () => window.removeEventListener(name, listener) };
      },
    };
    Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeHealth: health } } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByTestId("nav-tab-recommendations").click();
  await button("Train settings").click();
  await page.getByRole("switch", { name: "Detect sets from heart rate" }).click();
  await page.getByRole("radio", { name: "Apple Watch" }).click();
  await page.locator(".tr-detail-back").click();
  await button("Start workout").click();
  await expect(page.locator(".tr-hr-status")).toHaveText("Waiting for Apple Watch");
  await page.getByTestId("workout-add-exercise").click();
  await page.getByPlaceholder("Search exercises").fill("bench press");
  await button("Barbell bench press").click();
  await button("Add 1 exercise").click();
  await page.clock.install();
  await page.evaluate(() => {
    [74, 75, 76, 95, 116, 123, 125, 123, 111, 99, 90, 83, 80].forEach((bpm, index) => {
      setTimeout(() => window.dispatchEvent(new CustomEvent("heartRate", {
        detail: { t: Date.now(), bpm },
      })), index * 4000);
    });
  });
  await page.clock.runFor(49000);
  await expect(button("Complete set 1")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Complete set 2")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".tr-hr-missing")).toBeVisible();
  await checkLayout(page, "watch-recovery");
  await page.getByLabel("Barbell bench press weight 1").fill("60");
  await page.getByLabel("Barbell bench press reps 1").fill("8");
  await expect(page.locator(".tr-hr-missing")).toBeHidden();
  await page.reload();
  await page.locator(".tr-bubble-main").click();
  await expect(button("Complete set 1")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Barbell bench press weight 1")).toHaveValue("60");
});
