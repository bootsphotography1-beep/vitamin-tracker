import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { mealCoverage, LIT_PERCENT } from "../src/components/firstmeal/mealCoverage";
import { RING_NUTRIENT_ORDER } from "../src/components/micronutrientRingGeometry";
import { TargetPreview } from "../src/components/nutrition-setup/TargetPreview";
import { GetStartedCard } from "../src/components/GetStartedCard";
import { consumeGoalsEditorRequest } from "../src/lib/goalsEditorRequest";
import { saveProfile } from "../src/lib/nutrientReference";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { host: HTMLElement; unmount: () => void } | undefined;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  mounted = { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
  return mounted;
}

function withProviders(node: ReactNode) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)));
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("mealCoverage", () => {
  const totals = { vitaminC: { sum: 45 }, iron: { sum: 2 }, calcium: { sum: null } };

  it("uses the general Daily Values before the person has an age, and counts what lit", () => {
    const coverage = mealCoverage(totals);
    expect(coverage.personal).toBe(false);
    expect(coverage.percents).toHaveLength(28);
    const c = coverage.percents[RING_NUTRIENT_ORDER.indexOf("vitaminC")]!;
    expect(c).toBeCloseTo(50, 0); // 45 of the 90 mg DV
    expect(coverage.percents[RING_NUTRIENT_ORDER.indexOf("calcium")]).toBeNull();
    expect(coverage.lit).toBe(coverage.percents.filter((p) => p != null && p >= LIT_PERCENT).length);
    expect(coverage.top?.id).toBe("vitaminC");
  });

  it("switches to the person's own DRI once an age and sex are known", () => {
    const coverage = mealCoverage(totals, { age: 30, sex: "female" });
    expect(coverage.personal).toBe(true);
    // 2 mg of an 18 mg RDA for a 30-year-old woman.
    expect(coverage.percents[RING_NUTRIENT_ORDER.indexOf("iron")]).toBeCloseTo(11.1, 1);
  });
});

describe("TargetPreview (Make it yours)", () => {
  it("waits for an age, then shows the person's own targets and updates with gender", () => {
    const first = mount(createElement(TargetPreview, { age: "", sex: "" }));
    expect(first.host.textContent).toContain("Add your age to see them.");
    first.unmount();

    const female = mount(createElement(TargetPreview, { age: "30", sex: "female" }));
    expect(female.host.textContent).toContain("18 mg");
    female.unmount();

    const male = mount(createElement(TargetPreview, { age: "30", sex: "male" }));
    expect(male.host.textContent).toContain("8 mg");
    // Once age and gender are in, the hint goes and only the targets remain.
    expect(male.host.querySelector(".ns-target-preview-hint")).toBeNull();
  });
});

function ViewProbe() {
  const { state } = useAppState();
  return createElement("output", { "data-testid": "view" }, state.view);
}

describe("GetStartedCard (Today)", () => {
  it("lists three steps, opens My Goals for targets, and stays hidden once dismissed", () => {
    const { host } = mount(withProviders(createElement(Fragment, null, createElement(GetStartedCard), createElement(ViewProbe))));
    const card = host.querySelector('[data-testid="get-started-card"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("0 of 3 done");
    expect(card?.textContent).toContain("Log again tomorrow");

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="get-started-targets"]')!.click());
    expect(host.querySelector('[data-testid="view"]')?.textContent).toBe("preferences");
    expect(consumeGoalsEditorRequest()).toBe(true);
    expect(consumeGoalsEditorRequest()).toBe(false);

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="get-started-dismiss"]')!.click());
    expect(host.querySelector('[data-testid="get-started-card"]')).toBeNull();
    expect(window.localStorage.getItem("mike:get-started-dismissed:v1")).toBe("true");
  });

  it("marks targets done when a profile is saved", () => {
    saveProfile({ age: 30, sex: "female" });
    const { host } = mount(withProviders(createElement(GetStartedCard)));
    expect(host.textContent).toContain("1 of 3 done");
    expect(host.querySelector('[data-testid="get-started-targets"]')).toBeNull();
  });
});
