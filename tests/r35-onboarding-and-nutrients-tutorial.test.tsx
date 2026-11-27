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

  it("saves edited AM/PM meal times before granting reminder consent", () => {
    const onFinish = vi.fn();
    mounted = mount(createElement(ReminderProvider, null,
      createElement(NutritionSetup, { initialStep: "reminders", onFinish }),
    ));
    act(() => click("ns-reminders-yes"));
    expect(mounted.host.querySelector('[aria-label="Breakfast period"] [aria-checked="true"]')?.textContent).toBe("AM");
    expect(mounted.host.querySelector('[aria-label="Lunch period"] [aria-checked="true"]')?.textContent).toBe("PM");
    expect(mounted.host.querySelector('[aria-label="Dinner period"] [aria-checked="true"]')?.textContent).toBe("PM");
    const breakfastHour = mounted.host.querySelector<HTMLSelectElement>('select[aria-label="Breakfast hour"]')!;
    act(() => {
      breakfastHour.value = "9";
      breakfastHour.dispatchEvent(new Event("change", { bubbles: true }));
    });
    act(() => click("ns-reminders-continue"));
    const { schedule, consent } = loadReminders().state;
    expect(schedule?.meals.map((meal) => [meal.name, meal.time])).toEqual([
      ["Breakfast", "09:00"], ["Lunch", "12:30"], ["Dinner", "18:30"],
    ]);
    expect(consent.granted).toBe(true);
    expect(onFinish).toHaveBeenCalledOnce();
  });

  it("keeps reminders off after No thanks, even with otherwise valid saved times", () => {
    const saved = defaultPersistedReminders();
    saveReminders({ ...saved, schedule: defaultSchedule("UTC"), consent: { ...saved.consent, granted: true } });
    mounted = mount(createElement(ReminderProvider, null,
      createElement(NutritionSetup, { initialStep: "reminders", onFinish: vi.fn() }),
    ));
    act(() => click("ns-reminders-no"));
    act(() => click("ns-reminders-continue"));
    expect(loadReminders().state.consent.granted).toBe(false);
  });

  it("saves midnight and 2 AM with the explicitly selected next-day offset", () => {
    mounted = mount(createElement(ReminderProvider, null,
      createElement(NutritionSetup, { initialStep: "reminders", onFinish: vi.fn() }),
    ));
    act(() => click("ns-reminders-yes"));
    const setTimePart = (label: string, value: string) => {
      const select = mounted!.host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
      act(() => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    setTimePart("Breakfast hour", "12");
    setTimePart("Dinner hour", "2");
    setTimePart("Dinner minute", "0");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[aria-label="Dinner period"] [role="radio"]')!.click());
    act(() => mounted!.host.querySelector<HTMLInputElement>('input[aria-label="Dinner next day"]')!.click());
    act(() => click("ns-reminders-continue"));
    const { schedule } = loadReminders().state;
    expect(schedule?.meals[0]).toMatchObject({ name: "Breakfast", time: "00:00", dayOffset: 0 });
    expect(schedule?.meals[2]).toMatchObject({ name: "Dinner", time: "02:00", dayOffset: 1 });
  });
});

describe("R35 — Sample diary removed", () => {
  it("omits Load sample diary from Preferences while keeping Foods to leave out", () => {
    mounted = mount(createElement(PreferencesScreen));
    const text = mounted.host.textContent ?? "";
    expect(text).not.toMatch(/load sample diary/i);
    expect(text).not.toMatch(/try it with sample data/i);
    expect(text).toContain("Foods to leave out");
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
    expect(mounted.host.textContent).toContain("Would you like meal reminders?");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-no"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-continue"]')!.click());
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
    expect(text).toContain("Better eating");
    expect(text).toContain("Get started");
    expect(text).toContain("Already have an account? Sign in");
    expect(text).not.toMatch(/continue as guest/i);
    expect(text).not.toMatch(/go to diary/i);

    const heroCard = mounted.host.querySelector<HTMLButtonElement>('[data-testid="lf-hero-card"]');
    expect(heroCard).not.toBeNull();
    expect(heroCard!.getAttribute("aria-pressed")).toBe("false");
    act(() => heroCard!.click());
    expect(heroCard!.getAttribute("aria-pressed")).toBe("true");
    expect(mounted.host.textContent).toContain("Avocado sourdough");
    expect(mounted.host.textContent).toContain("Sourdough");
    expect(mounted.host.textContent).toContain("136 kcal");
    expect(heroCard!.getAttribute("aria-label")).toContain("Carbs 35 grams, Fat 18 grams, Protein 14 grams");
  });

  it("R41 P0-1 regression: tapping the collapsed hero card always counts to 346 kcal and never loops unattended", () => {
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
          settled: true,
          fromYou: false,
          profileSaved: false,
        }),
      );
      const heroCard = mounted.host.querySelector<HTMLButtonElement>('[data-testid="lf-hero-card"]')!;
      // Tap immediately while still in collage state
      act(() => heroCard.click());
      expect(heroCard.getAttribute("aria-pressed")).toBe("true");

      // Advance past the 520 ms calorie roll-up
      act(() => { vi.advanceTimersByTime(800); });
      const kcalEl = mounted.host.querySelector(".lf-hero-kcal strong");
      expect(kcalEl?.textContent).toBe("346");

      // Wait 15 seconds: must NOT auto-collapse unattended (P1-3)
      act(() => { vi.advanceTimersByTime(15_000); });
      expect(heroCard.getAttribute("aria-pressed")).toBe("true");
      expect(kcalEl?.textContent).toBe("346");

      // User tap collapses and re-expanding immediately shows 346 (no 0 kcal glitch)
      act(() => heroCard.click());
      expect(heroCard.getAttribute("aria-pressed")).toBe("false");
      act(() => heroCard.click());
      expect(heroCard.getAttribute("aria-pressed")).toBe("true");
      expect(mounted.host.querySelector(".lf-hero-kcal strong")?.textContent).toBe("346");
    } finally {
      vi.useRealTimers();
    }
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
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-no"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-continue"]')!.click());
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
