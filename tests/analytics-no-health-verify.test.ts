import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

/* D3-TEST (independent verification of commit b468746).
 *
 * Drives NON-onboarding surfaces with HealthKit values present and asserts that
 * no captured analytics event (name, key or value, recursively) carries a
 * Health-derived value. Complements tests/analytics-no-health.test.ts, which
 * covers the first-run setup and the activity section.
 *
 * Surfaces driven here:
 *   - Preferences > Apple Health panel (settings variant): connect, then disable.
 *   - Diary (Today) with Apple Health on: weight history and sleep are read and
 *     rendered from the native plugin.
 *
 * Values planted in the plugin are distinctive so a leak is unambiguous. */

// ---------------------------------------------------------------------------
// Recording the analytics wrapper (same approach as the D3 suite).
// ---------------------------------------------------------------------------

const recorded = vi.hoisted(() => ({
  events: [] as Array<{ event: string; props: Record<string, unknown> }>,
  identified: [] as Array<{ userId: string; traits: Record<string, unknown> | undefined }>,
}));

vi.mock("../src/lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/analytics")>();
  return {
    ...actual,
    trackEvent: (event: Parameters<typeof actual.trackEvent>[0], properties: Record<string, unknown> = {}) => {
      recorded.events.push({ event, props: { ...properties } });
      actual.trackEvent(event, properties);
    },
    trackOnboardingStep: (step: Parameters<typeof actual.trackOnboardingStep>[0], properties: Record<string, unknown> = {}) => {
      recorded.events.push({ event: "onboarding_step_viewed", props: { step, ...properties } });
      actual.trackOnboardingStep(step, properties);
    },
    identifyUser: (userId: string, traits?: Record<string, unknown>) => {
      recorded.identified.push({ userId, traits });
      actual.identifyUser(userId, traits);
    },
  };
});

const { AuthProvider } = await import("../src/state/AuthContext");
const { AppStateProvider } = await import("../src/state/AppStateContext");
const { AppleHealthPanel } = await import("../src/components/nutrition-setup/AppleHealthPanel");
const { DiaryScreen } = await import("../src/components/DiaryScreen");
const { NutritionSetup } = await import("../src/components/nutrition-setup/NutritionSetup");
const {
  APPLE_HEALTH_ENABLED_KEY,
  deriveActivityFromWorkouts,
  setAppleHealthActivityOverrideEnabled,
  writeStoredAppleHealthWorkoutSummary,
} = await import("../src/lib/appleHealth");
import type { AppleHealthWorkoutSummary } from "../src/lib/appleHealth";

// ---------------------------------------------------------------------------
// Health fixtures. Distinctive numbers so a leak is unambiguous.
// ---------------------------------------------------------------------------

const trained: AppleHealthWorkoutSummary = {
  status: "ready",
  days: 14,
  workoutCount: 7,
  totalMinutes: 317,
  workoutsPerWeek: 3.5,
  avgDailyActiveKcal: 418,
  lastWorkoutIso: "2026-11-25T14:00:00Z",
};

const HEALTH_VALUES: unknown[] = [
  deriveActivityFromWorkouts(trained), // Health-derived activity level
  418, // avg daily active kcal
  317, // total workout minutes
  1420, // resting energy
  463, // sleep minutes
  81.2, // body weight kg (HealthKit sample)
  3.5, // workouts per week
];

function installHealth() {
  const plugin = {
    availability: vi.fn(async () => ({ available: true })),
    requestAccess: vi.fn(async () => undefined),
    activeEnergy: vi.fn(async () => ({ kilocalories: 418 })),
    restingEnergy: vi.fn(async () => ({ kilocalories: 1420 })),
    sleepDuration: vi.fn(async () => ({ minutes: 463 })),
    workoutSummary: vi.fn(async () => trained),
    bodyWeightHistory: vi.fn(async () => ({
      samples: [
        { date: "2026-12-01", kg: 81.2, recordedAtIso: "2026-12-01T07:00:00.000Z" },
        { date: "2026-12-02", kg: 81.0, recordedAtIso: "2026-12-02T07:00:00.000Z" },
      ],
    })),
  };
  vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: plugin } });
  return plugin;
}

// ---------------------------------------------------------------------------
// Assertions.
// ---------------------------------------------------------------------------

const DENIED_KEYS = new Set([
  "activity_level",
  "weight",
  "weight_kg",
  "sleep",
  "energy",
  "active_energy",
  "resting_energy",
  "workouts",
  "steps",
]);
const DENIED_KEY_PREFIX = /^(health_|sleep_|workout|steps_|weight_|active_energy|resting_energy|body_)/;

function isDeniedKey(key: string): boolean {
  return DENIED_KEYS.has(key) || DENIED_KEY_PREFIX.test(key);
}

/** Every value in the payload, walking nested objects and arrays. */
function leafValues(value: unknown, out: unknown[] = []): unknown[] {
  if (value && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) leafValues(child, out);
  } else {
    out.push(value);
  }
  return out;
}

