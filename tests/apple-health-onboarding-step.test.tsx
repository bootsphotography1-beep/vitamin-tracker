import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import {
  APPLE_HEALTH_ONBOARDING_OFFER_KEY,
} from "../src/components/nutrition-setup/AppleHealthPanel";
import { APPLE_HEALTH_ENABLED_KEY } from "../src/lib/appleHealth";

/* First-run setup offers Apple Health after the body basics and before the
 * goal — only where Apple Health is available, and only once. */

let mounted: { host: HTMLElement; unmount: () => void } | undefined;

function mount(node: ReactNode) {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node))));
  mounted = {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
  return mounted;
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const byTestId = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const stepOf = (host: HTMLElement) => byTestId(host, "nutrition-setup")?.getAttribute("data-step");

function click(host: HTMLElement, id: string): void {
  const node = byTestId(host, id);
  expect(node, `missing ${id}`).not.toBeNull();
  act(() => node!.click());
}

function installHealth(available: boolean) {
  const requestAccess = vi.fn(async () => undefined);
  vi.stubGlobal("Capacitor", {
    getPlatform: () => "ios",
    Plugins: {
      MikeHealth: {
        requestAccess,
        availability: vi.fn(async () => ({ available })),
        activeEnergy: vi.fn(async () => ({ kilocalories: null })),
      },
    },
  });
  return { requestAccess };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("Apple Health in first-run setup", () => {
  it("offers Apple Health after weight and before the goal, then Not now moves on and is remembered", async () => {
    installHealth(true);
    const { host } = mount(createElement(NutritionSetup, { initialStep: "weight", onFinish: vi.fn() }));
    await settle();
    expect(host.textContent).toContain("3 of 7");

    click(host, "ns-weight-skip");
    expect(stepOf(host)).toBe("health");
    await settle();
    const panel = byTestId(host, "apple-health-panel");
    expect(panel?.getAttribute("data-state")).toBe("offer");
    expect(host.textContent).toContain("4 of 7");
    expect(panel?.textContent).toContain("estimate how much you burn each day");
    expect(panel?.textContent).toContain("calorie target");
    expect(panel?.textContent).toContain("workouts, weight and sleep where available");
    expect(panel?.textContent).toContain("Optional.");
    expect(byTestId(host, "apple-health-connect")?.textContent).toBe("Connect Apple Health");
    expect(byTestId(host, "apple-health-not-now")?.textContent).toBe("Not now");
    expect(byTestId(host, "apple-health-meal-write")).toBeNull();

    click(host, "apple-health-not-now");
    expect(stepOf(host)).toBe("goal");
    expect(host.textContent).toContain("5 of 7");
    expect(window.localStorage.getItem(APPLE_HEALTH_ONBOARDING_OFFER_KEY)).toBe("declined");
    expect(window.localStorage.getItem(APPLE_HEALTH_ENABLED_KEY)).toBeNull();

    // Back returns to the offer; Back again returns to weight.
    click(host, "ns-back");
    expect(stepOf(host)).toBe("health");
    click(host, "ns-back");
    expect(stepOf(host)).toBe("weight");
  });

  it("Connect uses the authorization path, remembers the choice and continues to the goal", async () => {
    const { requestAccess } = installHealth(true);
    const { host } = mount(createElement(NutritionSetup, { initialStep: "weight", onFinish: vi.fn() }));
    await settle();
    click(host, "ns-weight-skip");
    await settle();

    click(host, "apple-health-connect");
    await settle();
    expect(requestAccess).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(APPLE_HEALTH_ENABLED_KEY)).toBe("true");
    expect(window.localStorage.getItem(APPLE_HEALTH_ONBOARDING_OFFER_KEY)).toBe("connected");

    click(host, "apple-health-continue");
    expect(stepOf(host)).toBe("goal");
  });

  it("does not offer the step on the web or when Apple Health is unavailable", async () => {
    // No Capacitor bridge at all: the web.
    const web = mount(createElement(NutritionSetup, { initialStep: "weight", onFinish: vi.fn() }));
    await settle();
    expect(web.host.textContent).toContain("3 of 6");
    click(web.host, "ns-weight-skip");
    expect(stepOf(web.host)).toBe("goal");
    expect(byTestId(web.host, "apple-health-panel")).toBeNull();
    web.unmount();
    mounted = undefined;

    // A bridge that reports Apple Health as unavailable.
    installHealth(false);
    const off = mount(createElement(NutritionSetup, { initialStep: "weight", onFinish: vi.fn() }));
    await settle();
    expect(off.host.textContent).toContain("3 of 6");
    click(off.host, "ns-weight-skip");
    expect(stepOf(off.host)).toBe("goal");
  });

  it("does not repeat the step once it was answered or Apple Health is already connected", async () => {
    installHealth(true);
    window.localStorage.setItem(APPLE_HEALTH_ONBOARDING_OFFER_KEY, "declined");
    const answered = mount(createElement(NutritionSetup, { initialStep: "weight", onFinish: vi.fn() }));
    await settle();
    click(answered.host, "ns-weight-skip");
    expect(stepOf(answered.host)).toBe("goal");
    answered.unmount();
    mounted = undefined;

    window.localStorage.clear();
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    const connected = mount(createElement(NutritionSetup, { initialStep: "weight", onFinish: vi.fn() }));
    await settle();
    click(connected.host, "ns-weight-skip");
    expect(stepOf(connected.host)).toBe("goal");
  });
});
