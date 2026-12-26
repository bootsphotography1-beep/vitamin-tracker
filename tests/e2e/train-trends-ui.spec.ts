import { expect, test, type Page } from "@playwright/test";
import { openMike, openTab, shot, type SeedOptions } from "./trainTrendsSeed";

/** Train and Trends redesign, on a 390×844 phone. Set SHOTS_DIR to save every state as a picture. */
const THEMES = [["dark", true], ["light", false]] as const;
const PUSH = [
  { exerciseId: "barbell-bench-press", sets: 4 }, { exerciseId: "incline-dumbbell-press" },
  { exerciseId: "machine-shoulder-press" }, { exerciseId: "cable-triceps-pushdown" },
];
const card = (page: Page, name: string) => page.locator(".tr-lift").filter({ has: page.getByRole("button", { name, exact: true }) });

async function openLogger(page: Page, options: SeedOptions = {}) {
  await openMike(page, { lifts: PUSH, draft: { customPlanId: "plan-push" }, ...options });
  await openTab(page, "Train");
  await page.getByTestId("train-start-card").getByRole("button", { name: "Resume workout" }).click();
  await expect(page.getByRole("dialog", { name: "Workout" })).toBeVisible();
  await page.waitForTimeout(500);
}
/** Scrolls the nearest scroller so the element sits near the top. */
async function toTop(page: Page, selector: string, gap = 90) {
  await page.locator(selector).first().evaluate((el, gap) => {
    let n = el.parentElement;
    while (n && !/auto|scroll/.test(getComputedStyle(n).overflowY)) n = n.parentElement;
    if (n) n.scrollTop += el.getBoundingClientRect().top - gap;
  }, gap);
  await page.waitForTimeout(900);
}