/** Fails for any recorded event that carries a denied key (at any depth) or a
 *  Health value (at any depth). Exact-number matching so ordinary numbers in
 *  other fields cannot trip it by substring. */
function expectNoHealthInEvents(label: string): void {
  for (const { event, props } of recorded.events) {
    const walk = (obj: Record<string, unknown>, path: string) => {
      for (const [key, child] of Object.entries(obj)) {
        const at = path ? `${path}.${key}` : key;
        expect(isDeniedKey(key), `${label}: ${event} carries denied key "${at}"`).toBe(false);
        if (child && typeof child === "object" && !Array.isArray(child)) walk(child as Record<string, unknown>, at);
      }
    };
    walk(props, "");
    for (const value of leafValues(props)) {
      expect(
        HEALTH_VALUES.includes(value),
        `${label}: ${event} carries a Health value ${String(value)}`,
      ).toBe(false);
    }
  }
  for (const { userId, traits } of recorded.identified) {
    for (const key of Object.keys(traits ?? {})) {
      expect(isDeniedKey(key), `${label}: identify(${userId}) carries denied trait "${key}"`).toBe(false);
    }
  }
}

// ---------------------------------------------------------------------------
// Runtime helpers.
// ---------------------------------------------------------------------------

const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
env.IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { host: HTMLElement; unmount: () => void } | null = null;

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node)));
  });
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function click(host: HTMLElement, testId: string): boolean {
  const node = host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!node) return false;
  act(() => node.click());
  return true;
}

beforeEach(() => {
  window.localStorage.clear();
  recorded.events.length = 0;
  recorded.identified.length = 0;
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

// ---------------------------------------------------------------------------
// Runtime: non-onboarding paths with Health values present.
// ---------------------------------------------------------------------------

describe("runtime: Preferences > Apple Health panel leaks nothing", () => {
  it("connect, then disable, with workouts and energy present", async () => {
    const plugin = installHealth();
    mounted = mount(createElement(AppleHealthPanel, { variant: "settings", onBack: vi.fn(), onEnabledChange: vi.fn() }));
    await settle();

    // Connect (or the panel is already in its connected state).
    click(mounted.host, "apple-health-connect");
    await settle();
    // Disable.
    click(mounted.host, "apple-health-stop");
    await settle();

    expect(plugin.availability.mock.calls.length + plugin.requestAccess.mock.calls.length).toBeGreaterThan(0);
    expectNoHealthInEvents("Preferences Apple Health panel");
  });
});

describe("runtime: Today and Trends with Apple Health on leak nothing", () => {
  it("Today no longer reads or shows Health weight and sleep (they moved to Trends) and emits no Health-derived analytics", async () => {
    const plugin = installHealth();
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    mounted = mount(createElement(DiaryScreen));
    await settle();
    await settle();

    // Owner, Dec 12: the Sleep and Weight tiles left Today, so Today does not read them any more.
    expect(plugin.bodyWeightHistory).not.toHaveBeenCalled();
    expect(plugin.sleepDuration).not.toHaveBeenCalled();

    expectNoHealthInEvents("Today with Apple Health on");
  });

  it("Trends reads and renders Health weight and sleep and emits no Health-derived analytics", async () => {
    const plugin = installHealth();
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    const { NutrientsScreen } = await import("../src/components/NutrientsScreen");
    mounted = mount(createElement(NutrientsScreen));
    await settle();
    await settle();

    // Non-vacuous: the Health values were actually read by the Trends page.
    expect(plugin.bodyWeightHistory).toHaveBeenCalled();
    expect(plugin.sleepDuration).toHaveBeenCalled();

    expectNoHealthInEvents("Trends with Apple Health on");
  });
});

// ---------------------------------------------------------------------------
// Findings. Each was an expected-failure check while the defect was open.
// The activity_source fix is in, so this check now runs as a normal test.
// ---------------------------------------------------------------------------

describe("findings (open)", () => {
  // FINDING (judgment, not a value leak): the activity_source "sync" label is
  // emitted only when Apple Health sets the activity level (NutritionSetup.tsx
  // :466 skip branch and :496 when the Health card is chosen). The value itself
  // is a label, but its presence reveals that the person's activity was derived
  // from HealthKit workouts. Strict App Store 1.0 reading (HealthKit-derived
  // data must not reach analytics): drop it. Product/orchestrator decides.
  it("FINDING: activity_source 'sync' is not emitted when the level came from Apple Health", async () => {
    installHealth();
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    mounted = mount(createElement(NutritionSetup, { initialStep: "goal", onFinish: vi.fn() }));
    await settle();
    click(mounted.host, "ns-goal-continue");
    await settle();
    const activityStep = recorded.events.find(
      (e) => e.event === "onboarding_step_completed" && e.props.step === "activity",
    );
    // Non-vacuous: the activity completion event really fired.
    expect(activityStep, "activity completion event fired").toBeDefined();
    expect(activityStep!.props.activity_source, "activity_source must not reveal Health use").not.toBe("sync");
  });
});
