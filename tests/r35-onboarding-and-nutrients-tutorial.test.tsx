import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { FirstMealWelcome } from "../src/components/firstmeal/FirstMealWelcome";
import {
  REVEAL_MS,
  RING_SEGMENTS,
  SWEEP_END_MS,
  SWEEP_START_MS,
} from "../src/components/firstmeal/WelcomeNutrientRing";
import { RING_NUTRIENT_ORDER, segmentPath } from "../src/components/micronutrientRingGeometry";
import { segmentPath as todaySegmentPath } from "../src/components/DiaryNutrientPreview";
import { MICRONUTRIENT_RING_SEGMENTS, SCORE_NUTRIENT_IDS } from "../src/components/diaryNutrientPreviewModel";
import { SCORE_RING_PALETTE } from "../src/components/ScoreRing3D";
import { ReferenceSettings } from "../src/components/reference/ReferenceSettings";
import {
  hasSeenNutrientsTutorial,
  NUTRIENTS_TUTORIAL_SEEN_KEY,
} from "../src/components/EssentialNutrientsTutorial";
import { STORAGE_KEY } from "../src/lib/storage";
import { loadProfile, saveProfile } from "../src/lib/nutrientReference";
import { defaultPersistedReminders, defaultSchedule, loadReminders, saveReminders } from "../src/lib/reminderSchedule";
import {
  isAppleHealthActivityOverrideEnabled,
  readStoredAppleHealthWorkoutSummary,
  setAppleHealthActivityOverrideEnabled,
  type AppleHealthWorkoutSummary,
} from "../src/lib/appleHealth";
import { useNutritionProfile } from "../src/components/reference/useNutritionProfile";
import { estimateNutritionTargets } from "../src/lib/nutritionTargets";
import { signUpWithEmail } from "../src/lib/supabaseAuth";
import { QuickLogScreen } from "../src/components/QuickLogScreen";

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node))));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      env.IS_REACT_ACT_ENVIRONMENT = prev;
    },
  };
}

let mounted: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe("Onboarding Apple Health and meal reminders", () => {
  const click = (testId: string) => mounted!.host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
  const manualProfile = { age: 33, sex: "male", weightKg: 75, heightCm: 178, activity: "light" } as const;
  const workoutSummary: AppleHealthWorkoutSummary = {
    status: "ready", days: 14, workoutCount: 12, totalMinutes: 600, workoutsPerWeek: 6,
    avgDailyActiveKcal: 600, lastWorkoutIso: "2026-11-25T14:00:00Z",
  };

  it("opts in to native workouts, updates effective targets, and restores manual activity when turned off", async () => {
    const requestAccess = vi.fn(async () => undefined);
    const workout = vi.fn(async () => workoutSummary);
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: { MikeHealth: { requestAccess, workoutSummary: workout } },
    });
    expect(saveProfile(manualProfile)).toBeNull();
    function ProfileProbe() {
      const { effectiveActivity, profile, targets } = useNutritionProfile();
      return createElement("output", {
        "data-testid": "profile-probe", "data-effective": effectiveActivity,
        "data-manual": profile.activity, "data-energy": targets?.energy,
      });
    }
    mounted = mount(createElement("div", null,
      createElement(NutritionSetup, { initialStep: "activity", onFinish: vi.fn() }),
      createElement(ProfileProbe),
    ));
    const probe = mounted.host.querySelector('[data-testid="profile-probe"]')!;
    expect(requestAccess).not.toHaveBeenCalled();
    expect(probe.getAttribute("data-effective")).toBe("light");
    await act(async () => click("ns-activity-sync"));
    expect(requestAccess).toHaveBeenCalledOnce();
    expect(workout).toHaveBeenCalledWith({ days: 14 });
    expect(probe.getAttribute("data-effective")).toBe("very-active");
    expect(probe.getAttribute("data-energy")).toBe(String(estimateNutritionTargets({ ...manualProfile, activity: "very-active" })?.energy));
    expect(probe.getAttribute("data-manual")).toBe("light");
    expect(readStoredAppleHealthWorkoutSummary()).toEqual(workoutSummary);
    act(() => { setAppleHealthActivityOverrideEnabled(false); });
    expect(probe.getAttribute("data-effective")).toBe("light");
  });

  it("preserves workout opt-in and offers manual activity when Apple Health is unavailable", async () => {
    mounted = mount(createElement(NutritionSetup, { initialStep: "activity", onFinish: vi.fn() }));
    await act(async () => click("ns-activity-sync"));
    expect(mounted.host.textContent).toMatch(/workouts aren’t available/i);
    expect(mounted.host.querySelector('[data-testid="ns-activity-option-sedentary"]')).not.toBeNull();
    expect(isAppleHealthActivityOverrideEnabled()).toBe(true);
  });

  it("omits meal reminders from onboarding and lands on food exclusions if reminders is requested", () => {
    const onFinish = vi.fn();
    mounted = mount(createElement(ReminderProvider, null,
      createElement(NutritionSetup, { initialStep: "reminders", onFinish }),
    ));
    expect(mounted.host.textContent).not.toContain("Would you like meal reminders?");
    expect(mounted.host.textContent).toContain("Foods to leave out");
    act(() => click("ns-exclusions-none"));
    expect(onFinish).toHaveBeenCalledOnce();
  });
});

