import { expect, test, type Page } from "@playwright/test";

/* Train settings › Rest timer sound: ten sounds to hear and pick from, kept, and rung when a rest ends. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const NAMES = ["Classic bell", "Soft chime", "Double tap", "Crisp ping", "Warm gong", "Bright marimba", "Airy ding", "Digital beep", "Glass tone", "Deep pulse"];

async function open(page: Page, extra: object = {}, dark = false) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.addInitScript(extra => {
    // Every sound the page starts, by length: the ten files differ.
    const played: number[] = [];
    (window as unknown as { played: number[] }).played = played;
    const levels: number[] = [];
    (window as unknown as { levels: number[] }).levels = levels;
    if (typeof AudioBufferSourceNode !== "undefined") {
      const into = new WeakMap<AudioNode, GainNode>();
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (this: AudioNode, to: never) { if ((to as unknown) instanceof GainNode) into.set(this, to); return connect.call(this, to); } as never;
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args: []) { played.push(this.buffer!.duration); levels.push(into.get(this)!.gain.value); return start.apply(this, args); };
    }
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:coach:v1", JSON.stringify({
      v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
      settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
        equipment: ["barbell"], excludedExercises: [], restTimerSound: true },
      ...extra,
    }));
  }, extra);
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
}

const played = (page: Page) => page.evaluate(() => (window as unknown as { played: number[] }).played);
const levels = (page: Page) => page.evaluate(() => (window as unknown as { levels: number[] }).levels);
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).settings.restTimerTone);

async function settings(page: Page) {
  await page.getByRole("button", { name: "Train", exact: true }).first().tap();
  await page.getByRole("button", { name: "Train settings" }).first().tap();
  await expect(page.getByRole("switch", { name: "Rest timer sound" })).toBeVisible();
  await page.waitForTimeout(500);
}

for (const dark of [false, true]) test(`every sound can be heard and picked (${dark ? "dark" : "light"})`, async ({ page }) => {
  await open(page, {}, dark);
  await settings(page);
  const toggle = page.locator(".tr-tone-toggle");
  await expect(toggle).toContainText("Classic bell");

  // The list grows into place on the S-curve: partly open on the way, never all at once.
  const heights = await toggle.evaluate(async el => {
    const seen: number[] = [];
    (el as HTMLElement).click();
    const from = performance.now();
    while (performance.now() - from < 450) {
      await new Promise(requestAnimationFrame);
      seen.push(document.querySelector("[aria-label='Rest timer sound'][role=radiogroup]")?.closest(".mike-inline-reveal")?.getBoundingClientRect().height ?? 0);
    }
    return seen;
  });
  const full = heights.at(-1)!;
  expect(full).toBeGreaterThan(400);
  expect(heights.filter(h => h > full * 0.05 && h < full * 0.95).length).toBeGreaterThan(3);
  expect(await page.locator(".tr-tones .mike-inline-reveal").last().evaluate(el => getComputedStyle(el).transitionTimingFunction)).toContain("cubic-bezier(0.65, 0, 0.35, 1)");

  const group = page.getByRole("radiogroup", { name: "Rest timer sound" });
  await expect(group.getByRole("radio")).toHaveText(NAMES);
  for (const [i, name] of NAMES.entries()) {
    await group.getByRole("radio", { name }).tap();
    await expect(group.getByRole("radio", { name })).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => (await played(page)).length, name).toBe(i + 1);
  }
  await expect(group.locator("[aria-checked=true]")).toHaveCount(1);
  expect(await saved(page)).toBe("deep-pulse");
  expect((await group.getByRole("radio").first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS_DIR) {
    await toggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/tones-${dark ? "dark" : "light"}.png` });
  }

  await page.reload();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await settings(page);
  await expect(page.locator(".tr-tone-toggle")).toContainText("Deep pulse");

  // With the sound off there is nothing to pick.
  await page.getByRole("switch", { name: "Rest timer sound" }).tap();
  await expect(page.locator(".tr-tone-toggle")).toHaveCount(0);
});

for (const dark of [false, true]) test(`the volume slider sets how loud the sounds are (${dark ? "dark" : "light"})`, async ({ page }) => {
  await open(page, {}, dark);
  await settings(page);
  const slider = page.getByRole("slider", { name: "Rest timer volume" });
  const thumb = page.locator(".tr-volume-thumb");
  const volume = () => page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).settings.restTimerVolume);
  await slider.scrollIntoViewIfNeeded();
  await expect(slider).toHaveValue("100");
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  const center = async () => { const b = (await thumb.boundingBox())!; return b.x + b.width / 2; };
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(await center() - (box.x + box.width - 14))).toBeLessThan(1);

  // Dragging: the drawn thumb stays under the finger, and one preview plays on release.
  await page.mouse.move(box.x + box.width - 14, y);
  await page.mouse.down();
  for (const part of [0.9, 0.8, 0.7, 0.6, 0.5]) {
    await page.mouse.move(box.x + box.width * part, y);
    await expect.poll(async () => Math.abs(await center() - (box.x + box.width * part)), { intervals: [16], timeout: 200 }).toBeLessThan(5);
  }
  await expect(page.locator(".tr-volume")).toHaveAttribute("data-tracking", "true");
  expect(await played(page)).toHaveLength(0);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/volume-${dark ? "dark" : "light"}.png` });
  await page.mouse.up();
  await expect(slider).toHaveValue("50");
  await expect(page.locator(".tr-volume output")).toHaveText("50%");
  await expect.poll(volume).toBe(50);
  await expect.poll(() => levels(page)).toEqual([0.25]);

  // A press on the track glides there on the S-curve instead of jumping.
  // Held halfway through its time, so a slow machine can't miss it.
  const from = await center();
  const halfway = page.locator(".tr-volume-carrier").evaluate(el => new Promise<number>(resolve => {
    el.addEventListener("transitionrun", event => {
      if (event.target !== el) return;
      const [glide] = el.getAnimations();
      glide.pause();
      glide.currentTime = 130;
      const box = el.firstElementChild!.getBoundingClientRect();
      glide.play();
      resolve(box.x + box.width / 2);
    });
  }));
  await page.waitForTimeout(100);
  await page.mouse.click(box.x + box.width * 0.1, y);
  const middle = await halfway;
  await page.waitForTimeout(400);
  const to = await center();
  expect(from - to).toBeGreaterThan(80);
  expect(Math.abs(middle - (from + to) / 2)).toBeLessThan(6);
  expect(await page.locator(".tr-volume-carrier").evaluate(el => getComputedStyle(el).transitionTimingFunction)).toBe("cubic-bezier(0.65, 0, 0.35, 1)");

  // The keyboard moves it too, a sound picked from the list rings at the volume, and it is kept.
  await slider.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(volume).toBe(99);
  await page.keyboard.press("Home");
  await expect.poll(volume).toBe(0);
  const before = (await played(page)).length;
  await page.locator(".tr-tone-toggle").tap();
  await page.getByRole("radio", { name: "Warm gong" }).tap();
  await page.waitForTimeout(400);
  expect(await played(page)).toHaveLength(before);
  await slider.focus();
  await page.keyboard.press("End");
  await page.getByRole("radio", { name: "Glass tone" }).tap();
  await expect.poll(async () => (await levels(page)).at(-1)).toBe(1);

  await page.reload();
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await settings(page);
  await expect(slider).toHaveValue("100");
});

test("a rest ends with the sound that was picked", async ({ page }) => {
  const now = Date.now();
  await open(page, {
    settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
      equipment: ["barbell"], excludedExercises: [], restTimerSound: true, restTimerTone: "warm-gong", restTimerVolume: 50 },
    draft: { id: "draft-1", name: "Push day", unit: "kg", start: now - 754_000, lifts: [{ id: "a",
      rows: [1, 2].map(n => ({ id: `a-${n}`, weight: "60", reps: "8", kind: "working", rest: 90 })),
      slot: { id: "slot-a", exerciseId: "barbell-bench-press", role: "main", sets: 2, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" } }] },
  });
  await page.locator(".tr-bubble-main").tap();
  await expect(page.locator(".tr-logger")).toHaveAttribute("data-open", "true");
  await page.waitForTimeout(600);
  await page.locator("#a-1 .tr-check-btn").tap();
  const take = page.getByTestId("workout-rest-bar").getByRole("button", { name: "Take off 15 seconds" });
  for (let i = 0; i < 6; i++) await take.tap();
  // The gong is the only one of the ten longer than two seconds.
  await expect.poll(async () => (await played(page)).filter(length => length > 2).length).toBe(1);
  const gong = (await played(page)).findIndex(length => length > 2);
  expect((await levels(page))[gong]).toBe(0.25);
});

test("holding an active exercise title reorders cards and a natural deadline rings once", async ({ page, browserName }) => {
  await page.route(url => url.hostname !== "localhost", route => route.abort());
  await open(page, {
    settings: { enabled: true, unit: "kg", increments: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
      equipment: ["barbell"], excludedExercises: [], restTimerTone: "warm-gong" },
    draft: { id: "active", name: "Workout", unit: "kg", start: Date.now() - 120_000,
      lifts: ["barbell-bench-press", "push-up"].map((exerciseId, i) => ({
        id: "lift-" + i, rows: [{ id: "set-" + i, weight: "30", reps: "8", kind: "working", rest: 3 }],
        slot: { id: "slot-" + i, exerciseId, role: "main", sets: 1, reps: { min: 6, max: 10 }, restSeconds: 3, targetRir: 2, progression: "double" },
      })) },
  });
  await page.locator(".tr-bubble-main").tap();
  const titles = page.locator(".tr-logger .tr-lift-head .tr-title");
  await expect(titles.first()).toHaveText("Barbell bench press");
  await page.waitForTimeout(650);
  const start = (await titles.first().boundingBox())!.y + 12;
  const finish = (await titles.last().boundingBox())!.y + 12;
  const lifted = page.locator(".tr-logger [data-lifted]");
  if (browserName === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    const finger = (y: number) => [{ x: 120, y, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: finger(start) });
    await expect(lifted).toHaveCount(1);
    for (let i = 1; i <= 6; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: finger(start + (finish - start) * i / 6) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else {
    // WebKit exposes taps but no continuous touch path. Use rendered geometry.
    const touch = (type: string, y: number) => titles.first().evaluate((node, { type, y }) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : [{ identifier: 1, clientX: 120, clientY: y }] });
      return node.dispatchEvent(e);
    }, { type, y });
    await touch("touchstart", start);
    await expect(lifted).toHaveCount(1);
    expect(await touch("touchmove", finish)).toBe(false);
    await touch("touchend", finish);
  }
  await expect(titles.first()).toHaveText("Push-up");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mike:coach:v1")!).draft.lifts[0].id)).toBe("lift-1");
  // Windows WebKit lacks Web Audio. Exercise the same bridge used by WKWebView.
  if (browserName === "webkit") await page.evaluate(() => {
    const bells: string[] = [];
    Object.assign(window, { bells, Capacitor: { getPlatform: () => "ios", Plugins: {
      MikeWorkout: { playRestChime: async ({ tone }: { tone: string }) => { bells.push(tone); } },
    } } });
  });
  await page.locator("#set-1 .tr-check-btn").tap();
  await expect(page.getByTestId("workout-rest-bar")).toBeVisible();
  const bellCount = async () => browserName === "webkit"
    ? page.evaluate(() => (window as unknown as { bells: string[] }).bells.filter(t => t === "warm-gong").length)
    : (await played(page)).filter(length => length > 2).length;
  await expect.poll(bellCount, { timeout: 7500 }).toBe(1);
  await page.waitForTimeout(500);
  expect(await bellCount()).toBe(1);
});
