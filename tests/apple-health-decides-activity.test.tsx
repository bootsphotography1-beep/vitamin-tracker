import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { NutritionProfileEditor } from "../src/components/nutrition-setup/NutritionProfileEditor";
import { saveProfile } from "../src/lib/nutrientReference";
import {
  ACTIVE_ENERGY_ACTIVITY_BANDS,
  APPLE_HEALTH_ACTIVITY_REFRESH_MS,
  deriveActivityFromWorkouts,
  readStoredAppleHealthWorkoutSummary,
  refreshAppleHealthActivityIfDue,
  resetAppleHealthActivityRefreshForTests,
  setAppleHealthActivityOverrideEnabled,
  writeStoredAppleHealthWorkoutSummary,
  type AppleHealthWorkoutSummary,
} from "../src/lib/appleHealth";

/* Once someone syncs Apple Health, Apple Health decides their activity
 * level. Mike never asks them to pick one by hand — not in the setup, not
 * in the profile editor — and the level keeps itself current. */

const trained: AppleHealthWorkoutSummary = {
  status: "ready", days: 14, workoutCount: 8, totalMinutes: 320,
  workoutsPerWeek: 4, avgDailyActiveKcal: 400, lastWorkoutIso: "2026-11-25T14:00:00Z",
};

const movementOnly: AppleHealthWorkoutSummary = {
  status: "ready", days: 14, workoutCount: 0, totalMinutes: 0,
  workoutsPerWeek: 0, avgDailyActiveKcal: 500, lastWorkoutIso: null,
};

const empty: AppleHealthWorkoutSummary = {
  status: "no_data", days: 14, workoutCount: 0, totalMinutes: 0,
  workoutsPerWeek: 0, avgDailyActiveKcal: null, lastWorkoutIso: null,
};

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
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
    },
  };
}

function installHealth(summary: AppleHealthWorkoutSummary) {
  const requestAccess = vi.fn(async () => undefined);
  const workoutSummary = vi.fn(async () => summary);
  vi.stubGlobal("Capacitor", {
    getPlatform: () => "ios",
    Plugins: { MikeHealth: { requestAccess, workoutSummary, availability: vi.fn(async () => ({ available: true })) } },
  });
  return { requestAccess, workoutSummary };
}

function byTestId(host: HTMLElement, id: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

function click(host: HTMLElement, id: string): void {
  const node = byTestId(host, id);
  expect(node, `missing ${id}`).not.toBeNull();
  act(() => node!.click());
}

let mounted: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  window.localStorage.clear();
  resetAppleHealthActivityRefreshForTests();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Apple Health decides the level from everything it records", () => {
  it("uses everyday movement when there are no workouts", () => {
    expect(deriveActivityFromWorkouts(movementOnly)).toBe("moderate");
    expect(deriveActivityFromWorkouts({ ...movementOnly, avgDailyActiveKcal: ACTIVE_ENERGY_ACTIVITY_BANDS.lightAt })).toBe("light");
    expect(deriveActivityFromWorkouts({ ...movementOnly, avgDailyActiveKcal: 120 })).toBe("sedentary");
    expect(deriveActivityFromWorkouts({ ...movementOnly, avgDailyActiveKcal: 900 })).toBe("very-active");
  });

  it("takes the higher of the workout score and the movement", () => {
    // One short workout alone scores "sedentary"; 800 kcal a day says more.
    expect(deriveActivityFromWorkouts({
      ...trained, workoutCount: 1, workoutsPerWeek: 0.5, totalMinutes: 15, avgDailyActiveKcal: 800,
    })).toBe("very-active");
    // A training week is never pulled down by a quiet energy reading.
    expect(deriveActivityFromWorkouts({ ...trained, avgDailyActiveKcal: 100 })).toBe("moderate");
  });

  it("still has nothing to say with neither workouts nor movement", () => {
    expect(deriveActivityFromWorkouts({ ...movementOnly, avgDailyActiveKcal: null })).toBeNull();
    expect(deriveActivityFromWorkouts(empty)).toBeNull();
  });
});