describe("R35 — Sample diary removed", () => {
  it("omits Load sample diary from Preferences while keeping Foods to avoid", () => {
    mounted = mount(createElement(PreferencesScreen));
    const text = mounted.host.textContent ?? "";
    expect(text).not.toMatch(/load sample diary/i);
    expect(text).not.toMatch(/try it with sample data/i);
    expect(text).not.toMatch(/meal reminders/i);
    expect(text).toContain("Foods to avoid");
  });
});

describe("R35 — Decluttered Make it yours & onboarding Foods to leave out", () => {
  it("shows concise Make it yours copy and transitions to Foods to leave out persisting preferences", () => {
    let finished = false;
    mounted = mount(createElement(NutritionSetup, { onFinish: () => { finished = true; } }));
    const step1Text = mounted.host.textContent ?? "";
    expect(step1Text).toContain("Make it yours");
    expect(step1Text).not.toContain("You can log food and see nutrient references without a profile.");
    expect(step1Text).not.toContain("Skip and return to welcome");

    const skipBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-skip-for-now"]');
    expect(skipBtn).not.toBeNull();
    act(() => skipBtn!.click());
    expect(mounted.host.textContent).toContain("Yes, sync Apple Health workouts");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-activity-skip"]')!.click());

    const step2Text = mounted.host.textContent ?? "";
    expect(step2Text).toContain("Foods to leave out");
    const exclusionsTrigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-select"]');
    expect(exclusionsTrigger).not.toBeNull();
    act(() => exclusionsTrigger!.click());
    const dairyOption = document.querySelector<HTMLButtonElement>(
      '[data-testid="ns-exclusions-select-listbox"] [role="option"][data-value="dairy"]',
    );
    expect(dairyOption).not.toBeNull();
    act(() => dairyOption!.click());

    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(saved.preferences?.exclusions).toContain("dairy");
    expect(finished).toBe(false);

    const continueBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-continue"]');
    expect(continueBtn).not.toBeNull();
    act(() => continueBtn!.click());
    expect(finished).toBe(true);
  });

  it("hides redundant Sign in row on You when signed in and keeps ReferenceSettings Back accessible", async () => {
    const signed = await signUpWithEmail("maya@example.com", "mikeapp123");
    expect(signed.ok).toBe(true);
    mounted = mount(createElement(PreferencesScreen));
    const text = mounted.host.textContent ?? "";
    expect(text).toContain("maya@example.com");
    const signInRow = Array.from(mounted.host.querySelectorAll("button.settings-row")).find((b) =>
      b.textContent?.startsWith("Sign in"),
    );
    expect(signInRow).toBeUndefined();

    mounted.unmount();
    let closed = false;
    mounted = mount(
      createElement(ReferenceSettings, {
        profile: {},
        onSave: () => null,
        onClose: () => { closed = true; },
      }),
    );
    const heading = mounted.host.querySelector("h1");
    expect(heading?.textContent).toBe("Nutrient references");
    const backButtons = Array.from(mounted.host.querySelectorAll("button")).filter((b) => b.textContent?.trim() === "Back");
    expect(backButtons.length).toBeGreaterThanOrEqual(2);
    act(() => backButtons[0]!.click());
    expect(closed).toBe(true);
  });

  it("removes guest bypass from first-run Welcome", () => {
    mounted = mount(
      createElement(FirstMealWelcome, {
        onExit: () => {},
        onGetStarted: () => {},
        onSignIn: () => {},
        onStartMeal: () => {},
        onPersonalize: () => {},
        personalizeRef: { current: null },
        settled: true,
        fromYou: false,
        profileSaved: false,
      }),
    );
    const text = mounted.host.textContent ?? "";
    expect(mounted.host.querySelector("h1")?.textContent).toBe("Every vitamin and mineral, measured.");
    expect(text).not.toContain("Other apps count macros");
    expect(text).toContain("Get started");
    expect(text).toContain("Already have an account? Sign in");
    expect(text).not.toMatch(/continue as guest/i);
    expect(text).not.toMatch(/go to diary/i);

    // The hero is the flat nutrient ring: 28 lit segments over a 28-segment
    // track, a symbol for each, and the finished "28 vitamins & minerals".
    const ring = mounted.host.querySelector<HTMLElement>('[data-testid="wnr-ring"]');
    expect(ring).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="lf-hero-card"]')).toBeNull();
    expect(mounted.host.querySelectorAll(".wnr-track-seg")).toHaveLength(28);
    expect(mounted.host.querySelectorAll(".wnr-seg")).toHaveLength(28);
    expect(Array.from(mounted.host.querySelectorAll(".wnr-sym-lit"), (el) => el.textContent)).toEqual([
      "A", "C", "D", "E", "K", "B1", "B2", "B3", "B6", "B9", "B12", "B5", "B7", "Ch",
      "Ca", "P", "Mg", "Fe", "Zn", "K", "Cu", "Mn", "Se", "I", "F", "Cl", "Mo", "Cr",
    ]);
    expect(ring!.getAttribute("data-reveal")).toBe("static");
    expect(mounted.host.querySelector(".wnr-num[data-last='true']")?.textContent).toBe("28");
    expect(mounted.host.querySelector(".wnr-caption")?.textContent).toBe("vitamins & minerals");
    // No ScoreRing3D / three.js in the welcome, and no violet.
    expect(mounted.host.querySelector("canvas")).toBeNull();
    const welcomeCss = readFileSync(resolve(process.cwd(), "src/styles/welcome-nutrient-ring.css"), "utf8");
    // Only the ring's greens, white and the app's own tokens: no violet.
    const hexes = new Set((welcomeCss.match(/#[0-9a-f]{6}\b/gi) ?? []).map((value) => value.toUpperCase()));
    expect([...hexes].sort()).toEqual(["#17784A", "#1F9254", "#3DD68C", "#FFFFFF"]);
  });

  it("the ring follows the Today ring's order, geometry and palette", () => {
    expect(RING_NUTRIENT_ORDER).toEqual(SCORE_NUTRIENT_IDS);
    expect(RING_SEGMENTS).toHaveLength(MICRONUTRIENT_RING_SEGMENTS);
    expect(RING_SEGMENTS.slice(0, 14).map((segment) => segment.id)).toContain("choline");
    expect(RING_SEGMENTS.slice(14).map((segment) => segment.id)[0]).toBe("calcium");
    expect(RING_SEGMENTS.map((segment) => segment.name)).toContain("Pantothenic acid");
    // The very function Today draws its segments with.
    expect(segmentPath(0, 28)).toBe(todaySegmentPath(0, 28));
    expect(segmentPath(27, 28)).toBe(todaySegmentPath(27, 28));
    const ringCss = readFileSync(resolve(process.cwd(), "src/styles/welcome-nutrient-ring.css"), "utf8");
    const hex = (value: number) => `#${value.toString(16).padStart(6, "0")}`.toUpperCase();
    expect(ringCss).toContain(`--wnr-lit: ${hex(SCORE_RING_PALETTE.light.accent)};`);
    expect(ringCss).toContain(`--wnr-lit: ${hex(SCORE_RING_PALETTE.dark.accent)};`);
  });

  it("the first launch's static import graph (entry and welcome) has no ScoreRing3D, three.js or diary model", () => {
    const seen = new Set<string>();
    const packages = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8");
      // Static value imports only: `import type` is erased and `import()` is lazy.
      for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/g)) {
        if (match[1]) continue;
        const target = match[2];
        if (!target.startsWith(".")) {
          packages.add(target);
          continue;
        }
        if (target.endsWith(".css") || /\.(png|jpe?g|svg|webp)$/.test(target)) continue;
        const base = resolve(file, "..", target);
        const found = [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find((candidate) => {
          try { readFileSync(candidate); return true; } catch { return false; }
        });
        if (found) walk(found);
      }
    };
    walk(resolve(process.cwd(), "src/components/firstmeal/FirstMealWelcome.tsx"));
    // ...and neither is anything the entry module loads before the app does.
    walk(resolve(process.cwd(), "src/main.tsx"));
    const files = [...seen].map((file) => file.replace(`${process.cwd()}/`, ""));
    expect(files).toContain("src/components/firstmeal/WelcomeNutrientRing.tsx");
    expect(files).toContain("src/components/micronutrientRingGeometry.ts");
    for (const heavy of ["ScoreRing3D", "DiaryNutrientPreview", "diaryNutrientPreviewModel", "nutrientProgressModel"]) {
      expect(files.filter((file) => file.includes(heavy))).toEqual([]);
    }
    expect([...packages].filter((name) => name === "three" || name.startsWith("three/"))).toEqual([]);
    // The collage's photographs are no longer imported (the files stay).
    expect(readFileSync(resolve(process.cwd(), "src/components/firstmeal/FirstMealWelcome.tsx"), "utf8")).not.toMatch(/assets\/welcome/);
  });

  it("the sweep lights the segments in order across 300 to 2300 ms, about 70 ms apart on average", () => {
    const times = RING_SEGMENTS.map((segment) => segment.litAt);
    expect([...times].sort((x, y) => x - y)).toEqual(times);
    expect(times[0]).toBeGreaterThan(SWEEP_START_MS);
    expect(times[27]).toBeLessThan(SWEEP_END_MS);
    const average = (times[27] - times[0]) / 27;
    expect(average).toBeGreaterThan(55);
    expect(average).toBeLessThan(75);
    expect(SWEEP_END_MS - SWEEP_START_MS).toBe(2000);
    // Ease-in-out: the head is slowest at the start and the end.
    expect(times[1] - times[0]).toBeGreaterThan(times[14] - times[13]);
    expect(times[27] - times[26]).toBeGreaterThan(times[14] - times[13]);
  });

  it("R41 P0-1 regression: the reveal plays once per arrival, replays only on a tap, and never loops unattended", () => {
    vi.useFakeTimers();
    try {
      mounted = mount(
        createElement(FirstMealWelcome, {
          onExit: () => {},
          onGetStarted: () => {},
          onSignIn: () => {},
          onStartMeal: () => {},
          onPersonalize: () => {},
          personalizeRef: { current: null },
          settled: false,
          fromYou: false,
          profileSaved: false,
        }),
      );
      const ring = mounted.host.querySelector<HTMLButtonElement>('[data-testid="wnr-ring"]')!;
      expect(ring.tagName).toBe("BUTTON");
      expect(ring.getAttribute("data-reveal")).toBe("playing");
      expect(mounted.host.querySelector('[data-testid="fm-welcome"]')?.getAttribute("data-arrival")).toBe("playing");

      // The two actions are real and clickable from the first frame.
      expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-get-started"]')!.disabled).toBe(false);
      expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-welcome-signin"]')!.disabled).toBe(false);

      act(() => { vi.advanceTimersByTime(REVEAL_MS - 50); });
      expect(ring.getAttribute("data-reveal")).toBe("playing");
      act(() => { vi.advanceTimersByTime(100); });
      expect(ring.getAttribute("data-reveal")).toBe("static");
      expect(mounted.host.querySelector('[data-testid="fm-welcome"]')?.getAttribute("data-arrival")).toBe("done");

      // Unattended it stays put.
      act(() => { vi.advanceTimersByTime(30_000); });
      expect(ring.getAttribute("data-reveal")).toBe("static");

      // A tap replays it from the start, once.
      act(() => ring.click());
      expect(ring.getAttribute("data-reveal")).toBe("playing");
      expect(ring.style.getPropertyValue("--wnr-elapsed")).toBe("0ms");
      act(() => { vi.advanceTimersByTime(REVEAL_MS + 100); });
      expect(ring.getAttribute("data-reveal")).toBe("static");
      act(() => { vi.advanceTimersByTime(30_000); });
      expect(ring.getAttribute("data-reveal")).toBe("static");
    } finally {
      vi.useRealTimers();
    }
  });

  it("the fast shell's hydration joins the reveal where it is and never restarts or doubles it", () => {
    const props = {
      onExit: () => {},
      onGetStarted: () => {},
      onSignIn: () => {},
      onStartMeal: () => {},
      onPersonalize: () => {},
      personalizeRef: { current: null },
      fromYou: false,
      profileSaved: false,
    };
    const ringOf = () => mounted!.host.querySelector<HTMLElement>('[data-testid="wnr-ring"]')!;

    // The shell starts the clock on its first frame...
    const handoff = { revealStartedAt: null as number | null, revealDone: false };
    mounted = mount(createElement(FirstMealWelcome, { ...props, settled: false, handoff }));
    expect(ringOf().getAttribute("data-reveal")).toBe("playing");
    expect(handoff.revealStartedAt).not.toBeNull();
    mounted.unmount();

    // ...the hydrated app mounts 1.2 s in and picks the timeline up there.
    handoff.revealStartedAt = performance.now() - 1200;
    mounted = mount(createElement(FirstMealWelcome, { ...props, settled: false, handoff }));
    expect(ringOf().getAttribute("data-reveal")).toBe("playing");
    const joined = parseFloat(ringOf().style.getPropertyValue("--wnr-elapsed"));
    expect(joined).toBeGreaterThan(1150);
    expect(joined).toBeLessThan(1500);
    expect(handoff.revealDone).toBe(false);
    mounted.unmount();

    // Mounting after the reveal's end shows the finished ring, silently.
    handoff.revealStartedAt = performance.now() - (REVEAL_MS + 500);
    mounted = mount(createElement(FirstMealWelcome, { ...props, settled: false, handoff }));
    expect(ringOf().getAttribute("data-reveal")).toBe("static");
    expect(handoff.revealDone).toBe(true);
    mounted.unmount();

    // Back from a later step: finished at once, whatever the clock says.
    const early = { revealStartedAt: performance.now() - 300, revealDone: false };
    mounted = mount(createElement(FirstMealWelcome, { ...props, settled: true, handoff: early }));
    expect(ringOf().getAttribute("data-reveal")).toBe("static");
    expect(early.revealDone).toBe(true);
  });

  it("Reduce Motion shows the finished ring with every label and 28, and no sweep or idle", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }));
    mounted = mount(
      createElement(FirstMealWelcome, {
        onExit: () => {},
        onGetStarted: () => {},
        onSignIn: () => {},
        onStartMeal: () => {},
        onPersonalize: () => {},
        personalizeRef: { current: null },
        settled: false,
        fromYou: false,
        profileSaved: false,
      }),
    );
    const ring = mounted.host.querySelector<HTMLElement>('[data-testid="wnr-ring"]')!;
    expect(ring.getAttribute("data-reveal")).toBe("static");
    expect(ring.getAttribute("data-motion")).toBe("still");
    // Nothing to replay, so the ring is a picture and not a dead button.
    expect(ring.tagName).toBe("DIV");
    expect(ring.getAttribute("role")).toBe("img");
    expect(mounted.host.querySelectorAll(".wnr-sym-lit")).toHaveLength(28);
    expect(mounted.host.querySelector(".wnr-num[data-last='true']")?.textContent).toBe("28");
    expect(mounted.host.querySelector(".wnr-head")).toBeNull();
    expect(mounted.host.querySelector(".wnr-idle")).toBeNull();
    expect(mounted.host.querySelector('[data-testid="fm-welcome"]')?.getAttribute("data-arrival")).toBe("done");
    expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-get-started"]')).not.toBeNull();
    expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-welcome-signin"]')).not.toBeNull();
  });

  it("replays opened from You keep Close, Log a meal and Personalize", () => {
    mounted = mount(
      createElement(FirstMealWelcome, {
        onExit: () => {},
        onGetStarted: () => {},
        onSignIn: () => {},
        onStartMeal: () => {},
        onPersonalize: () => {},
        personalizeRef: { current: null },
        settled: false,
        fromYou: true,
        profileSaved: false,
      }),
    );
    expect(mounted.host.querySelector('[data-testid="fm-welcome-close"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="fm-log-a-meal"]')?.textContent).toBe("Log a meal");
    expect(mounted.host.querySelector('[data-testid="fm-personalize-nutrition"]')?.textContent).toBe("Personalize nutrition");
    expect(mounted.host.querySelector('[data-testid="fm-get-started"]')).toBeNull();
  });
});

