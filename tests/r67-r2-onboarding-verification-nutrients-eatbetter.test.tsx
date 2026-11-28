import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { NutritionProfileForm } from "../src/components/nutrition-setup/NutritionProfileForm";
import { WeightGoalWheel } from "../src/components/nutrition-setup/WeightGoalWheel";
import { SigninScreen } from "../src/components/SigninScreen";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import {
  NUTRIENTS_FAMILIARITY_KEY,
  readNutrientsFamiliarity,
} from "../src/components/EssentialNutrientsTutorial";
import { RecommendationsScreen } from "../src/components/RecommendationsScreen";
import {
  estimateNutritionTargets,
  type NutritionTargets,
} from "../src/lib/nutritionTargets";
import {
  cleanProfile,
  loadProfile,
  saveProfile,
  type NutritionProfile,
} from "../src/lib/nutrientReference";
import { loadReminders } from "../src/lib/reminderSchedule";
import {
  AUTH_SESSION_KEY,
  consumeAuthCallbackFromUrl,
  resendVerificationEmail,
  signUpWithEmail,
  verifyEmailOtp,
} from "../src/lib/supabaseAuth";
import { askMikeForRecipes } from "../src/lib/mikeRecipeAssistant";
import { FOOD_MAP } from "../src/data/foods";
import { STORAGE_KEY } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";
import { saveUnitSystem } from "../src/components/nutrition-setup/units";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function makeFakeJwt(sub: string, email: string, expSecondsFromNow = 3600): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })).replace(/=/g, "");
  const exp = Math.floor(Date.now() / 1000) + expSecondsFromNow;
  const payload = btoa(JSON.stringify({ sub, email, exp })).replace(/=/g, "");
  return `${header}.${payload}.sig`;
}

let mounted: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  window.localStorage.clear();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  document.body.innerHTML = "";
});

