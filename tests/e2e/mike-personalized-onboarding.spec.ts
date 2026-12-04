import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

const PROFILE_KEY = "bloom:nutrition-profile:v1";
const HEALTH_KEY = "bloom:apple-health-enabled:v1";

/** Make the Apple Health step reachable in a plain browser: with no native
 *  bridge the panel would only ever show the platform-unavailable state, so
 *  "Not now" (and the truthful declined copy) could never be exercised. */
async function healthAvailable(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "Capacitor", {
      configurable: true,
      value: {
        getPlatform: () => "ios",
        Plugins: {
          MikeHealth: {
            availability: async () => ({ available: true }),
            requestAccess: async () => undefined,
            activeEnergy: async () => ({ kilocalories: null }),
          },
        },
      },
    });
  });
}

/** "Age (years)" is now a MikeSelect combobox. Its listbox is portalled to the
 *  document body, so the option is located at page level rather than inside
 *  the setup container. */
async function selectAge(page: Page, years: string): Promise<void> {
  await page.getByRole("combobox", { name: "Age (years)" }).click();
  await page.getByRole("option", { name: `${years} years`, exact: true }).click();
}

test("optional nutrition onboarding updates the daily suggestions and references", async ({ page }) => {
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();

  const step = page.getByTestId("nutrition-setup");
  await expect(step).toHaveAttribute("data-step", "profile");
  const age = step.getByRole("combobox", { name: "Age (years)" });
  // The picker only offers valid ages: 18 is its first option and an
  // out-of-range 17 cannot be entered at all.
  await age.click();
  await expect(page.getByRole("option").first()).toHaveText("18 years");
  await expect(page.getByRole("option", { name: "17 years", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(age).toBeFocused();

  await selectAge(page, "35");
  await step.getByLabel("Sex for references").selectOption("male");
  await step.getByLabel("Height (cm)").fill("175");
  await step.getByLabel("Weight (kg)").fill("70");
  await step.getByLabel("Activity level").selectOption("light");
  await step.getByRole("button", { name: "Continue", exact: true }).click();

  const health = page.getByTestId("apple-health-panel");
  await expect(health).toHaveAttribute("data-state", "unavailable");
  await expect(health.getByRole("button", { name: "Connect Apple Health" })).toHaveCount(0);
  await health.getByRole("button", { name: "Continue", exact: true }).click();

  await expect(personalize).toBeFocused();
  await expect(page.getByTestId("mike-stage")).toHaveAttribute("data-mike-pose", "rest");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
  await expect(page.getByTestId("active-reference-table")).toHaveText("Ages 31–50 years · Male table");
  await expect(page.getByText("These estimates are general suggestions and are not intended for medical assessment.")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
});

test("active calories follow the selected day and disappear when import is disabled", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    let firstDate: string | undefined;
    Object.defineProperty(window, "Capacitor", {
      value: {
        getPlatform: () => "ios",
        Plugins: {
          MikeHealth: {
            activeEnergy: async ({ date }: { date: string }) => {
              firstDate ??= date;
              return { kilocalories: date === firstDate ? 386 : 0 };
            },
          },
        },
      },
    });
  });
  await page.goto("/");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  const readout = page.getByTestId("apple-health-energy");
  await expect(readout).toContainText("386 kcal");

  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(readout).toContainText("0 kcal");
  await expect(page.getByTestId("macro-energy")).toHaveText("—");

  await page.evaluate(() => {
    const key = "bloom:apple-health-enabled:v1";
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  });
  await expect(readout).toHaveCount(0);
});

test("skipping a blank profile leaves the optional setup directly, with no permission step", async ({ page }) => {
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();
  const setup = page.getByTestId("nutrition-setup");
  await expect(setup).toHaveAttribute("data-step", "profile");

  await setup.getByTestId("ns-skip-for-now").click();

  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  await expect(personalize).toBeFocused();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();

  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  const macros = page.getByRole("table", { name: "Daily macronutrients" });
  await expect(macros.getByRole("columnheader", { name: "Logged" })).toBeVisible();
  await expect(macros.getByRole("columnheader", { name: "Suggested" })).toHaveCount(0);
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("partial profile: declining Apple Health returns directly and keeps general Daily Values", async ({ page }) => {
  await healthAvailable(page);
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();
  const setup = page.getByTestId("nutrition-setup");
  // Only age: a saved but incomplete profile cannot produce a suggestion.
  await selectAge(page, "35");
  await setup.getByRole("button", { name: "Continue", exact: true }).click();

  const health = page.getByTestId("apple-health-panel");
  await expect(health).toHaveAttribute("data-state", "offer");
  await expect(health).toContainText("You can connect later from You.");
  await health.getByTestId("apple-health-not-now").click();
  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  await expect(personalize).toBeFocused();
  await expect(page.getByRole("status")).toHaveText("Nutrition profile saved.");

  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toContain("35");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).toHaveCount(0);
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("complete profile: declining Apple Health keeps calculated suggestions and returns directly", async ({ page }) => {
  await healthAvailable(page);
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();
  const setup = page.getByTestId("nutrition-setup");
  await selectAge(page, "35");
  await setup.getByLabel("Sex for references").selectOption("male");
  await setup.getByLabel("Height (cm)").fill("175");
  await setup.getByLabel("Weight (kg)").fill("70");
  await setup.getByLabel("Activity level").selectOption("light");
  await setup.getByRole("button", { name: "Continue", exact: true }).click();

  const health = page.getByTestId("apple-health-panel");
  await expect(health).toHaveAttribute("data-state", "offer");
  await health.getByTestId("apple-health-not-now").click();
  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  await expect(personalize).toBeFocused();
  await expect(page.getByRole("status")).toHaveText("Nutrition profile saved.");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
});

test("skipping preserves a saved profile and an existing Health preference across reload", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    localStorage.setItem(
      "bloom:nutrition-profile:v1",
      JSON.stringify({ version: 1, age: 40, heightCm: 170, weightKg: 65, activity: "moderate", sex: "female" }),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Personalize nutrition" }).click();
  const setup = page.getByTestId("nutrition-setup");
  // The same picker controls expose their saved values naturally.
  const age = setup.getByRole("combobox", { name: "Age (years)" });
  await expect(age).toHaveAttribute("data-value", "40");
  await expect(age).toContainText("40 years");
  await expect(setup.getByLabel("Sex for references")).toHaveValue("female");
  await expect(setup.getByLabel("Activity level")).toHaveValue("moderate");
  await setup.getByTestId("ns-skip-for-now").click();

  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");

  await page.reload();
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).not.toContainText("—");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");
});

test("US measurements preview a maintenance estimate before saving", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Personalize nutrition" }).click();
  const setup = page.getByTestId("nutrition-setup");
  await selectAge(page, "35");
  await setup.getByLabel("Sex for references").selectOption("male");
  await setup.getByLabel("Height (cm)").fill("175");
  await setup.getByLabel("Weight (kg)").fill("70");
  await setup.getByLabel("Activity level").selectOption("light");
  const preview = setup.getByTestId("nutrition-profile-preview");
  await expect(preview).toContainText("2,250 kcal per day");

  await setup.getByRole("button", { name: "in and lb", exact: true }).click();
  await expect(setup.getByLabel("Height (in)")).toHaveValue("68.9");
  await expect(setup.getByLabel("Weight (lb)")).toHaveValue("154.32");
  await setup.getByRole("button", { name: "cm and kg", exact: true }).click();
  await expect(setup.getByLabel("Height (cm)")).toHaveValue("175");
  await expect(setup.getByLabel("Weight (kg)")).toHaveValue("70");
  await setup.getByRole("button", { name: "in and lb", exact: true }).click();
  await setup.getByLabel("Height (in)").fill("70");
  await setup.getByLabel("Weight (lb)").fill("160");
  await expect(preview).toContainText("2,300 kcal per day");
  const method = setup.getByRole("button", { name: "How suggestions are calculated", exact: true });
  await method.click();
  await expect(method).toHaveAttribute("aria-expanded", "true");
  await expect(setup.getByText(/Mifflin–St Jeor/)).toBeVisible();
  const skip = setup.getByRole("button", { name: "Skip and return to welcome", exact: true });
  expect((await skip.boundingBox())!.y).toBeLessThan((await method.boundingBox())!.y);
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();

  await setup.getByRole("button", { name: "Continue", exact: true }).click();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PROFILE_KEY);
  expect(stored.heightCm).toBe(177.8);
  expect(stored.weightKg).toBeCloseTo(72.574779, 5);
});

test("standalone Apple Health settings work independently, with or without a profile", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByTestId("open-apple-health").click();

  const empty = page.getByTestId("apple-health-panel");
  await expect(empty).toHaveAttribute("data-state", "unavailable");
  await expect(empty.getByTestId("apple-health-not-now")).toHaveCount(0);
  await empty.getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("open-apple-health")).toBeVisible();

  // A populated profile must not change the settings panel's own behaviour.
  await page.evaluate((key) => {
    localStorage.setItem(
      key,
      JSON.stringify({ version: 1, age: 35, heightCm: 175, weightKg: 70, activity: "light", sex: "male" }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  }, PROFILE_KEY);
  await page.getByTestId("open-apple-health").click();
  const populated = page.getByTestId("apple-health-panel");
  await expect(populated).toHaveAttribute("data-state", "unavailable");
  await expect(populated.getByTestId("apple-health-connect")).toHaveCount(0);
  await expect(populated.getByText("These estimates are general suggestions and are not intended for medical assessment.")).toBeVisible();
});

test("settings profile has one clear Close and pickers with visible labels and natural values", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByTestId("open-nutrition-profile").click();

  const editor = page.getByTestId("nutrition-profile-editor");
  await expect(editor.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Back" })).toHaveCount(0);
  await expect(editor.getByText("Optional. Your details stay on this device and are used for suggestions only.", { exact: true })).toBeVisible();

  const sex = editor.getByLabel("Sex for references");
  const activity = editor.getByLabel("Activity level");
  await expect(sex).toHaveValue("");
  await expect(activity).toHaveValue("");
  await sex.selectOption("female");
  await activity.selectOption("moderate");
  await expect(sex).toHaveValue("female");
  await expect(activity).toHaveValue("moderate");

  await editor.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("open-nutrition-profile")).toBeVisible();
  // Closing without saving leaves the profile blank.
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();
});