describe("the setup never asks once Apple Health is synced", () => {
  it("leaves out the activity step when Apple Health already sets the level", () => {
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    mounted = mount(createElement(NutritionSetup, { initialStep: "goal", onFinish: vi.fn() }));
    expect(mounted.host.textContent).toContain("4 of 5");

    click(mounted.host, "ns-goal-skip");
    expect(byTestId(mounted.host, "nutrition-setup")?.getAttribute("data-step")).toBe("exclusions");
    expect(mounted.host.textContent).toContain("5 of 5");
    expect(mounted.host.textContent).not.toContain("How active are you?");

    click(mounted.host, "ns-back");
    expect(byTestId(mounted.host, "nutrition-setup")?.getAttribute("data-step")).toBe("goal");
  });

  it("still asks when Apple Health was never synced", () => {
    mounted = mount(createElement(NutritionSetup, { initialStep: "goal", onFinish: vi.fn() }));
    expect(mounted.host.textContent).toContain("4 of 6");
    click(mounted.host, "ns-goal-skip");
    expect(byTestId(mounted.host, "nutrition-setup")?.getAttribute("data-step")).toBe("activity");
  });

  it("shows the level Apple Health chose instead of the picker, then moves on by itself", async () => {
    vi.useFakeTimers();
    saveProfile({ age: 33, sex: "male", weightKg: 75, heightCm: 178 });
    const { requestAccess } = installHealth(trained);
    mounted = mount(createElement(NutritionSetup, { initialStep: "activity", onFinish: vi.fn() }));

    await act(async () => {
      byTestId(mounted!.host, "ns-activity-sync")!.click();
    });
    expect(requestAccess).toHaveBeenCalledOnce();
    expect(byTestId(mounted.host, "ns-activity-health")?.getAttribute("data-state")).toBe("set");
    expect(byTestId(mounted.host, "ns-activity-health-level")?.textContent).toBe("Moderately active");
    expect(byTestId(mounted.host, "ns-activity-option-sedentary")).toBeNull();
    expect(byTestId(mounted.host, "ns-activity-manual")).toBeNull();

    act(() => vi.advanceTimersByTime(1400));
    expect(byTestId(mounted.host, "nutrition-setup")?.getAttribute("data-step")).toBe("exclusions");
  });

  it("does not ask when Apple Health is synced but has nothing yet, and lets the person set it themselves", async () => {
    installHealth(empty);
    mounted = mount(createElement(NutritionSetup, { initialStep: "activity", onFinish: vi.fn() }));

    await act(async () => {
      byTestId(mounted!.host, "ns-activity-sync")!.click();
    });
    expect(byTestId(mounted.host, "ns-activity-health")?.getAttribute("data-state")).toBe("waiting");
    expect(byTestId(mounted.host, "ns-activity-option-sedentary")).toBeNull();
    expect(mounted.host.textContent).toContain("As soon as it is, your level updates on its own.");

    click(mounted.host, "ns-activity-set-myself");
    expect(byTestId(mounted.host, "ns-activity-option-sedentary")).not.toBeNull();
  });
});

describe("the profile editor does not ask either", () => {
  it("shows the Apple Health level in place of the activity choices", () => {
    saveProfile({ age: 33, sex: "male", weightKg: 75, heightCm: 178, activity: "light" });
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    mounted = mount(createElement(NutritionProfileEditor, { onClose: vi.fn() }));
    const card = byTestId(mounted.host, "ns-profile-activity-health");
    expect(card?.textContent).toContain("Set by Apple Health");
    expect(card?.textContent).toContain("Moderately active");
    expect(mounted.host.querySelector('[aria-labelledby$="-activity-label"].ns-choice-grid')).toBeNull();
  });

  it("offers the choices again once the person turns Apple Health activity off", () => {
    saveProfile({ age: 33, sex: "male", weightKg: 75, heightCm: 178, activity: "light" });
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    mounted = mount(createElement(NutritionProfileEditor, { onClose: vi.fn() }));
    click(mounted.host, "apple-health-activity-stop");
    expect(byTestId(mounted.host, "ns-profile-activity-health")).toBeNull();
    expect(mounted.host.textContent).toContain("Lightly active");
  });
});

describe("the level keeps itself current", () => {
  it("reads Apple Health quietly for someone who opted in, without asking for access", async () => {
    const { requestAccess, workoutSummary } = installHealth(movementOnly);
    setAppleHealthActivityOverrideEnabled(true);
    await expect(refreshAppleHealthActivityIfDue(1_000)).resolves.toBe(true);
    expect(requestAccess).not.toHaveBeenCalled();
    expect(workoutSummary).toHaveBeenCalledWith({ days: 14 });
    expect(readStoredAppleHealthWorkoutSummary()).toEqual(movementOnly);
  });

  it("waits six hours between reads", async () => {
    const { workoutSummary } = installHealth(trained);
    setAppleHealthActivityOverrideEnabled(true);
    await refreshAppleHealthActivityIfDue(1_000);
    await expect(refreshAppleHealthActivityIfDue(1_000 + APPLE_HEALTH_ACTIVITY_REFRESH_MS - 1)).resolves.toBe(false);
    await expect(refreshAppleHealthActivityIfDue(1_000 + APPLE_HEALTH_ACTIVITY_REFRESH_MS)).resolves.toBe(true);
    expect(workoutSummary).toHaveBeenCalledTimes(2);
  });

  it("does nothing for someone who never opted in, or outside the app", async () => {
    const { workoutSummary } = installHealth(trained);
    await expect(refreshAppleHealthActivityIfDue(1_000)).resolves.toBe(false);
    expect(workoutSummary).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
    setAppleHealthActivityOverrideEnabled(true);
    await expect(refreshAppleHealthActivityIfDue(2_000)).resolves.toBe(false);
  });

  it("keeps the last good reading when the bridge is unavailable", async () => {
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    installHealth({ ...empty, status: "unavailable" });
    await expect(refreshAppleHealthActivityIfDue(1_000)).resolves.toBe(false);
    expect(readStoredAppleHealthWorkoutSummary()).toEqual(trained);
  });
});