describe("R67 · Req 1–3: Typed Age, Clean Weight Step, Weight Goal Math & Scroll Wheel", () => {
  it("uses a direct numeric age input, removes weight hint, and supports Cut / Maintain / Gain with target wheel", () => {
    saveUnitSystem("imperial");
    const onFinish = vi.fn();
    mounted = mount(withProviders(createElement(NutritionSetup, { onFinish })));

    // Req 1: Typed age input (no select combobox)
    expect(mounted.host.querySelector('button#ns-age[role="combobox"]')).toBeNull();
    const ageInput = mounted.host.querySelector<HTMLInputElement>('input[data-testid="ns-age-input"]')!;
    expect(ageInput).not.toBeNull();
    expect(ageInput.type).toBe("number");
    setInputValue(ageInput, "17");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toContain("18");

    setInputValue(ageInput, "32");
    const femaleBtn = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
      .find((b) => b.textContent?.trim() === "Female")!;
    act(() => femaleBtn.click());
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());

    // Height
    setInputValue(mounted.host.querySelector<HTMLInputElement>("#ns-height-ft")!, "5");
    setInputValue(mounted.host.querySelector<HTMLInputElement>("#ns-height-in")!, "5");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-continue"]')!.click());

    // Req 2: Weight heading has no redundant explanatory subtext
    expect(mounted.host.textContent).toContain("What’s your weight?");
    expect(mounted.host.textContent).not.toContain("Optional — helps estimate daily calories and protein.");
    setInputValue(mounted.host.querySelector<HTMLInputElement>("#ns-weight")!, "150");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-weight-continue"]')!.click());

    // Req 3: Goal step right after Weight
    expect(mounted.host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("goal");
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel"]')).toBeNull();

    // Tap Cut -> WeightGoalWheel opens with live target weight and calories
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-cut"]')!.click());
    const wheel = mounted.host.querySelector('[data-testid="ns-goal-wheel"]')!;
    expect(wheel).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-readout"]')?.textContent).toBe("−10 lb");
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-target"]')?.textContent).toBe("150 lb → 140 lb");

    // Nudge wheel up & keyboard right
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-wheel-up"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-readout"]')?.textContent).toBe("−11 lb");
    const track = mounted.host.querySelector<HTMLDivElement>('[data-testid="ns-goal-wheel-track"]')!;
    act(() => track.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-readout"]')?.textContent).toBe("−12 lb");
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-target"]')?.textContent).toBe("150 lb → 138 lb");

    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-continue"]')!.click());
    expect(mounted.host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("activity");

    const saved = loadProfile().profile;
    expect(saved.goal).toBe("cut");
    expect(saved.goalDeltaKg).toBeLessThan(0);
  });

  it("computes Cut deficit/floor, Gain surplus, Maintain compatibility, and clamps goalDeltaKg in cleanProfile", () => {
    const base: NutritionProfile = { sex: "male", age: 35, heightCm: 180, weightKg: 80, activity: "moderate" };
    const maintain: NutritionTargets = estimateNutritionTargets(base)!;
    expect(maintain.energy).toBe(2700);
    expect(estimateNutritionTargets({ ...base, goal: "maintain" })).toEqual(maintain);

    // Cut: 4.5 kg default -> ~400 kcal deficit and 25/45/30 split
    const cut = estimateNutritionTargets({ ...base, goal: "cut", goalDeltaKg: -4.5 })!;
    expect(cut.energy).toBe(2300);
    expect(cut.protein).toBeCloseTo((2300 * 0.25) / 4, 5);
    expect(cut.carbohydrates).toBeCloseTo((2300 * 0.45) / 4, 5);
    expect(cut.totalFat).toBeCloseTo((2300 * 0.3) / 9, 5);

    // Cut omitted goalDeltaKg uses safe default instead of 0
    expect(estimateNutritionTargets({ ...base, goal: "cut" })!.energy).toBe(2300);

    // Cut enforces 1200 female / 1500 male floors
    const smallFemaleCut = estimateNutritionTargets({
      sex: "female", age: 65, heightCm: 150, weightKg: 45, activity: "sedentary", goal: "cut", goalDeltaKg: -20,
    })!;
    expect(smallFemaleCut.energy).toBe(1200);
    const smallMaleCut = estimateNutritionTargets({
      sex: "male", age: 65, heightCm: 155, weightKg: 50, activity: "sedentary", goal: "cut", goalDeltaKg: -20,
    })!;
    expect(smallMaleCut.energy).toBe(1500);

    // Gain: surplus + 25/50/25 split
    const gain = estimateNutritionTargets({ ...base, goal: "gain", goalDeltaKg: 9 })!;
    expect(gain.energy).toBe(3100);
    expect(gain.protein).toBeCloseTo((3100 * 0.25) / 4, 5);
    expect(gain.carbohydrates).toBeCloseTo((3100 * 0.5) / 4, 5);
    expect(gain.totalFat).toBeCloseTo((3100 * 0.25) / 9, 5);

    expect(cleanProfile({ goal: "cut", goalDeltaKg: -140 }).goalDeltaKg).toBe(-90);
    expect(cleanProfile({ goal: "gain", goalDeltaKg: 120 }).goalDeltaKg).toBe(90);
  });

  it("allows viewing and editing goal + goalDeltaKg in NutritionProfileForm and renders WeightGoalWheel with calories", () => {
    const onSubmit = vi.fn();
    mounted = mount(
      createElement(NutritionProfileForm, {
        profile: { age: 30, sex: "female", heightCm: 165, weightKg: 65, activity: "moderate", goal: "gain", goalDeltaKg: 4.5 },
        onSubmit,
      }),
    );
    expect(mounted.host.querySelector<HTMLInputElement>('[data-testid="ns-profile-age-input"]')?.value).toBe("30");
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel"]')?.getAttribute("data-goal")).toBe("gain");
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-calories"]')?.textContent).toContain("kcal per day");

    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-profile-goal-cut"]')!.click());
    act(() => mounted!.host.querySelector<HTMLFormElement>("form.ns-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ goal: "cut" }));

    mounted.unmount();
    mounted = mount(
      createElement(WeightGoalWheel, {
        goal: "cut",
        units: "metric",
        magnitudeKg: 5,
        currentWeightKg: 70,
        onChange: vi.fn(),
        calories: 1900,
      }),
    );
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-readout"]')?.textContent).toBe("−5 kg");
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel-target"]')?.textContent).toBe("70 kg → 65 kg");
  });
});

describe("R67 · Req 4–6: Dynamic Exclusions CTA, Dynamic Meal Timing & FirstMealFlow Back Fix", () => {
  it("shows ONLY No exclusions when empty, switches to ONLY Continue when selected, and returns to reminders on Back from Choose Meal", () => {
    saveProfile({ age: 30, sex: "female", heightCm: 165, weightKg: 62, activity: "light", goal: "cut", goalDeltaKg: -5 });
    mounted = mount(withProviders(createElement(NutritionSetup, { initialStep: "exclusions", onFinish: vi.fn() })));

    // Req 4: Only "No exclusions" shown initially
    expect(mounted.host.querySelector('[data-testid="ns-exclusions-none"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="ns-exclusions-continue"]')).toBeNull();

    // Selecting Vegan swaps button to Continue
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-diet-select"]')!.click());
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="ns-diet-select-listbox"] [data-value="vegan"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-exclusions-none"]')).toBeNull();
    const cont = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-continue"]')!;
    expect(cont).not.toBeNull();
    expect(cont.textContent?.trim()).toBe("Continue");
    act(() => cont.click());

    // Req 5: Dynamic meal timing presets, timeline markers, toggles, and 15m nudges
    expect(mounted.host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("reminders");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-yes"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-reminder-timeline"]')).not.toBeNull();

    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminder-preset-early"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-reminder-marker-breakfast"]')?.getAttribute("aria-label")).toContain("6:30 AM");

    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminder-later-breakfast"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-reminder-marker-breakfast"]')?.getAttribute("aria-label")).toContain("6:45 AM");

    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminder-toggle-lunch"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-reminder-toggle-lunch"]')?.getAttribute("aria-checked")).toBe("false");

    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-continue"]')!.click());
    const rem = loadReminders().state;
    expect(rem.consent.granted).toBe(true);
    expect(rem.schedule?.meals.find((m) => m.name === "Breakfast")?.time).toBe("06:45");
    expect(rem.schedule?.meals.find((m) => m.name === "Lunch")?.enabled).toBe(false);
  });

  it("returns from Let's log your first meal directly to the last NutritionSetup step (reminders) with saved state intact", async () => {
    saveProfile({ age: 28, sex: "male", heightCm: 180, weightKg: 80, activity: "moderate", goal: "gain", goalDeltaKg: 5 });
    mounted = mount(withProviders(createElement(FirstMealFlow, { initialWelcomeAction: "get-started" })));
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    // Jump through setup cleanly to choose-meal via skip/continue
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-continue"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-weight-continue"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-continue"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-activity-continue"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-none"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-yes"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminder-preset-late"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-reminders-continue"]')!.click());
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    // Now on "Let's log your first meal"
    expect(mounted.host.textContent).toContain("Let’s log your first meal");
    const backBtn = mounted.host.querySelector<HTMLButtonElement>("button.fm-back")!;
    act(() => backBtn.click());
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    // Back lands on NutritionSetup reminders (NOT Welcome) with Late riser times intact
    const setup = mounted.host.querySelector('[data-testid="nutrition-setup"]');
    expect(setup).not.toBeNull();
    expect(setup?.getAttribute("data-step")).toBe("reminders");
    expect(mounted.host.querySelector('[data-testid="ns-reminders-yes"]')?.getAttribute("aria-checked")).toBe("true");
    expect(mounted.host.querySelector('[data-testid="ns-reminder-marker-dinner"]')?.getAttribute("aria-label")).toContain("8:00 PM");

    // Stepping back further reveals saved goal & age intact
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-back"]')!.click()); // -> exclusions
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-back"]')!.click()); // -> activity
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-back"]')!.click()); // -> goal
    expect(mounted.host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("goal");
    expect(mounted.host.querySelector('[data-testid="ns-goal-gain"]')?.getAttribute("aria-checked")).toBe("true");
  });
});

