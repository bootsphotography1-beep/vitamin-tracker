/* The active workout at phone size, for before/after proof.
 *   npx vite --port 5391 --strictPort
 *   node qa/workout-logger/shots.mjs <outDir> [prefix] [baseURL]
 * Every state runs in its own page, a few at a time, so the set takes well under a minute. */
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const [out = "qa/workout-logger", prefix = "after", base = "http://localhost:5391"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

const LIFTS = ["leg-press", "machine-chest-press", "barbell-bench-press", "lat-pulldown", "push-up"];
const LAST = { "leg-press": [140, 10], "machine-chest-press": [45, 10], "barbell-bench-press": [82.5, 8], "lat-pulldown": [55, 9], "push-up": [0, 15] };

function seed({ lifts, last, history, done, locale, note }) {
  if (localStorage.getItem("seeded")) return;
  localStorage.setItem("seeded", "1");
  localStorage.setItem("mike:language:v1", locale);
  localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
    onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } }));
  const ago = new Date(Date.now() - 4 * 864e5).toISOString();
  const session = { id: "s-1", name: "Full body A", startedAt: ago, endedAt: ago, date: ago.slice(0, 10), deload: false, updatedAt: ago, editVersion: 1, deletedAt: null,
    exercises: lifts.map(id => ({ exerciseId: id, sets: [0, 1, 2].map(n => ({ id: `${id}-s${n}`, kind: "working", reps: last[id][1] - n,
      load: last[id][0] ? { amount: last[id][0], unit: "kg" } : null, completedAt: ago })) })) };
  const at = new Date(Date.now() - 60_000).toISOString();
  localStorage.setItem("mike:coach:v1", JSON.stringify({
    v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: history ? [session] : [], dismissed: [], resets: {}, plans: [],
    settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
      equipment: ["barbell", "machine", "cable", "bodyweight"], excludedExercises: [], restTimerSound: true },
    draft: { id: "draft-1", name: "Full body A", unit: "kg", start: Date.now() - (done ? 754_000 : 1000), reordered: true,
      lifts: lifts.map((id, l) => ({ id: `l${l}`, note: note && l === 0 ? "Seat 4, feet high" : undefined,
        rows: [0, 1, 2].map(n => ({ id: `l${l}-${n}`, kind: "working", rest: 120,
          ...(l * 3 + n < done ? { weight: String(last[id][0]), reps: String(last[id][1] - n), done: at } : { weight: "", reps: "" }) })),
        slot: { id: `slot-${l}`, exerciseId: id, role: "main", sets: 3, reps: { min: 6, max: 10 }, restSeconds: 120, targetRir: 2, progression: "double" } })) },
  }));
}

const phone = { width: 393, height: 852 };
const SHOTS = [
  { name: "empty", history: false, done: 0 },
  { name: "logged", history: true, done: 2, note: true },
  { name: "resting", history: true, done: 1, act: page => page.locator(".tr-check-btn").nth(1).click() },
  { name: "scrolled", history: true, done: 4, act: page => page.locator(".tr-logger .tr-scroll").evaluate(el => { el.scrollTop = 620; }) },
  { name: "end", history: true, done: 3, act: page => page.locator(".tr-logger .tr-scroll").evaluate(el => { el.scrollTop = el.scrollHeight; }) },
  { name: "typing", history: true, done: 1, act: page => page.locator("[data-set-keypad=decimal]").nth(1).click() },
  { name: "small-de", history: true, done: 2, locale: "de", size: { width: 320, height: 667 } },
];

const browser = await chromium.launch({ channel: "chrome" });
const jobs = SHOTS.flatMap(s => ["dark", "light"].map(theme => ({ ...s, theme })));
async function run(job) {
  const context = await browser.newContext({ viewport: job.size ?? phone, deviceScaleFactor: 3, colorScheme: job.theme, hasTouch: true, locale: "en-US" });
  const page = await context.newPage();
  await page.addInitScript(seed, { lifts: LIFTS, last: LAST, history: job.history, done: job.done, locale: job.locale ?? "en", note: job.note });
  await page.goto(base);
  await page.locator(".cold-start-splash").waitFor({ state: "detached", timeout: 20_000 });
  await page.locator(".tr-bubble-main").click();
  await page.waitForTimeout(900);
  if (job.act) { await job.act(page); await page.waitForTimeout(900); }
  const file = `${out}/${prefix}-${job.name}-${job.theme}.png`;
  await page.screenshot({ path: file });
  const over = await page.evaluate(() => [...document.querySelectorAll(".tr-logger, .tr-logger .tr-scroll, .tr-logger .tr-set, .tr-logger .tr-header, .tr-logger .tr-lift-head")]
    .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => `${el.className}#${el.id} ${el.scrollWidth}>${el.clientWidth}`));
  console.log(file, over.length ? `OVERFLOW ${over.slice(0, 4).join(" | ")}` : "fits");
  await context.close();
}
await Promise.all(Array.from({ length: 7 }).map(async () => { for (let j; (j = jobs.shift());) await run(j); }));
await browser.close();
