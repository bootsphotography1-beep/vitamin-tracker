import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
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
  FAMILY_LIGHT_TIMES,
  REVEAL_MS,
  RING_SEGMENTS,
  SWEEP_END_MS,
  SWEEP_START_MS,
} from "../src/components/firstmeal/WelcomeNutrientRing";
import { RING_NUTRIENT_ORDER, segmentPath } from "../src/components/micronutrientRingGeometry";
import { segmentPath as todaySegmentPath } from "../src/components/DiaryNutrientPreview";
import { MICRONUTRIENT_RING_SEGMENTS, SCORE_NUTRIENT_IDS } from "../src/components/diaryNutrientPreviewModel";
import { familyColor, familyOfRingIndex } from "../src/lib/nutrientFamilies";
import * as feedback from "../src/lib/haptics";
import { ReferenceSettings } from "../src/components/reference/ReferenceSettings";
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
    // Diet and Foods to avoid moved from More to You > Food (More/You pass).
    expect(text).not.toContain("Foods to avoid");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="more-identity"]')!.click());
    expect(mounted.host.querySelector('[data-testid="you-screen"]')?.textContent).toContain("Foods to avoid");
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
    // The Account row says how you signed in; the address itself is shown (masked) on Account.
    expect(mounted.host.querySelector('[data-testid="open-account"]')?.textContent).toMatch(/Signed in (with email|· Not backed up)/);
    const signInRow = Array.from(mounted.host.querySelectorAll("button.mo-row")).find((b) =>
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
    // Dec 14: the true first launch is "What's in your meal?" (Figma Onboarding 289:5515). The nutrient ring now belongs to the
    // replay opened from You, which the next block of tests covers.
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
      }),
    );
    const text = mounted.host.textContent ?? "";
    expect(mounted.host.querySelector("h1")?.textContent).toBe("What\u2019s in your meal?");
    expect(text).toContain("Log my first meal");
    expect(text).toContain("I already have an account");
    expect(text).not.toMatch(/continue as guest/i);
    expect(text).not.toMatch(/go to diary/i);
    expect(mounted.host.querySelector('[data-testid="wnr-ring"]')).toBeNull();
    expect(mounted.host.querySelector("canvas")).toBeNull();
  });

  it("the replay opened from You keeps the flat nutrient ring: 28 lit segments, a symbol for each, and the finished 28", () => {
    mounted = mount(
      createElement(FirstMealWelcome, {
        onExit: () => {},
        onGetStarted: () => {},
        onSignIn: () => {},
        onStartMeal: () => {},
        onPersonalize: () => {},
        personalizeRef: { current: null },
        settled: true,
        fromYou: true,
      }),
    );
    expect(mounted.host.querySelector("h1")?.textContent).toBe("Mike tracks all 28 vitamins and minerals.");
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
    expect(FAMILY_LIGHT_TIMES.size).toBe(5);
    expect([...FAMILY_LIGHT_TIMES.values()]).toEqual([0, 5, 14, 17, 23].map((index) => RING_SEGMENTS[index].litAt));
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
    const files = [...seen].map((file) => relative(process.cwd(), file).split(sep).join("/"));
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
    const haptic = vi.spyOn(feedback, "haptic").mockImplementation(() => {});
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
          fromYou: true,
        }),
      );
      const ring = mounted.host.querySelector<HTMLButtonElement>('[data-testid="wnr-ring"]')!;
      expect(ring.tagName).toBe("BUTTON");
      expect(ring.getAttribute("data-reveal")).toBe("playing");
      expect(mounted.host.querySelector('[data-testid="fm-welcome"]')?.getAttribute("data-arrival")).toBe("playing");

      const segments = Array.from(ring.querySelectorAll<SVGPathElement>(".wnr-seg"));
      expect(segments.map((path) => path.style.getPropertyValue("--wnr-family")))
        .toEqual(RING_SEGMENTS.map((_, index) => familyColor(familyOfRingIndex(index))));
      expect(new Set(segments.map((path) => path.style.getPropertyValue("--at"))).size).toBe(5);

      // The two actions are real and clickable from the first frame.
      expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-log-a-meal"]')!.disabled).toBe(false);
      expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-personalize-nutrition"]')!.disabled).toBe(false);

      act(() => { vi.advanceTimersByTime(REVEAL_MS - 50); });
      expect(haptic.mock.calls).toEqual([
        ["selection"], ["selection"], ["selection"], ["selection"], ["selection"], ["light"],
      ]);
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
      haptic.mockRestore();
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
      fromYou: true,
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
        fromYou: true,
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
    expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-log-a-meal"]')).not.toBeNull();
    expect(mounted.host.querySelector<HTMLButtonElement>('[data-testid="fm-personalize-nutrition"]')).not.toBeNull();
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
      }),
    );
    expect(mounted.host.querySelector('[data-testid="fm-welcome-close"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="fm-log-a-meal"]')?.textContent).toBe("Log a meal");
    expect(mounted.host.querySelector('[data-testid="fm-personalize-nutrition"]')?.textContent).toBe("Personalize nutrition");
    expect(mounted.host.querySelector('[data-testid="fm-get-started"]')).toBeNull();
  });
});