for (const [theme, dark] of THEMES) test.describe(theme, () => {
  test("home is three blocks", async ({ page }) => {
    await openMike(page, { dark });
    await openTab(page, "Train");
    const hub = page.locator(".tr-hub");
    await expect(hub.locator("> .tr-card")).toHaveCount(3);
    await expect(hub.getByRole("button", { name: /^Start/ })).toHaveCount(1);
    await shot(page, `home-${theme}`, 1500);
    await toTop(page, "[data-testid=train-week-card]", 200);
    await shot(page, `home-scrolled-${theme}`);
    await page.getByTestId("train-week-muscles").click();
    await expect(page.getByTestId("train-muscle-map")).toBeVisible();
    await shot(page, `muscle-map-${theme}`, 1100);
    await page.locator(".tr-hist-back").click();
    await page.getByTestId("train-history-card").click();
    await shot(page, `history-${theme}`);
    await page.getByTestId("train-history-source").getByRole("button", { name: "Apple Health" }).click();
    await expect(page.getByTestId("train-health-status")).toContainText("100 recent workouts");
    await shot(page, `history-apple-health-${theme}`);
  });

  test("1 next target gives way to typing", async ({ page }) => {
    await openLogger(page, { dark });
    const bench = card(page, "Barbell bench press");
    await expect(bench.getByTestId("next-target")).toContainText("Next");
    await shot(page, `d1-next-target-${theme}`);
    await bench.getByLabel(/reps 1$/).click();
    await page.keyboard.type("6");
    await expect(bench.getByLabel(/reps 1$/)).toHaveValue("6");
    await expect(bench.getByTestId("next-target")).toHaveCount(0);
    await shot(page, `d1-typed-${theme}`);
  });

  test("2 routine update", async ({ page }) => {
    const set = (weight: string, reps: string) => ({ weight, reps });
    await openLogger(page, { dark, lifts: [
      { exerciseId: "dumbbell-bench-press", sets: 4, planned: [set("32", "9"), set("32", "8"), set("32", "8"), set("32", "8")] },
      { exerciseId: "incline-dumbbell-press", sets: 3, planned: [set("30", "10"), set("30", "10"), set("30", "9")] },
      { exerciseId: "machine-shoulder-press", sets: 4, planned: [set("55", "10"), set("55", "10"), set("55", "9"), set("52.5", "10")] },
    ] });
    for (const button of await page.getByRole("button", { name: /^Complete set/ }).all()) await button.click();
    await page.getByRole("button", { name: "Finish" }).click();
    const update = page.getByTestId("routine-update");
    await expect(update).toBeVisible();
    await shot(page, `d2-routine-update-${theme}`, 1600);
    await update.getByRole("button", { name: "Update routine" }).click();
    await expect(update).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).plans[0].exercises.map((e: { exerciseId: string }) => e.exerciseId));
    expect(saved).toEqual(["dumbbell-bench-press", "incline-dumbbell-press", "machine-shoulder-press", "cable-triceps-pushdown"]);
    await shot(page, `d2-routine-updated-${theme}`);
  });

  test("3 Not now dismisses the offer without importing", async ({ page }) => {
    await openMike(page, { dark, empty: true });
    await openTab(page, "Train");
    const prompt = page.getByTestId("train-import-prompt");
    await prompt.getByRole("button", { name: "Not now" }).click();
    await expect(prompt).toHaveCount(0);
    await expect(page.getByTestId("train-start-card")).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const { importPromptSeen, sessions } = JSON.parse(localStorage.getItem("mike:coach:v1")!);
      return [importPromptSeen, sessions.length];
    })).toEqual([true, 0]);
  });

  test("3 import from another app", async ({ page }) => {
    await openMike(page, { dark, empty: true });
    await openTab(page, "Train");
    await expect(page.getByTestId("train-import-prompt")).toBeVisible();
    await shot(page, `d3-prompt-${theme}`, 1200);
    await page.getByRole("button", { name: /Bring your past workouts/ }).click();
    await shot(page, `d3-choose-app-${theme}`);
    await page.getByRole("button", { name: "Strong" }).click();
    await shot(page, `d3-steps-strong-${theme}`);
    const rows = ["Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE"];
    for (let i = 0; i < 48; i++) {
      const at = new Date(2026, 6, 2 + i * 3, 18, 5);
      const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")} 18:05:00`;
      const lifts = i % 2 ? ["Bench Press (Barbell)", "Lat Pulldown (Cable)", "Pec Deck Drop Machine"] : ["Squat (Barbell)", "Leg Press", "Seated Leg Curl (Machine)", "Bicep Curl (Dumbbell)"];
      for (const lift of lifts) for (let s = 1; s < 4; s++) rows.push(`${day},"${i % 2 ? "Upper" : "Lower"}",1h 2m,"${lift}",${s},${40 + i},${8},0,0,"","",`);
    }
    await page.getByTestId("workout-import-file").setInputFiles({ name: "strong.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    await expect(page.getByRole("heading", { name: "Ready to add" })).toBeVisible();
    await shot(page, `d3-preview-${theme}`, 900);
    await page.getByRole("button", { name: "Add 48 workouts" }).click();
    await expect(page.getByRole("heading", { name: "48 workouts added" })).toBeVisible();
    await shot(page, `d3-done-${theme}`, 900);
  });

  test("5 what goes on the bar, machine, pin and in each hand", async ({ page }) => {
    await openLogger(page, { dark, lifts: [PUSH[0], PUSH[1], { exerciseId: "leg-press" }, PUSH[3]] });
    const bench = card(page, "Barbell bench press");
    await expect(bench.getByTestId("load-helper")).toContainText("per side");
    await bench.locator(".tr-load").click();
    await shot(page, `d5-barbell-${theme}`);
    await bench.getByRole("radio", { name: /15 kg/ }).click();
    await toTop(page, ".tr-lift:has([data-kind=dumbbell])");
    await shot(page, `d5-dumbbell-cable-${theme}`);
    const press = card(page, "Leg press");
    await press.locator(".tr-load").click();
    await press.getByRole("radio", { name: "Hammer Strength" }).click();
    await expect(press.getByRole("radio", { name: "ISO-Lateral Leg Press" })).toBeChecked();
    const resistance = press.getByLabel("Empty machine weight");
    await expect(resistance).toHaveAttribute("placeholder", "18.14");
    await press.getByRole("radio", { name: "Linear Leg Press", exact: true }).click();
    await expect(resistance).toHaveAttribute("placeholder", "53.52");
    await press.getByRole("radio", { name: "ISO-Lateral Leg Press" }).click();
    await toTop(page, ".tr-lift:has([data-kind=plate-loaded-machine])");
    await expect(press.locator(".tr-load-text")).toContainText("per side");
    await shot(page, `d5-machine-${theme}`);
    await expect(page.locator("[data-kind=dumbbell], [data-kind=cable]").filter({ hasText: "per side" })).toHaveCount(0);
  });

  test("6 trends", async ({ page }) => {
    await openMike(page, { dark });
    await openTab(page, "Trends");
    /** Opens a square and waits for its card. */
    const open = async (id: string) => {
      await page.getByTestId(id).click();
      const card = page.getByTestId(`${id}-expanded`);
      await expect(card).toBeVisible();
      return card;
    };
    const close = async (id: string) => {
      await page.getByTestId(`${id}-expanded`).getByRole("button", { name: "Close" }).click();
      await expect(page.getByTestId(`${id}-overlay`)).toHaveCount(0);
    };
    await toTop(page, "[data-testid=trends-lifts]", 300);
    await shot(page, `d6-squares-${theme}`, 1100);
    const lifts = await open("trends-lifts");
    const metric = page.getByTestId("trends-lift-metric");
    await expect(metric.getByRole("button", { name: "Top set" })).toHaveAttribute("aria-pressed", "true");
    await shot(page, `d6-lifts-${theme}`, 1100);
    await metric.getByRole("button", { name: "Est. 1RM" }).click();
    await lifts.getByRole("button", { name: /Barbell bent-over row/ }).click();
    await expect(page.getByTestId("lift-trend-page")).toBeVisible();
    await page.getByTestId("lift-trend-range").getByRole("button", { name: "1Y" }).click();
    await shot(page, `d6-lift-page-${theme}`, 1400);
    await page.getByTestId("lift-trend-page").getByRole("button", { name: "Back" }).click();
    await expect(page.getByTestId("lift-trend-page")).toHaveCount(0);
    await close("trends-lifts");
    await toTop(page, "[data-testid=trends-training-overlay]");
    for (const [name, id] of [["Weight", "weight"], ["Sleep", "sleep"], ["Protein", "protein"], ["Calories", "calories"]]) {
      await page.getByTestId("trends-overlay-metric").getByRole("button", { name }).click();
      await shot(page, `d6-overlay-${id}-${theme}`, 1100);
    }
    await open("trends-muscle-focus");
    await expect(page.getByTestId("trends-muscle-focus-period")).toBeVisible();
    await shot(page, `d6-muscle-focus-${theme}`, 1100);
    await close("trends-muscle-focus");
    const year = await open("trends-consistency");
    await shot(page, `d6-consistency-${theme}`, 1100);
    await year.locator("button[data-mark=lift]").nth(20).click();
    await expect(page.locator(".tr-pushed-workout h1")).toBeVisible();
    await shot(page, `d6-consistency-opened-${theme}`, 900);
  });
});

