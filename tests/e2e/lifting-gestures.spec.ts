import { test, expect, type Page } from "@playwright/test";
import { seedSignedIn } from "./boneMonoSeed";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" });
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(5000);
  await page.route(/^https?:\/\/(?!localhost:)/, r => r.abort());
  await page.addInitScript(() => {
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify({
      version: 1, calorieMode: "manual", manualCalories: 2000, goal: "maintain",
      macroSplit: { protein: .28, carbohydrates: .45, totalFat: .27 },
    }));
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
  });
  await seedSignedIn(page);
});
async function shot(page: Page, name: string) {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + "/" + name + ".png" });
}
async function hold(page: Page, x: number, y: number, dx: number, dy = 0) {
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove", progress: number) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: [{ x: x + dx * progress, y: y + dy * progress, id: 1 }]
  });
  await touch("touchStart", 0);
  for (let i = 1; i <= 8; i++) await touch("touchMove", i / 8);
  await page.waitForTimeout(180);
  return async () => {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
    await page.waitForTimeout(450);
  };
}

test("Today expands in place and the week owns both directions", async ({ page }) => {
  await page.getByTestId("today-kcal").click();
  await page.locator('[data-macro="protein"] .macro-hit').click();
  await expect(page.locator(".today-sources")).toContainText("Chicken");
  await page.waitForTimeout(400);
  await page.locator(".mike-bento-score").evaluate(el => el.scrollIntoView({block:"start"}));
  await page.waitForTimeout(450);
  const rows = page.locator(".macro-hit");
  await expect(rows).toHaveCount(3);
  await expect(rows.locator(".today-macro-track")).toHaveCount(3);
  const boxes = await rows.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
  expect(boxes[0].width).toBeGreaterThan(245);
  expect(boxes[0].bottom).toBeLessThanOrEqual(boxes[1].top);
  expect(boxes[1].bottom).toBeLessThanOrEqual(boxes[2].top);
  await shot(page, "today-expanded");
  for (const [index, label] of [[1, "Carbs"], [2, "Fat"]] as const) {
    await rows.nth(index).tap();
    await expect(rows.nth(index)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".today-sources")).toContainText(label);
    await expect(page.locator(".today-source-fill").first()).toBeVisible();
  }
  await page.getByTestId("score-stage").click();
  await page.locator(".mike-week").scrollIntoViewIfNeeded();
  await page.waitForTimeout(450);
  const box = (await page.locator(".mike-week").boundingBox())!;
  const release = await hold(page, 290, box.y + box.height / 2, -163, 6);
  await expect(page.locator(".mike-pager-neighbor")).toHaveCount(0);
  await shot(page, "week-drag");
  await release();
  await expect(page.locator(".mike-week-day.is-selected")).toHaveAttribute("data-date", "2026-12-02");
  await shot(page, "week-back");
  await (await hold(page, 95, box.y + box.height / 2, 160))();
  await expect(page.locator(".mike-week-day.is-selected")).toHaveAttribute("data-date", "2026-12-09");
});

test("Profile holds its parent underneath and pops just one level", async ({ page }) => {
  await page.getByRole("button", { name: "Profile and settings" }).click();
  const row = page.getByTestId("open-apple-health");
  const settleProfile = async () => {
    await expect(row).toBeVisible();
    await row.evaluate(async el => {
      // The lazy Profile route may still be entering when its rows first appear.
      const animations = document.getAnimations().filter(a => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        return target?.contains(el) && a.effect?.getTiming().iterations !== Infinity;
      });
      await Promise.allSettled(animations.map(a => a.finished));
    });
  };
  await settleProfile();
  const originalY = (await row.boundingBox())!.y;
  await row.click();
  await page.waitForTimeout(450);
  await (await hold(page, 9, 340, 58, 10))();
  await expect(page.locator(".mike-stack-parent, .mike-stack-front")).toHaveCount(0);
  await expect(page.locator(".mike-slide-pane")).toContainText("Mike reads");
  const release = await hold(page, 9, 340, 205, 38);
  await shot(page, "profile-held");
  await expect(page.locator(".mike-stack-parent")).toContainText("Profile");
  await release();
  await expect(page.getByTestId("more-screen")).toBeVisible();
  await settleProfile();
  expect(Math.abs((await row.boundingBox())!.y - originalY)).toBeLessThan(1);
  await shot(page, "profile-return");
});