describe("R67 · Req 7: Clean Account Creation & Supabase Email Verification Flow", () => {
  it("strips device-storage copy and handles GoTrue signup redirect, resend, OTP verification, and URL callback", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://mock-project.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_testkey123456");

    const calls: Array<{ url: string; body: unknown }> = [];
    const jwt = makeFakeJwt("user-99", "svetlana@example.com");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });
      if (url.includes("/auth/v1/signup")) {
        return { ok: true, json: async () => ({ id: "user-99", email: "svetlana@example.com" }) } as Response;
      }
      if (url.includes("/auth/v1/resend")) {
        return { ok: true, json: async () => ({}) } as Response;
      }
      if (url.includes("/auth/v1/verify")) {
        return {
          ok: true,
          json: async () => ({
            access_token: jwt,
            refresh_token: "refresh-99",
            expires_in: 3600,
            user: { id: "user-99", email: "svetlana@example.com" },
          }),
        } as Response;
      }
      return { ok: false, status: 400, json: async () => ({ msg: "Unexpected" }) } as Response;
    });

    const onSuccess = vi.fn();
    mounted = mount(withProviders(createElement(SigninScreen, { initialMode: "signup", subtitle: "", onSuccess })));

    expect(mounted.host.querySelector("h1")?.textContent).toBe("Create your account");
    expect(mounted.host.textContent).not.toContain("stored on this device");
    expect(mounted.host.querySelector(".screen-sub")).toBeNull();

    setInputValue(mounted.host.querySelector<HTMLInputElement>('input[type="email"]')!, "svetlana@example.com");
    setInputValue(mounted.host.querySelector<HTMLInputElement>('input[type="password"]')!, "strongpass123");
    await act(async () => {
      mounted!.host.querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(calls[0].url).toContain("/auth/v1/signup?redirect_to=");
    const verifyPanel = mounted.host.querySelector('[data-testid="signin-verify-email"]');
    expect(verifyPanel).not.toBeNull();
    expect(verifyPanel?.textContent).toContain("svetlana@example.com");

    await act(async () => {
      mounted!.host.querySelector<HTMLButtonElement>('[data-testid="signin-resend-email"]')!.click();
    });
    expect(calls.some((c) => c.url.includes("/auth/v1/resend"))).toBe(true);
    expect(verifyPanel?.textContent).toContain("Verification email sent");

    const codeInput = verifyPanel!.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')!;
    setInputValue(codeInput, "654321");
    await act(async () => {
      verifyPanel!.querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(calls.some((c) => c.url.includes("/auth/v1/verify"))).toBe(true);
    expect(onSuccess).toHaveBeenCalledOnce();
    expect(JSON.parse(window.localStorage.getItem(AUTH_SESSION_KEY) ?? "{}").user?.email).toBe("svetlana@example.com");

    // URL hash callback preserves unrelated query params and strips auth hash fragments
    window.history.replaceState(null, "", "/?tab=diary#access_token=" + jwt + "&refresh_token=r1&type=signup&foo=bar");
    const parsed = consumeAuthCallbackFromUrl();
    expect(parsed?.user.id).toBe("user-99");
    expect(window.location.search).toBe("?tab=diary");
    expect(window.location.hash).toBe("#foo=bar");
    expect(await signUpWithEmail("a@b.com", "strongpass123")).toMatchObject({ ok: true, needsConfirmation: true });
    expect(await resendVerificationEmail("a@b.com")).toMatchObject({ ok: true });
    expect(await verifyEmailOtp("a@b.com", "123456")).toMatchObject({ ok: true });

    // Static Vite env access must be used so Vite bundles inline public Supabase keys
    const supabaseAuthSrc = readFileSync(resolve(process.cwd(), "src/lib/supabaseAuth.ts"), "utf8");
    expect(supabaseAuthSrc).toContain("import.meta.env.VITE_SUPABASE_URL");
    expect(supabaseAuthSrc).toContain("import.meta.env.VITE_SUPABASE_ANON_KEY");
  });
});

