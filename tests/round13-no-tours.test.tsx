// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { App } from "../src/App";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { HelpFaqScreen } from "../src/components/HelpFaqScreen";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { PremiumPaywallProvider } from "../src/components/premium/PremiumPaywallController";
import { STORAGE_KEY } from "../src/lib/storage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

let mounted: ReturnType<typeof mount> | null = null;
const OFFER_OPEN_NOW = Date.parse("2026-12-07T12:00:00-06:00");

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("Round 13 · tours removed (regression)", () => {
  it("AC1: after onboarding finishes, Today shows no spotlight tour dialog (even with legacy pending key)", async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      }),
    );
    // Legacy key that used to drive the post-onboarding spotlight tour.
    window.localStorage.setItem("mike:post-onboarding-help-guide:v1", "pending");

    mounted = mount(createElement(AuthProvider, null, createElement(App)));
    await act(async () => { await Promise.resolve(); });

    // No spotlight tour dialog rendered anywhere (portal or host).
    expect(document.body.querySelector('[data-testid="spotlight-tutorial"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="spotlight-card"]')).toBeNull();
    expect(document.body.querySelector(".mike-tour")).toBeNull();
    expect(document.body.textContent).not.toContain("Meet your micronutrient score");
  });

  it("AC2: opening Trends for the first time shows no familiarity question/tutorial and keeps Edit", async () => {
    // clean localStorage (beforeEach) => first visit
    mounted = mount(withProviders(createElement(NutrientsScreen)));

    expect(document.body.textContent).not.toContain("How familiar are you with macros?");
    expect(document.body.textContent).not.toContain("How familiar are you with micronutrients?");
    expect(document.body.querySelector('[data-testid="open-nutrients-tutorial"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="nutrients-tutorial"]')).toBeNull();

    // The unified Charts page has no tabs; Edit lives in the Micros detail page.
    expect(mounted.host.querySelector('[data-testid="stats-mode-tabs"]')).toBeNull();
    act(() => {
      mounted!.host.querySelector<HTMLButtonElement>('[data-testid="charts-card-micros-toggle"]')!.click();
    });
    act(() => {
      mounted!.host.querySelector<HTMLButtonElement>('[data-testid="charts-card-micros-details"]')!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    const editBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>(".mike-stats-ref-bar button"))
      .find((b) => b.textContent?.trim() === "Edit");
    expect(editBtn).toBeDefined();
  });

  it("AC3: Help shows Ask Mike row (no Replay app tutorial) and clicking navigates to Mike tab", () => {
    function Harness() {
      const { state } = useAppState();
      return createElement("div", null,
        createElement("output", { "data-testid": "view" }, state.view),
        createElement(HelpFaqScreen),
      );
    }
    mounted = mount(withProviders(createElement(Harness)));

    expect(mounted.host.textContent).not.toContain("Replay app tutorial");
    expect(mounted.host.querySelector('[data-testid="replay-app-tutorial"]')).toBeNull();

    const askMike = mounted.host.querySelector<HTMLButtonElement>('[data-testid="help-ask-mike"]');
    expect(askMike).not.toBeNull();
    expect(askMike?.textContent).toContain("Ask Mike");
    expect(askMike?.textContent).toContain("Questions about your numbers? Mike can explain.");
    expect(askMike?.querySelector('[data-icon="mikeChat"]')).not.toBeNull();

    act(() => {
      askMike!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(mounted.host.querySelector('[data-testid="view"]')?.textContent).toBe("recommendations");
  });

  it("AC4: Profile no longer lists the Intro tour row (a deferred draft resumes from Today's card)", () => {
    mounted = mount(withProviders(createElement(PreferencesScreen)));
    expect(mounted.host.querySelector('[data-testid="open-first-meal-walkthrough"]')).toBeNull();
    expect(mounted.host.textContent).not.toContain("Intro tour");
  });

  it("AC5: guests see no automatic offer after onboarding or on first launch after an update", async () => {
    // (a) Transition: showsOnboardingFlow true -> false with onboardingFinished true.
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const render = (showsOnboardingFlow: boolean) => {
      act(() => {
        root.render(
          createElement(
            AuthProvider,
            null,
            createElement(
              AppStateProvider,
              null,
              createElement(
                ReminderProvider,
                null,
                createElement(
                  PremiumPaywallProvider,
                  {
                    onboardingFinished: true,
                    showsOnboardingFlow,
                    nowOverride: OFFER_OPEN_NOW,
                  },
                  createElement("div", { "data-testid": "app" }, "app"),
                ),
              ),
            ),
          ),
        );
      });
    };
    render(true);
    expect(document.body.querySelector('[aria-label="Free Founding Member Premium"]')).toBeNull();
    render(false);
    await act(async () => { await Promise.resolve(); });
    expect(document.body.querySelector('[aria-label="Free Founding Member Premium"], dialog.mike-pro')).toBeNull();

    act(() => root.unmount());
    host.remove();
    window.localStorage.clear();

    // (b) First launch after update: onboardingFinished true, fresh paywall record.
    mounted = mount(
      withProviders(
        createElement(
          PremiumPaywallProvider,
          { onboardingFinished: true, showsOnboardingFlow: false, nowOverride: OFFER_OPEN_NOW },
          createElement("div", null, "home"),
        ),
      ),
    );
    await act(async () => { await Promise.resolve(); });
    expect(document.body.querySelector('[aria-label="Free Founding Member Premium"], dialog.mike-pro')).toBeNull();
  });
});