test("Train keeps its width and a diagonal edge swipe returns to Micros", async ({ page }) => {
  const tab = (name: string) => page.getByRole("button", { name, exact: true }).last().click();
  await tab("Train");
  await expect(page.locator(".tr-home")).toBeVisible();
  await page.waitForTimeout(500);
  const width = (await page.locator(".tr-home").boundingBox())!.width;
  await shot(page, "train");
  // Inspect the actual outgoing tab after Trends has restored its header.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const result = animate.call(this, frames, options);
      if (this.matches(".mike-blend-outgoing") && this.querySelector(".tr-home")) {
        const train = this.querySelector(".tr-home")!;
        document.body.dataset.outgoing = JSON.stringify([train.clientWidth, this.getBoundingClientRect().top]);
      }
      return result;
    };
  });
  const release = await hold(page, 68, 391, 145, 10);
  await shot(page, "train-trends-held");
  await release();
  await expect(page.getByRole("button", { name: "Trends", exact: true })).toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => JSON.parse(document.body.dataset.outgoing!))).toEqual([width, 0]);
  await page.waitForTimeout(400);
  await page.getByTestId("charts-card-micros-toggle").click();
  await expect(page.getByTestId("charts-card-micros-toggle")).toHaveAttribute("aria-expanded", "true");
  await page.getByTestId("charts-card-micros-details").click();
  await page.getByTestId("nutrient-table").getByText("Vitamin C", { exact: true }).first().click();
  await expect(page.getByTestId("nutrient-detail-page")).toBeVisible();
  await page.waitForTimeout(400);
  const end = await hold(page, 9, 293, 194, 64);
  await shot(page, "nutrient-held");
  await end();
  await expect(page.getByTestId("nutrient-detail-page")).toHaveCount(0);
  await expect(page.getByTestId("micros-detail-page")).toBeVisible();
  await page.locator('[data-testid="micros-detail-page"] .chart-detail-back').click();
  await page.waitForTimeout(400);
  const back = await hold(page, 315, 385, -145);
  await expect(page.locator(".mike-pager-neighbor .tr-home")).toBeAttached();
  expect(await page.locator(".mike-pager-neighbor .tr-home").evaluate(el => el.clientWidth)).toBe(width);
  await shot(page, "trends-train-held");
  await back();
});

test("CSV export guides expand in place beside the file picker", async ({ page }) => {
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await page.getByTestId("open-history-import").click();
  const picker = page.getByRole("button", { name: /Choose CSV/ });
  const hevy = page.getByRole("button", { name: "Hevy", exact: true });
  const cron = page.getByRole("button", { name: "Cronometer", exact: true });
  await expect(picker).toBeVisible();
  await page.waitForTimeout(400);
  expect((await picker.boundingBox())!.y).toBeLessThan((await hevy.boundingBox())!.y);
  await shot(page, "import-file-first");
  await hevy.tap();
  await expect(hevy).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".import-guide ol")).toContainText("Export Workouts");
  await page.waitForTimeout(350);
  await shot(page, "guide-hevy");
  await cron.tap();
  await expect(hevy).toHaveAttribute("aria-expanded", "false");
  await expect(cron).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".import-guide ol")).toHaveCount(1);
  await expect(page.locator(".import-guide ol")).toContainText("Export Food & Recipe Entries");
  await expect(page.locator(".import-guide ol")).toContainText("Export Daily Nutrition");
  await page.waitForTimeout(350);
  await shot(page, "guide-cronometer");
  await cron.tap();
  await expect(page.locator(".import-guide ol")).toHaveCount(0);
  const chosen = page.waitForEvent("filechooser");
  await picker.tap();
  await (await chosen).setFiles({ name: "unsupported.csv", mimeType: "text/csv", buffer: Buffer.from("Other,Data\n1,2") });
  await expect(page.locator(".history-import [role=alert]")).toBeVisible();
  await expect(page.locator(".import-review button")).toHaveCount(0);
});

