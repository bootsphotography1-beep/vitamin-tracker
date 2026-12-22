import { expect, type Page } from "@playwright/test";

/** Shared phone seed for the Train and Trends redesign spec. Not a test itself.
 *  A year of push / pull / legs training, a saved routine, a diary, weigh-ins,
 *  sleep and 100 Apple Health workouts, all made up and all local. */

export const TODAY = "2026-12-22";
const NOW = new Date(2026, 11, 22, 17, 30);

export interface SeedOptions {
  dark?: boolean;
  locale?: string;
  reduced?: boolean;
  /** Leave the lift history empty (first visit). */
  empty?: boolean;
  health?: boolean;
  /** Workout in progress, merged over the default draft. */
  lifts?: { exerciseId: string; sets?: number; planned?: { weight: string; reps: string }[]; id?: string }[];
  draft?: Record<string, unknown>;
  storage?: Record<string, unknown>;
}

export async function openMike(page: Page, options: SeedOptions = {}) {
  const { dark = true, locale = "en", reduced = false } = options;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light", reducedMotion: reduced ? "reduce" : "no-preference" });
  await page.clock.install({ time: NOW });
  await page.route(/posthog/, r => r.abort());
  await page.addInitScript(({ o, locale }) => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const today = new Date(2026, 11, 22, 12);
    const back = (n: number) => { const d = new Date(today); d.setDate(d.getDate() - n); return d; };
    // Small repeatable wobble, so the charts look lived in and never change between runs.
    const wobble = (n: number) => Math.sin(n * 12.9898) * .5 + Math.sin(n * 4.1414) * .5;

    if (o.health !== false && !o.empty) {
      localStorage.setItem("bloom:apple-health-enabled:v1", "true");
      const kinds = ["Run", "Walk", "Cycling", "Strength training", "Yoga"];
      const workouts = Array.from({ length: 100 }, (_, i) => {
        const start = back(i * 2 + 1);
        start.setHours(7, 10);
        const seconds = 1500 + (i % 5) * 420;
        return { id: "983A53C8-0000-4000-8000-" + String(i).padStart(12, "0"), type: kinds[i % 5], source: "Apple Watch",
          start: start.toISOString(), end: new Date(start.getTime() + seconds * 1000).toISOString(), seconds,
          averageBpm: 118 + (i % 4) * 7, activeKcal: 180 + (i % 6) * 35 };
      });
      Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeHealth: {
        recentWorkouts: async () => ({ workouts }),
        sleepDuration: async ({ date }: { date: string }) => {
          const n = Math.round((today.getTime() - new Date(date + "T12:00").getTime()) / 86_400_000);
          return { minutes: n < 0 ? null : Math.round(432 + wobble(n) * 55) };
        },
      } } } });
    }
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("mike:language:v1", locale);

    const foods: [string, string, string, number][] = [
      ["breakfast", "usda-173905", "Oatmeal, cooked with water", 320], ["breakfast", "usda-170872", "Milk, low-fat 1%", 300],
      ["lunch", "usda-171477", "Chicken breast, roasted", 210], ["lunch", "usda-169704", "Brown rice, cooked", 280],
      ["dinner", "usda-171477", "Chicken breast, roasted", 170], ["dinner", "usda-171705", "Avocado, raw", 90],
      ["snacks", "usda-170567", "Almonds", 45], ["snacks", "usda-173944", "Banana", 118],
    ];
    const diary = o.empty ? [] : Array.from({ length: 84 }, (_, d) => d).filter(d => d % 9 !== 7).flatMap(d => foods
      .map(([meal, foodId, name, grams], i) => ({ id: `d${d}-${i}`, date: key(back(d)), meal, foodId, name,
        grams: Math.round(grams * (1 + wobble(d + i) * .22)), addedAt: i + 1 })));
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary, firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } }));
    if (!o.empty) localStorage.setItem("bloom:weight-log:v1", JSON.stringify(Array.from({ length: 48 }, (_, i) => {
      const at = back(i * 4);
      return { id: "w" + i, date: key(at), kg: Math.round((81.4 - i * .09 + wobble(i) * .35) * 10) / 10, recordedAt: at.toISOString() };
    })));

    type Lift = [string, number, number, number];
    const days: { name: string; lifts: Lift[] }[] = [
      { name: "Push day", lifts: [["barbell-bench-press", 60, 4, 8], ["incline-dumbbell-press", 22, 3, 10], ["machine-shoulder-press", 40, 3, 10], ["cable-triceps-pushdown", 25, 3, 12]] },
      { name: "Pull day", lifts: [["barbell-bent-over-row", 55, 4, 8], ["lat-pulldown", 50, 3, 10], ["t-bar-row", 35, 3, 10], ["dumbbell-bicep-curl", 12, 3, 12]] },
      { name: "Leg day", lifts: [["barbell-back-squat", 80, 4, 6], ["leg-press", 120, 3, 10], ["seated-leg-curl", 35, 3, 12], ["standing-calf-raise", 60, 4, 12]] },
    ];
    const sessions = [];
    let n = 0;
    for (let d = 362; d >= 1 && !o.empty; d--) {
      const at = back(d);
      const on = [1, 3, 5].includes(at.getDay()) ? wobble(d) > -.72 : at.getDay() === 6 && wobble(d * 3) > .45;
      if (!on || (d > 214 && d < 226)) continue;
      const day = days[n % 3], grow = 1 + (362 - d) / 362 * .34;
      at.setHours(17, 5);
      const end = new Date(at.getTime() + (52 + Math.round(wobble(d) * 9)) * 60_000).toISOString();
      sessions.push({ id: "s" + n, name: day.name, date: key(at), startedAt: at.toISOString(), endedAt: end, updatedAt: end,
        editVersion: 1, deletedAt: null, deload: false, customPlanId: n % 3 === 0 ? "plan-push" : undefined,
        exercises: day.lifts.map(([exerciseId, load, sets, reps]) => ({ exerciseId, sets: Array.from({ length: sets }, (_, s) => ({
          id: `s${n}-${exerciseId}-${s}`, kind: "working", completedAt: end, reps: Math.max(4, reps - (s > 1 ? 1 : 0) + Math.round(wobble(d + s))),
          load: { amount: Math.round(load * grow / 2.5) * 2.5, unit: "kg" } })) })) });
      n++;
    }
    const plan = { id: "plan-push", name: "Push day", unit: "kg", createdAt: "2026-01-02T10:00:00.000Z", updatedAt: "2026-01-02T10:00:00.000Z",
      exercises: days[0].lifts.map(([exerciseId, load, sets, reps], i) => ({ id: "pe-" + i, exerciseId,
        sets: Array.from({ length: sets }, (_, s) => ({ id: `ps-${i}-${s}`, weight: String(Math.round(load * 1.32 / 2.5) * 2.5), reps: String(reps), rest: 90 })) })) };
    const row = (id: string, planned?: { weight: string; reps: string }) => ({ id, weight: planned?.weight ?? "", reps: planned?.reps ?? "", kind: "working", rest: 90 });
    const draft = o.lifts && { id: "draft-1", name: "Push day", unit: "kg", start: today.getTime() + 17 * 60_000 + 4.6 * 3_600_000,
      lifts: o.lifts.map((l, i) => { const id = l.id ?? "lift-" + i; return { id, rows: Array.from({ length: l.sets ?? 3 }, (_, r) => row(`${id}-${r}`, l.planned?.[r])),
        slot: { id: "pe-" + i, exerciseId: l.exerciseId, role: "main", sets: l.sets ?? 3, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" } }; }),
      ...o.draft };
    localStorage.setItem("mike:coach:v1", JSON.stringify({ v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions, dismissed: [], resets: {},
      plans: o.empty ? [] : [plan], draft,
      settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
        equipment: ["barbell", "dumbbell", "bench", "cable", "machine", "smith-machine", "ez-bar", "trap-bar", "pull-up-bar", "bodyweight", "kettlebell"], excludedExercises: [], restTimerSound: true } }));
    for (const [k, v] of Object.entries(o.storage ?? {})) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  }, { o: options, locale });
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
}

/** The main tabs, by their order in the dock (Today, Trends, Train), so every language works. */
export async function openTab(page: Page, tab: "Trends" | "Train") {
  await page.locator(".ms-dock .nav-item, nav.bottom-nav .nav-item").nth(tab === "Trends" ? 1 : 2).click();
  await expect(page.locator(tab === "Train" ? ".tr-hub" : "[data-testid=charts-title]")).toBeVisible();
  await page.waitForTimeout(700);
}

/** Saves a screenshot only when SHOTS_DIR is set, once running motion has settled. */
export async function shot(page: Page, name: string, settle = 700) {
  if (!process.env.SHOTS_DIR) return;
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
}
