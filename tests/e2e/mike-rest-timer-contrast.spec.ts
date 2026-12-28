import { expect, test, type Page } from "@playwright/test";

/* The rest timer's text against what is painted behind it: the exercise's rest control, the floating timer, and a logged set on its green row. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const row = (id: string, rest = 90) => ({ id, weight: "60", reps: "8", kind: "working", rest });
const lift = (id: string, exerciseId: string) => ({
  id, rows: [1, 2, 3].map(n => row(`${id}-${n}`)),
  slot: { id: `slot-${id}`, exerciseId, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" },
});

async function openLogger(page: Page, dark: boolean) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.addInitScript(({ lifts }) => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
      settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
        equipment: ["barbell"], excludedExercises: [], restTimerSound: true },
      draft: { id: "draft-1", name: "Push day", unit: "kg", start: Date.now() - 754_000, lifts },
    }));
  }, { lifts: [lift("a", "barbell-bench-press"), lift("b", "barbell-back-squat")] });
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.locator(".tr-bubble-main").tap();
  await expect(page.locator(".tr-logger")).toHaveAttribute("data-open", "true");
  await page.waitForTimeout(600);
}

/** WCAG contrast of the digits and the stopwatch in `selector`, over every fill behind them, blended back to front. */
const contrast = (page: Page, selector: string) => page.locator(selector).evaluate(el => {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const rgba = (color: string) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const fills: number[][] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    // A logged row's green is painted by its ::before.
    if (node.matches(".tr-set[data-done=true]")) fills.push(rgba(getComputedStyle(node, "::before").backgroundColor));
    fills.push(rgba(getComputedStyle(node).backgroundColor));
  }
  const behind = fills.reverse().reduce((under, over) => under.map((v, i) => over[i] * over[3] + v * (1 - over[3])), [255, 255, 255]);
  const light = (color: number[]) => color.slice(0, 3).map(v => v / 255)
    .reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), 0);
  const ratio = (ink: number[]) => {
    const [a, b] = [light(ink), light(behind)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  return { digits: ratio(rgba(getComputedStyle(el.querySelector(".odo-cell, b") ?? el).color)), label: ratio(rgba(getComputedStyle(el).color)),
    icon: el.querySelector("svg") ? ratio(rgba(getComputedStyle(el.querySelector("svg")!).color)) : 21 };
});
async function readable(page: Page, selector: string, state: string) {
  const { digits, label, icon } = await contrast(page, selector);
  console.log(state, digits.toFixed(2), label.toFixed(2), icon.toFixed(2));
  expect(digits, `${state} digits`).toBeGreaterThanOrEqual(4.5);
  expect(label, `${state} label`).toBeGreaterThanOrEqual(4.5);
  expect(icon, `${state} stopwatch`).toBeGreaterThanOrEqual(4.5);
}

/** The check mark against its own box. */
const checkReads = async (page: Page) => {
  const ratio = await page.locator("#a-1 .tr-check-btn").evaluate(el => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const light = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255)
        .reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), 0);
    };
    const [a, b] = [light(getComputedStyle(el).color), light(getComputedStyle(el, "::before").backgroundColor)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  console.log("logged check", ratio.toFixed(2));
  expect(ratio, "logged check").toBeGreaterThanOrEqual(3);
};

for (const dark of [true, false]) test(`the rest timer is easy to read in every state (${dark ? "dark" : "light"})`, async ({ page }) => {
  await openLogger(page, dark);
  const first = ".tr-lift-rest >> nth=0";
  await readable(page, first, "idle");
  await page.locator("#a-1 .tr-check-btn").tap();
  await expect(page.getByTestId("workout-rest-bar")).toHaveAttribute("data-state", "open");
  await page.waitForTimeout(500);
  await readable(page, first, "running");
  for (const [part, state] of [[".tr-kind-trigger", "logged set number"], [".tr-prev", "logged previous"], ["label input", "logged weight"], ["> input", "logged reps"], [".tr-check-btn", "logged check"]])
    if (part === ".tr-check-btn") await checkReads(page); else await readable(page, `#a-1 ${part}`, state);
  await readable(page, "#a-2 .tr-prev", "waiting previous");
  await readable(page, ".tr-glassbar-rest", "floating timer");
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/rest-${dark ? "dark" : "light"}.png` });
  const take = page.getByTestId("workout-rest-bar").getByRole("button", { name: "Take off 15 seconds" });
  for (let i = 0; i < 6; i++) await take.tap();
  await expect(page.getByTestId("workout-rest-bar")).toHaveCount(0, { timeout: 5000 });
  await readable(page, first, "finished");
});