test("German CSV help and confirmation fit a narrow phone with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.evaluate(() => localStorage.setItem("mike:language:v1", "de"));
  await page.reload();
  await page.getByTestId("header-profile-avatar").click();
  await page.getByTestId("open-history-import").click();
  await expect(page.locator(".import-file")).toContainText("Englische Spaltentitel");
  await page.getByRole("button", { name: "Cronometer", exact: true }).tap();
  await expect(page.locator(".import-guide ol")).toContainText("Tagessummen");
  const overflow = () => page.locator(".history-import").evaluate(el => el.scrollWidth - el.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(1);
  await shot(page, "guide-de-narrow");
  await page.locator(".history-import input").setInputFiles({
    name: "workouts-from-all-of-last-year-and-this-year.csv", mimeType: "text/csv",
    buffer: Buffer.from('title,start_time,end_time,exercise_title,set_index,set_type,weight_kg,reps\nPush,"30 Jun 2025, 19:56","30 Jun 2025, 20:58",Bench Press (Barbell),0,normal,60,10'),
  });
  await expect(page.locator(".import-review button")).toHaveText("1 Training importieren");
  expect(await overflow()).toBeLessThanOrEqual(1);
  await shot(page, "preview-de-narrow");
});

test("CSV preview, confirmation and re-import", async ({ page }) => {
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await page.getByTestId("open-history-import").click();
  const choose = (csv: string) => page.locator(".history-import input").setInputFiles({
    name: "export.csv", mimeType: "text/csv", buffer: Buffer.from(csv)
  });
  const csv = "Day,Time,Group,Food Name,Amount,Energy (kcal),Carbs (g),Fiber (g),Fat (g),Protein (g)\n" +
    "2026-12-05,08:05:00,Breakfast,Oatmeal,1 cup,150,27,4,3,5\n2026-12-06,12:30:00,Lunch,Chicken sandwich,1 serving,420,38,2,14,32";
  await choose(csv);
  await expect(page.locator(".import-review")).toContainText("Oatmeal");
  await expect(page.locator(".import-file")).toContainText("export.csv");
  await expect(page.locator(".import-review button")).toHaveText("Import 2 entries");
  await page.waitForTimeout(400);
  await shot(page, "import-preview");
  const entries = () => page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary.length);
  const before = await entries();
  await page.locator(".import-review button").click();
  await expect.poll(entries).toBe(before + 2);
  await choose(csv);
  await expect(page.locator(".import-review")).toContainText("Nothing new");
  await choose('title,start_time,end_time,exercise_title,set_index,set_type,weight_kg,reps\nPush,"30 Jun 2025, 19:56","30 Jun 2025, 20:58",Bench Press (Barbell),0,normal,60,10');
  await expect(page.locator(".import-review button")).toHaveText("Import 1 workout");
  await expect(page.locator(".import-record")).toContainText("1 set");
  await page.waitForTimeout(400);
  await shot(page, "import-hevy-preview");
  await page.locator(".import-review button").click();
  await page.reload();
  await expect.poll(entries).toBe(before + 2);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).sessions[0].exercises[0].sets[0].reps)).toBe(10);
});

test("workout header shows a live sample while scrolled", async ({ page }) => {
  await page.evaluate(async () => {
    const path = "/src/lib/train/workout.ts";
    const { initialTraining, startDraft, newLift } = await import(path);
    const training = initialTraining();
    training.settings.heartRate = { source: "health" };
    training.draft = { ...startDraft("kg"), lifts: ["barbell-bench-press","barbell-back-squat","leg-press","barbell-overhead-press"].map(id => newLift(id)) };
    localStorage.setItem("mike:coach:v1", JSON.stringify(training));
  });
  await page.reload();
  await page.locator(".tr-bubble-main").click();
  await expect(page.locator(".tr-live-bpm")).toHaveText("––");
  await page.waitForTimeout(450);
  await shot(page, "workout-no-signal");
  await page.goto("/?mockHeartRate=1");
  await page.locator(".tr-bubble-main").click();
  await expect(page.locator(".tr-live-bpm")).toHaveAttribute("data-live", "true");
  await page.locator(".tr-logger .tr-scroll").evaluate(el => el.scrollTop = 240);
  await page.waitForTimeout(500);
  await expect(page.locator(".tr-live-bpm")).toBeInViewport();
  await shot(page, "workout-test-sample");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const meter = (await page.locator(".tr-live-bpm").boundingBox())!;
    const finish = (await page.locator(".tr-header .tr-primary").boundingBox())!;
    expect(meter.x + meter.width).toBeLessThanOrEqual(finish.x);
    expect(Math.abs(meter.y - finish.y)).toBeLessThan(3);
    expect(finish.x + finish.width).toBeLessThanOrEqual(width);
    await expect(page.locator(".tr-hr-status")).toHaveCount(0);
  }
  await shot(page, "workout-narrow");
});