describe("R67 · Req 8: Adaptive Nutrients Onboarding & Deslopified NutrientsScreen", () => {
  it("persists Macro/Micro familiarity, tailors cards across all 3 levels, removes slop, and adapts NutrientsScreen", () => {
    const oats = FOOD_MAP["usda-173904"]!;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [{ id: "o1", date: todayKey(), foodId: oats.id, grams: 80, name: oats.name, meal: "breakfast", addedAt: 1 }],
      }),
    );

    mounted = mount(withProviders(createElement(NutrientsScreen)));
    const dialog = () => document.body.querySelector('[data-testid="nutrients-tutorial"]')!;
    expect(dialog()).not.toBeNull();
    expect(dialog().textContent).not.toContain("Your dashboard");
    expect(dialog().querySelector(".mike-nt-hero-band, .mike-nt-emblem, .mike-nt-role-pill")).toBeNull();

    const pickOption = (label: string) => {
      const opt = Array.from(dialog().querySelectorAll<HTMLButtonElement>('[role="radio"]'))
        .find((b) => b.textContent?.trim() === label)!;
      act(() => opt.click());
    };
    const clickFooter = (label: string) => {
      const btn = Array.from(dialog().querySelectorAll<HTMLButtonElement>("footer button"))
        .find((b) => b.textContent?.trim() === label)!;
      act(() => btn.click());
    };

    // Skip without answering writes nothing to familiarity key
    act(() => dialog().querySelector<HTMLButtonElement>("button.mike-nt-skip")!.click());
    expect(window.localStorage.getItem(NUTRIENTS_FAMILIARITY_KEY)).toBeNull();
    expect(readNutrientsFamiliarity()).toEqual({ macros: null, micros: null });
    expect(mounted.host.querySelector(".mike-jargon-help")).not.toBeNull();

    // Basics path: 1 macro card + 1 micro card
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="open-nutrients-tutorial"]')!.click());
    pickOption("Know the basics");
    expect(dialog().textContent).toContain("How Mike tracks macros");
    expect(dialog().textContent).toContain("Today:");
    clickFooter("Next");
    pickOption("Know the basics");
    expect(dialog().textContent).toContain("Micronutrients in Mike");
    clickFooter("Done");
    expect(mounted.host.querySelector(".mike-jargon-help")).toBeNull();
    expect(mounted.host.querySelector(".mike-nt-labels")?.textContent).toContain("mg = milligrams");

    // Reopening after completing a path commits ask-macros immediately without flashing micros-tracking
    const stagesSeen: string[] = [];
    const collectStage = (records: MutationRecord[]) => {
      for (const rec of records) {
        const nodes = [rec.target, ...Array.from(rec.addedNodes)];
        for (const n of nodes) {
          if (n instanceof Element) {
            const panel = n.matches("[data-stage]") ? n : n.querySelector("[data-stage]");
            const st = panel?.getAttribute("data-stage");
            if (st) stagesSeen.push(st);
          }
        }
      }
    };
    const stageObserver = new MutationObserver(collectStage);
    stageObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-stage"] });
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="open-nutrients-tutorial"]')!.click());
    collectStage(stageObserver.takeRecords());
    stageObserver.disconnect();
    expect(stagesSeen[0]).toBe("ask-macros");
    expect(stagesSeen).not.toContain("micros-tracking");

    // Advanced path: 0 extra cards, immediate transition + cleanest screen
    pickOption("Track them closely");
    expect(dialog().textContent).toContain("How familiar are you with micronutrients?");
    pickOption("Track them closely");
    expect(document.body.querySelector('[data-testid="nutrients-tutorial"]')).toBeNull();
    expect(mounted.host.querySelector(".mike-jargon-help")).toBeNull();
    expect(mounted.host.querySelector(".mike-nt-labels")).toBeNull();
    expect(readNutrientsFamiliarity()).toEqual({ macros: "advanced", micros: "advanced" });

    // Confirm zero purple/violet gradients in nutrients tutorial CSS
    const css = readFileSync(resolve(process.cwd(), "src/styles/mike-nutrients-tutorial.css"), "utf8");
    expect(css).not.toMatch(/purple|violet|indigo|#7c3aed|#8b5cf6|linear-gradient/i);
    expect(css).not.toContain("--mike-accent");
  });
});