test.describe("4 quick swap", () => {
  for (const rest of [false, true]) test(`toast clears Add exercise and dismisses on swap (rest=${rest})`, async ({ page }) => {
    await openLogger(page, { lifts: [{ ...PUSH[0], planned: [{ weight: "60", reps: "8" }] }, ...PUSH.slice(1)] });
    await page.addStyleTag({ content: ":root { --safe-bottom: 34px !important; }" });
    if (rest) {
      await page.locator(".tr-check-btn").first().click();
      await expect(page.getByTestId("workout-rest-bar")).toHaveAttribute("data-state", "open");
    }
    const list = page.locator(".tr-logger .tr-scroll");
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const add = page.getByTestId("workout-add-exercise");
    const before = await add.boundingBox();
    const more = page.locator(".tr-lift").last().getByRole("button", { name: /^Options for/ });
    await more.click();
    await page.getByTestId("exercise-menu-quick-swap").click();
    await page.locator(".tr-qs-idea").first().click();
    const toast = page.getByTestId("undo-toast");
    await expect(toast).toContainText("Quick swap saved");
    await expect(toast).toHaveCSS("opacity", "1");
    expect(await add.boundingBox()).toEqual(before);
    const box = (await toast.boundingBox())!;
    expect(before!.y + before!.height).toBeLessThan(box.y);
    const floor = rest ? (await page.getByTestId("workout-rest-bar").boundingBox())!.y : page.viewportSize()!.height - 34;
    expect(box.y + box.height).toBeLessThan(floor);
    await more.click();
    await expect(toast).toHaveAttribute("data-state", "open");
    await page.getByTestId("exercise-menu-swap").click();
    await expect(page.locator(".tr-picker")).toBeVisible();
    await expect(toast).toHaveCount(0, { timeout: 1000 });
  });

  for (const [theme, dark] of THEMES) test(`fold-out in ${theme}`, async ({ page }) => {
    await openLogger(page, { dark });
    const bench = card(page, "Barbell bench press");
    const more = bench.getByRole("button", { name: /^Options for/ });
    await more.click();
    const toggle = page.getByTestId("exercise-menu-quick-swap");
    await expect(toggle).toContainText("Add quick swap");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("menuitem", { name: "All exercises" })).toHaveCount(0);
    await page.getByTestId("exercise-menu-quick-swap").click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".tr-qs-drawer")).toHaveCSS("transition-timing-function", "cubic-bezier(0.65, 0, 0.35, 1), ease");
    await shot(page, `d4-quick-swap-fold-${theme}-unset`);
    await page.getByRole("menuitem", { name: "All exercises" }).click();
    const picker = page.locator(".tr-picker");
    await expect(picker.getByRole("heading", { name: "Choose a quick swap for Barbell bench press" })).toBeVisible();
    await picker.getByRole("searchbox").fill("dumbbell bench");
    await shot(page, `d4-quick-swap-picker-${theme}`);
    await picker.getByRole("button", { name: "Dumbbell bench press", exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(page.getByText("Quick swap saved", { exact: true }).first()).toBeHidden({ timeout: 8000 });
    await more.click();
    await expect(page.getByTestId("exercise-menu-quick-swap")).toHaveAccessibleName("Quick swap for Dumbbell bench press");
    await page.getByTestId("exercise-menu-quick-swap").click();
    await shot(page, `d4-quick-swap-fold-${theme}-saved`);
    await page.locator(".tr-qs-idea[data-saved]").click();
    await expect(card(page, "Dumbbell bench press")).toBeVisible();
    await expect(bench).toHaveCount(0);
    await shot(page, `d4-quick-swap-swapped-${theme}`);
  });
});