/* ---------- onboarding motion: blur-crossfade, hero loops, Reduce Motion ---------- */

/** Names of every keyframe set the onboarding motion adds. None of these may
 *  ever run under Reduce Motion. */
const ONBOARDING_MOTION_ANIMATIONS = [
  "onb-host-in",
  "onb-host-out",
  "onb-layer-in",
  "onb-hero-breathe",
  "onb-layer-hover",
  "cold-start-letter",
];

/** One frame of the browser's snapshot layer while a step change plays: the
 *  still picture of the old step and the live new step, read from the
 *  `::view-transition-old/new(onb-step)` pseudo-elements. */
interface LayerSample {
  t: number;
  dir: string;
  oldOpacity: number;
  newOpacity: number;
  oldBlur: number;
  newBlur: number;
  oldScale: number;
  newScale: number;
  oldX: number;
  newX: number;
}

interface MotionProbe {
  /** True if a live step host ever carried a filter (the live tree must stay sharp). */
  liveBlur: boolean;
  /** True if the retired lock or leaving attributes ever appeared. */
  legacyHooks: boolean;
  /** True if any pointer-blocking attribute or an inert overlay was seen. */
  locked: boolean;
  maxStepHosts: number;
  maxSetupHosts: number;
  animations: string[];
  /** Pseudo-element animations: "<keyframes> on <pseudo>". */
  layerAnimations: string[];
  samples: LayerSample[];
}