describe("R67 · Req 9–10: Eat Better Chat-First, Dropdown Filter, Live Thinking, Skeletons & Matched-Only Results", () => {
  it("shows zero pre-chat cards/chips/tabs, shows 3 skeletons + live Thinking while busy, collapsible thoughts + matched-only results on reply", async () => {
    let released = false;
    let releaseFetch!: () => void;
    const gate = new Promise<void>((res) => { releaseFetch = res; });
    const mockMeals = [
      {
        idMeal: "9901",
        strMeal: "Loaded Baked Potato Dinner",
        strCategory: "Vegetarian",
        strMealThumb: "https://example.com/potato.jpg",
        strIngredient1: "Potato",
        strIngredient2: "Cheddar Cheese",
        strInstructions: "Bake potato for 60 minutes.",
      },
      {
        idMeal: "9902",
        strMeal: "Veggie Egg White Scramble",
        strCategory: "Breakfast",
        strMealThumb: "https://example.com/scramble.jpg",
        strIngredient1: "Eggs",
        strIngredient2: "Spinach",
        strInstructions: "Whisk eggs and cook with spinach for 5 minutes.",
      },
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (!released) await gate;
      const url = String(input);
      const isSearch = url.includes("search.php") || url.includes("lookup.php");
      return {
        ok: true,
        json: async () => ({ meals: isSearch ? mockMeals : [] }),
      } as unknown as Response;
    });
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 1, diary: [], preferences: { diet: "none", exclusions: ["dairy"] } }),
    );

    mounted = mount(withProviders(createElement(RecommendationsScreen)));
    const section = mounted.host.querySelector('[data-testid="meal-ideas-section"]')!;

    // Zero pre-chat cards, zero chips, zero old meal tabs
    expect(section.querySelectorAll("article.mike-suggestion-card")).toHaveLength(0);
    expect(section.querySelector(".mike-ask-chips")).toBeNull();
    expect(section.querySelector(".mike-recipes-tabs")).toBeNull();
    expect(section.querySelector('[data-testid="eat-better-looking-for"]')).not.toBeNull();

    const input = section.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
    setInputValue(input, "High protein breakfast that's quick and easy");
    const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
    await act(async () => {
      chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });

    // While busy: live Thinking + Stop + 3 shimmer skeletons
    expect(chat.querySelector(".mike-ask-thinking")?.textContent).toContain("Thinking");
    expect(chat.querySelectorAll('[data-testid="eat-better-skeleton"]')).toHaveLength(3);

    await act(async () => {
      released = true;
      releaseFetch();
      for (let i = 0; i < 16; i++) await Promise.resolve();
    });

    // Skeletons gone, thoughts toggle rendered, matched-only breakfast cards featured
    expect(chat.querySelectorAll('[data-testid="eat-better-skeleton"]')).toHaveLength(0);
    const thoughtsToggle = chat.querySelector('[data-testid="mike-thoughts-toggle"]')!;
    expect(thoughtsToggle).not.toBeNull();
    expect(thoughtsToggle.textContent).toMatch(/Thought for/);

    const cards = Array.from(chat.querySelectorAll("article.mike-suggestion-card"));
    expect(cards.length).toBeGreaterThan(0);
    expect(cards[0].textContent).toContain("Mike’s pick");
    const combinedText = cards.map((c) => c.textContent ?? "").join(" ");
    expect(combinedText).not.toContain("Baked Potato");
    expect(combinedText).not.toMatch(/Yogurt|Parfait/i); // dairy-free respected fail-closed
    expect(chat.textContent).not.toMatch(/Apple Intelligence|on-device/i);

    // Direct assistant API check: zero dinner baked potato returned for high-protein quick breakfast
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ meals: [] }) } as unknown as Response);
    const direct = await askMikeForRecipes({
      prompt: "High protein breakfast that's quick and easy",
      diet: "none",
      exclusions: [],
    });
    expect(direct.suggestions.length).toBeGreaterThan(0);
    expect(direct.suggestions.every((s) => s.kind === "curated" && s.evaluated.recipe.meal === "breakfast")).toBe(true);
    expect(direct.thoughts?.length).toBeGreaterThan(0);
    expect(typeof direct.thinkingMs).toBe("number");
  });
});