describe("R35 — Essential Nutrients Tutorial", () => {
  it("auto-opens on first Nutrients visit, walks adaptive Macro → Micro flow, persists familiarity + seen flag, and replays via Guide", () => {
    expect(hasSeenNutrientsTutorial()).toBe(false);
    mounted = mount(createElement(NutrientsScreen));

    const dialog = document.body.querySelector('[data-testid="nutrients-tutorial"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("How familiar are you with macros?");

    const clickOption = (label: string) => {
      const btn = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
        .find((b) => b.textContent?.trim() === label);
      expect(btn, `option ${label}`).toBeDefined();
      act(() => btn!.click());
    };
    const clickFooterBtn = (label: string) => {
      const btn = Array.from(dialog!.querySelectorAll<HTMLButtonElement>("footer button"))
        .find((b) => b.textContent?.trim() === label);
      expect(btn, `footer button ${label}`).toBeDefined();
      act(() => btn!.click());
    };

    // Beginner macro path: 2 ultra-short cards then micro question
    clickOption("New to them");
    expect(dialog!.textContent).toContain("Protein, carbs and fat");
    clickFooterBtn("Next");
    expect(dialog!.textContent).toContain("Fiber");
    clickFooterBtn("Next");

    expect(dialog!.textContent).toContain("How familiar are you with micronutrients?");
    clickOption("New to them");
    expect(dialog!.textContent).toContain("Key vitamins & minerals");
    clickFooterBtn("Next");
    expect(dialog!.textContent).toContain("Reading your bars");
    clickFooterBtn("Done");

    expect(document.body.querySelector('[data-testid="nutrients-tutorial"]')).toBeNull();
    expect(window.localStorage.getItem(NUTRIENTS_TUTORIAL_SEEN_KEY)).toBe("1");
    expect(JSON.parse(window.localStorage.getItem("mike:nutrients-familiarity:v1") ?? "{}")).toEqual({
      macros: "beginner",
      micros: "beginner",
    });

    // Replays cleanly via the Guide button
    const replayBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="open-nutrients-tutorial"]');
    expect(replayBtn).not.toBeNull();
    expect(replayBtn!.textContent?.trim()).toBe("Guide");
    act(() => replayBtn!.click());
    expect(document.body.querySelector('[data-testid="nutrients-tutorial"]')).not.toBeNull();
  });
});