/** A true first launch whose "Your journey starts now" moment was already seen,
 *  so the walkthrough runs welcome → name → nutrition setup, and parks on the
 *  welcome. */
async function openFreshOnboarding(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("mike:customization:v1", JSON.stringify({ journeySeen: true, version: 1 }));
  });
  await page.goto("/");
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  // A fresh launch paints a light shell first and swaps the real walkthrough in
  // when its code lands. Wait for that swap so the first tap goes through the
  // walkthrough's own step transition.
  await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
}

/** Samples every frame: how many live step trees exist (there must never be
 *  two), whether the live tree is ever filtered or locked, which keyframes run
 *  (on the page and on the snapshot layer) and, while a step change plays, the
 *  opacity, blur, scale and travel of the old picture and the new step. */
async function startMotionProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe: MotionProbe = {
      liveBlur: false,
      legacyHooks: false,
      locked: false,
      maxStepHosts: 0,
      maxSetupHosts: 0,
      animations: [],
      layerAnimations: [],
      samples: [],
    };
    (window as unknown as { __onbProbe: MotionProbe }).__onbProbe = probe;
    const parse = (style: CSSStyleDeclaration) => {
      const blur = /blur\(([\d.]+)px\)/.exec(style.filter);
      const matrix = /^matrix(3d)?\(([^)]+)\)$/.exec(style.transform);
      const values = matrix ? matrix[2].split(",").map(Number) : [];
      return {
        opacity: Number(style.opacity),
        blur: blur ? Number(blur[1]) : 0,
        scale: matrix ? values[0] : 1,
        x: matrix ? (matrix[1] ? values[12] : values[4]) : 0,
      };
    };
    const root = document.documentElement;
    const frame = (now: number) => {
      const stepHosts = document.querySelectorAll<HTMLElement>(".fm-step-host");
      const setupHosts = document.querySelectorAll<HTMLElement>(".ns-step-content");
      probe.maxStepHosts = Math.max(probe.maxStepHosts, stepHosts.length);
      probe.maxSetupHosts = Math.max(probe.maxSetupHosts, setupHosts.length);
      for (const host of [...stepHosts, ...setupHosts]) {
        if (getComputedStyle(host).filter !== "none") probe.liveBlur = true;
        if (host.hasAttribute("data-leaving")) probe.legacyHooks = true;
      }
      const overlay = document.querySelector(".fm-overlay");
      if (overlay?.hasAttribute("data-transitioning") || overlay?.hasAttribute("inert")) probe.locked = true;
      if (overlay && getComputedStyle(overlay).pointerEvents === "none") probe.locked = true;
      for (const animation of document.getAnimations()) {
        const name = (animation as CSSAnimation).animationName;
        if (!name) continue;
        if (!probe.animations.includes(name)) probe.animations.push(name);
        const pseudo = (animation.effect as KeyframeEffect | null)?.pseudoElement;
        if (pseudo) {
          const label = `${name} on ${pseudo}`;
          if (!probe.layerAnimations.includes(label)) probe.layerAnimations.push(label);
        }
      }
      if (root.hasAttribute("data-onb-vt")) {
        try {
          const before = parse(getComputedStyle(root, "::view-transition-old(onb-step)"));
          const after = parse(getComputedStyle(root, "::view-transition-new(onb-step)"));
          probe.samples.push({
            t: now,
            dir: root.getAttribute("data-onb-dir") ?? "",
            oldOpacity: before.opacity,
            newOpacity: after.opacity,
            oldBlur: before.blur,
            newBlur: after.blur,
            oldScale: before.scale,
            newScale: after.scale,
            oldX: before.x,
            newX: after.x,
          });
        } catch {
          // no snapshot layer yet
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

async function readMotionProbe(page: Page): Promise<MotionProbe> {
  return page.evaluate(() => (window as unknown as { __onbProbe: MotionProbe }).__onbProbe);
}

/** Wait for the step transition on screen to finish (the browser's snapshot
 *  layer is gone and the page's own animations have landed), so the next move
 *  starts from a settled step. */
async function waitForEntranceToFinish(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    !document.documentElement.hasAttribute("data-onb-vt") &&
    document.getAnimations().every((animation) => {
      const name = (animation as CSSAnimation).animationName ?? "";
      return !name.startsWith("onb-") || animation.playState !== "running" || /breathe|hover/.test(name);
    }),
  );
}

/** Welcome → Get started → name → skip → setup on its first step. */
async function walkToSetup(page: Page): Promise<Locator> {
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("fm-name-step")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("fm-name-skip").click();
  const setup = page.getByTestId("nutrition-setup");
  await expect(setup).toHaveAttribute("data-step", "profile");
  return setup;
}

test("Reduce Motion: onboarding steps swap with a plain short fade, with no blur, no loops and no exit wait", async ({ page }) => {
  await openFreshOnboarding(page);
  await startMotionProbe(page);
  const setup = await walkToSetup(page);

  // The setup's first step never plays a second entrance inside its host, and
  // the hero has no loop.
  await expect(page.locator(".fm-step-mascot")).toHaveCSS("animation-name", "none");

  // Instant: the next step is committed by the click itself (a frame or two),
  // never after a 140 ms exit.
  const elapsedMs = await page.evaluate(() => new Promise<number>((resolve) => {
    const root = document.querySelector('[data-testid="nutrition-setup"]')!;
    const start = performance.now();
    new MutationObserver((_records, observer) => {
      if (root.getAttribute("data-step") !== "height") return;
      observer.disconnect();
      resolve(performance.now() - start);
    }).observe(root, { attributes: true, attributeFilter: ["data-step"] });
    document.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click();
  }));
  expect(elapsedMs).toBeLessThan(100);
  await expect(setup).toHaveAttribute("data-step", "height");
  await expect(page.locator(".ns-step-content")).toHaveCSS("animation-name", "onb-host-fade");

  await setup.getByTestId("ns-back").click();
  await expect(setup).toHaveAttribute("data-step", "profile");

  const probe = await readMotionProbe(page);
  expect(probe.liveBlur).toBe(false);
  expect(probe.legacyHooks).toBe(false);
  expect(probe.locked).toBe(false);
  expect(probe.samples).toHaveLength(0);
  expect(probe.layerAnimations).toEqual([]);
  expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
  expect(probe.maxSetupHosts).toBeLessThanOrEqual(1);
  for (const name of ONBOARDING_MOTION_ANIMATIONS) expect(probe.animations).not.toContain(name);
  await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  await expect(page.locator("[data-leaving]")).toHaveCount(0);
  await expect(page.locator(".fm-step-mascot")).toHaveCSS("animation-name", "none");
});

test("Reduce Motion: the cold-start splash shows Mike whole, with no letter animation", async ({ page }) => {
  await page.goto("/?splash=1");
  const wordmark = page.locator(".cold-start-splash__wordmark");
  await expect(wordmark).toHaveText("Mike");
  const letters = page.locator(".cold-start-splash__letter");
  await expect(letters).toHaveCount(4);
  for (const letter of await letters.all()) {
    await expect(letter).toHaveCSS("animation-name", "none");
    await expect(letter).toHaveCSS("filter", "none");
    await expect(letter).toHaveCSS("opacity", "1");
  }
});

test.describe("full motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the cold-start splash reveals Mike letter by letter", async ({ page }) => {
    await page.goto("/?splash=1");
    await expect(page.locator(".cold-start-splash__wordmark")).toHaveText("Mike");
    const letters = page.locator(".cold-start-splash__letter");
    await expect(letters).toHaveCount(4);
    const styles = await letters.evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        return { name: style.animationName, delay: parseFloat(style.animationDelay) };
      }),
    );
    expect(styles.map((style) => style.name)).toEqual(Array(4).fill("cold-start-letter"));
    // Each letter starts after the one before it.
    for (let index = 1; index < styles.length; index += 1) {
      expect(styles[index].delay).toBeGreaterThan(styles[index - 1].delay);
    }
  });

  test("the old step and the new step overlap: old blurs, fades and shrinks while the new one sharpens in", async ({ page }) => {
    await openFreshOnboarding(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade, covered below.");
    await startMotionProbe(page);

    // Welcome → name through a real tap, then name → setup, then a setup step
    // forward and back: the journey host and the setup's own step both play.
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-name-step")).toBeVisible({ timeout: 30_000 });
    await waitForEntranceToFinish(page);
    await page.getByTestId("fm-name-skip").click();
    const setup = page.getByTestId("nutrition-setup");
    await expect(setup).toHaveAttribute("data-step", "profile");
    await waitForEntranceToFinish(page);
    await setup.getByTestId("ns-about-continue").click();
    await expect(setup).toHaveAttribute("data-step", "height");
    await waitForEntranceToFinish(page);
    await setup.getByTestId("ns-back").click();
    await expect(setup).toHaveAttribute("data-step", "profile");
    await waitForEntranceToFinish(page);

    const probe = await readMotionProbe(page);
    // The retired sequential hooks are gone for good.
    expect(probe.legacyHooks).toBe(false);
    expect(probe.locked).toBe(false);
    expect(probe.animations).toContain("onb-host-out");
    expect(probe.animations).toContain("onb-host-in");
    expect(probe.layerAnimations).toContain("onb-host-out on ::view-transition-old(onb-step)");
    expect(probe.layerAnimations).toContain("onb-host-in on ::view-transition-new(onb-step)");

    // A frame where BOTH are mid-flight at once: the old picture partly faded,
    // blurred and shrunk, the new step partly in, still blurred and larger.
    const overlapping = probe.samples.filter((sample) =>
      sample.oldOpacity > 0.05 && sample.oldOpacity < 0.95 &&
      sample.newOpacity > 0.05 && sample.newOpacity < 0.95 &&
      sample.oldBlur > 0.3 && sample.newBlur > 0.3 &&
      sample.oldScale < 0.999 && sample.newScale > 1.0005,
    );
    expect(overlapping.length).toBeGreaterThanOrEqual(3);
    // Never a gap where the page is blank between the two: at every frame the
    // two layers together cover the step (1 - (1 - old)(1 - new) stays high).
    const covered = probe.samples.filter((sample) => 1 - (1 - sample.oldOpacity) * (1 - sample.newOpacity) < 0.6);
    expect(covered).toEqual([]);
    // The old picture is still there after the new step has started to appear.
    const firstNew = probe.samples.find((sample) => sample.newOpacity > 0.05)!;
    expect(firstNew.oldOpacity).toBeGreaterThan(0.2);

    // Forward travels one way, back reverses it (offset of the old picture).
    const forward = probe.samples.filter((sample) => sample.dir === "forward" && sample.oldOpacity < 0.9);
    const back = probe.samples.filter((sample) => sample.dir === "back" && sample.oldOpacity < 0.9);
    expect(forward.length).toBeGreaterThan(0);
    expect(back.length).toBeGreaterThan(0);
    expect(Math.min(...forward.map((sample) => sample.oldX))).toBeLessThan(-1);
    expect(Math.max(...back.map((sample) => sample.oldX))).toBeGreaterThan(1);
    expect(Math.max(...forward.map((sample) => sample.newX))).toBeGreaterThan(1);
    expect(Math.min(...back.map((sample) => sample.newX))).toBeLessThan(-1);

    // One live tree: the live step host is never filtered and never doubled.
    expect(probe.liveBlur).toBe(false);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    expect(probe.maxSetupHosts).toBeLessThanOrEqual(1);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCSS("filter", "none");
  });

  test("hero and headline are separate layers a beat apart, entering inside the new step", async ({ page }) => {
    await openFreshOnboarding(page);
    const setup = await walkToSetup(page);
    const layers = await page.evaluate(() => {
      const read = (selector: string) => {
        const style = getComputedStyle(document.querySelector(selector)!);
        return { name: style.animationName, delay: parseFloat(style.animationDelay) };
      };
      return { hero: read(".fm-step-mascot"), headline: read(".ns-title") };
    });
    expect(layers.hero.name).toContain("onb-layer-in");
    expect(layers.hero.name).toContain("onb-hero-breathe");
    expect(layers.headline.name).toBe("onb-layer-in");
    expect(layers.hero.delay).toBeLessThan(layers.headline.delay);
    await expect(setup).toHaveAttribute("data-step", "profile");
  });

  test("the next step is live at once and answers taps while the old one is still fading", async ({ page }) => {
    await openFreshOnboarding(page);
    await startMotionProbe(page);

    // Time from the tap to the next step being in the DOM, and whether the
    // browser's transition was still playing at that moment (it must be: the
    // state never waits for the animation). The tap is a real pointer click.
    await page.evaluate(() => {
      const landed = { ms: -1, playing: false, start: 0, downs: [] as boolean[] };
      (window as unknown as { __landed: typeof landed }).__landed = landed;
      // First in line (before the app's own listeners): was the browser's
      // transition still playing at each press?
      window.addEventListener("pointerdown", () => {
        landed.downs.push(document.documentElement.hasAttribute("data-onb-vt"));
      }, true);
      document.querySelector('[data-testid="fm-get-started"]')!.addEventListener("pointerdown", () => {
        landed.start = performance.now();
      }, { once: true, capture: true });
      new MutationObserver((_records, observer) => {
        if (!document.querySelector('[data-testid="fm-name-step"]')) return;
        observer.disconnect();
        landed.ms = performance.now() - landed.start;
        landed.playing = document.documentElement.hasAttribute("data-onb-vt");
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByTestId("fm-get-started").click();

    // The very next tap, while the picture layer is still playing: wait for the
    // step in the page itself (no polling gap), then press Skip with the mouse
    // at once. The motion yields and the tap goes through.
    const skipCentre = await page.evaluate(() => new Promise<{ x: number; y: number }>((resolve) => {
      const find = () => {
        const skip = document.querySelector<HTMLElement>('[data-testid="fm-name-skip"]');
        if (!skip) return false;
        const box = skip.getBoundingClientRect();
        resolve({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        return true;
      };
      if (find()) return;
      new MutationObserver((_records, observer) => { if (find()) observer.disconnect(); }).observe(document.body, { childList: true, subtree: true });
    }));
    await page.mouse.click(skipCentre.x, skipCentre.y);
    const setup = page.getByTestId("nutrition-setup");
    await expect(setup).toHaveAttribute("data-step", "profile", { timeout: 1_500 });
    const landed = await page.evaluate(() => (window as unknown as { __landed: { ms: number; playing: boolean; downs: boolean[] } }).__landed);
    expect(landed.ms).toBeGreaterThan(0);
    expect(landed.ms).toBeLessThan(150);
    // The tap really did arrive while the browser was still animating, and
    // it was not lost (the setup is on screen).
    expect(landed.downs).toEqual([false, true]);

    // Back from the setup and one more forward, each from a real tap right
    // after the step lands.
    await setup.getByTestId("ns-back").click({ timeout: 2_000 });
    await expect(page.getByTestId("fm-welcome")).toBeVisible({ timeout: 2_000 });

    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator('.fm-overlay[data-transitioning="true"]')).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
    const probe = await readMotionProbe(page);
    expect(probe.locked).toBe(false);
    expect(probe.legacyHooks).toBe(false);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    // The first move was committed while the browser was still animating it:
    // the state did not wait for the motion.
    expect(landed.playing).toBe(true);
  });

  test("the journey moment keeps its own exit, then hands off to the setup with the same overlap", async ({ page }) => {
    // Journey not yet seen: welcome → name → "Your journey starts now" → setup.
    await page.goto("/");
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
    await startMotionProbe(page);
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-name-step")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("fm-name-skip").click();
    await expect(page.getByTestId("fm-journey-starts")).toBeVisible({ timeout: 5_000 });
    await page.getByTestId("fm-journey-skip").click();
    const begin = page.getByTestId("fm-journey-begin");
    await expect(begin).toBeVisible({ timeout: 10_000 });
    await waitForEntranceToFinish(page);

    // The tap starts the moment's own 640 ms exit (button disabled meanwhile,
    // nothing else on the page to press); then the setup is committed in the
    // browser's transition, the old picture overlapping it.
    const before = await page.evaluate(() => (window as unknown as { __onbProbe: MotionProbe }).__onbProbe.samples.length);
    await begin.click();
    await expect(page.getByTestId("nutrition-setup")).toHaveAttribute("data-step", "profile", { timeout: 5_000 });
    await waitForEntranceToFinish(page);
    const probe = await readMotionProbe(page);
    const handoff = probe.samples.slice(before);
    expect(handoff.length).toBeGreaterThan(3);
    expect(handoff.some((sample) =>
      sample.oldOpacity > 0.05 && sample.oldOpacity < 0.95 && sample.newOpacity > 0.05 && sample.newOpacity < 0.95,
    )).toBe(true);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
  });

  test("a screen whose code is slow to arrive keeps the current step on screen, then arrives with no stuck state", async ({ page }) => {
    // Hold the setup's code back (until the test lets it go) so the move to
    // it has to wait.
    let releaseSetupCode: () => void = () => {};
    const setupCodeGate = new Promise<void>((resolve) => { releaseSetupCode = resolve; });
    await page.route(/NutritionSetup\.tsx/, async (route) => {
      await setupCodeGate;
      await route.continue();
    });
    await openFreshOnboarding(page);
    await startMotionProbe(page);
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-name-step")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("fm-name-skip").click();

    // While the code is on its way the name step is still there (no blank
    // frame, no loading placeholder in its place) and still answers input,
    // and the page is not left in the browser's transition.
    await page.waitForTimeout(500);
    await expect(page.getByTestId("fm-name-step")).toBeVisible();
    await expect(page.locator(".mike-route-status")).toHaveCount(0);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await page.getByTestId("fm-first-name-input").fill("Sam");
    await expect(page.getByTestId("fm-first-name-input")).toHaveValue("Sam");
    await page.waitForTimeout(800);
    await expect(page.getByTestId("fm-name-step")).toBeVisible();

    releaseSetupCode();
    await expect(page.getByTestId("nutrition-setup")).toHaveAttribute("data-step", "profile", { timeout: 15_000 });
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
    const probe = await readMotionProbe(page);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    expect(probe.locked).toBe(false);
  });

  test("a browser without View Transitions gets the plain short fade and the same immediate steps", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("mike:customization:v1", JSON.stringify({ journeySeen: true, version: 1 }));
      Object.defineProperty(document, "startViewTransition", { value: undefined, configurable: true });
    });
    await page.goto("/");
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
    await startMotionProbe(page);
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-name-step")).toBeVisible({ timeout: 2_000 });
    await expect(page.locator(".fm-step-host")).toHaveCSS("animation-name", "onb-host-fade");
    await page.getByTestId("fm-name-skip").click({ timeout: 2_000 });
    await expect(page.getByTestId("nutrition-setup")).toHaveAttribute("data-step", "profile", { timeout: 2_000 });
    await page.getByTestId("nutrition-setup").getByTestId("ns-back").click({ timeout: 2_000 });
    await expect(page.getByTestId("fm-welcome")).toBeVisible({ timeout: 2_000 });
    const probe = await readMotionProbe(page);
    expect(probe.samples).toHaveLength(0);
    expect(probe.layerAnimations).toEqual([]);
    expect(probe.liveBlur).toBe(false);
    expect(probe.locked).toBe(false);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  });

  test("rapid activation lands on exactly one next step and a quick Back returns one step", async ({ page }) => {
    await openFreshOnboarding(page);
    await startMotionProbe(page);
    const setup = await walkToSetup(page);
    await waitForEntranceToFinish(page);
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCSS("filter", "none");

    // Two activations in the same tick: one step forward, not two, and it stays.
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!;
      button.click();
      button.click();
    });
    await expect(setup).toHaveAttribute("data-step", "height");
    await page.waitForTimeout(800);
    await expect(setup).toHaveAttribute("data-step", "height");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCount(1);

    // Continue then Back as fast as the pointer allows. The Back tap during the
    // motion is taken at once, so the step goes back exactly one.
    await setup.getByRole("button", { name: "Continue", exact: true }).click();
    await setup.getByTestId("ns-back").click();
    await expect(setup).toHaveAttribute("data-step", "height");
    await page.waitForTimeout(800);
    await expect(setup).toHaveAttribute("data-step", "height");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator('.fm-overlay[data-transitioning="true"]')).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCount(1);
    await expect(page.locator(".ns-step-content")).toHaveCSS("filter", "none");

    const probe = await readMotionProbe(page);
    expect(probe.locked).toBe(false);
    expect(probe.legacyHooks).toBe(false);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    expect(probe.maxSetupHosts).toBeLessThanOrEqual(1);
  });
});