describe("R52 — Categorized onboarding with Imperial (ft/in, lb) & Metric (cm, kg) + matching X close", () => {
  it("walks through the profile, goal, manual activity and reminders and persists the exact metric profile", () => {
    let savedFlag: boolean | null = null;
    mounted = mount(createElement(NutritionSetup, { onFinish: (saved) => { savedFlag = saved; } }));

    // Step 1: About you (typed Age & Gender only — no height/weight wall)
    const ageInput = mounted.host.querySelector<HTMLInputElement>('input#ns-age[data-testid="ns-age-input"]');
    expect(ageInput).not.toBeNull();
    expect(mounted.host.querySelector("#ns-height-ft")).toBeNull();
    expect(mounted.host.querySelector("#ns-weight")).toBeNull();

    const setInput = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setter.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    setInput(ageInput!, "29");
    expect(ageInput!.value).toBe("29");
    const maleBtn = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
      .find((b) => b.textContent?.trim() === "Male");
    expect(maleBtn).toBeDefined();
    act(() => maleBtn!.click());
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());

    // Step 2: Height with Imperial (ft & in) default and Metric (cm) toggle
    expect(mounted.host.textContent).toContain("How tall are you?");
    const ftInput = mounted.host.querySelector<HTMLInputElement>("#ns-height-ft")!;
    const inInput = mounted.host.querySelector<HTMLInputElement>("#ns-height-in")!;
    expect(ftInput).not.toBeNull();
    expect(inInput).not.toBeNull();
    setInput(ftInput, "5");
    setInput(inInput, "10");
    // Switching to Metric converts 5 ft 10 in -> ~177.8 cm and switching back keeps 5 ft 10 in
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-unit-metric"]')!.click());
    expect(mounted.host.querySelector<HTMLInputElement>("#ns-height-cm")?.value).toBe("177.8");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-unit-imperial"]')!.click());
    expect(mounted.host.querySelector<HTMLInputElement>("#ns-height-ft")?.value).toBe("5");
    expect(mounted.host.querySelector<HTMLInputElement>("#ns-height-in")?.value).toBe("10");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-continue"]')!.click());

    // Step 3: Weight uses the chosen Imperial units (no extra hint text)
    expect(mounted.host.textContent).toContain("What’s your weight?");
    expect(mounted.host.textContent).toContain("Weight (lb)");
    expect(mounted.host.textContent).not.toContain("Optional — helps estimate daily calories and protein.");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')).toBeNull();

    setInput(mounted.host.querySelector<HTMLInputElement>("#ns-weight")!, "165");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-weight-continue"]')!.click());

    // Step 4: Goal (Maintain default)
    expect(mounted.host.textContent).toContain("What’s your goal?");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-continue"]')!.click());

    expect(mounted.host.textContent).toContain("Yes, sync Apple Health workouts");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-activity-manual"]')!.click());
    const clickActivity = (label: string) => {
      const btn = Array.from(mounted!.host.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
        .find((b) => b.textContent?.includes(label));
      expect(btn).toBeDefined();
      act(() => btn!.click());
    };

    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-activity-option-sedentary"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("desk job");
    clickActivity("Lightly active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("1–3 days");
    clickActivity("Very active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("6–7 days");
    // Clicking the selected activity again deselects it and silences Mike
    clickActivity("Very active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')).toBeNull();

    clickActivity("Moderately active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("3–5 days");
    expect(mounted.host.querySelector('[data-testid="nutrition-profile-preview"]')).not.toBeNull();
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-activity-continue"]')!.click());

    expect(mounted.host.textContent).toContain("Foods to leave out");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-none"]')!.click());
    expect(savedFlag).toBe(true);

    const saved = loadProfile().profile;
    expect(saved.age).toBe(29);
    expect(saved.sex).toBe("male");
    expect(Math.round(saved.heightCm ?? 0)).toBe(178);
    expect(Math.round(saved.weightKg ?? 0)).toBe(75);
    expect(saved.activity).toBe("moderate");
  });

  it("renders a matching X close icon button on Quick log with accessible Close label", () => {
    mounted = mount(createElement(QuickLogScreen));
    const closeBtn = mounted.host.querySelector<HTMLButtonElement>('button.mike-close-btn[aria-label="Close"]');
    expect(closeBtn).not.toBeNull();
    expect(closeBtn?.querySelector("svg")).not.toBeNull();
    expect(closeBtn?.textContent?.trim()).toBe("");
  });
});
