import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DayCompletion } from "../src/components/DayCompletion";
import { StreakCommitmentModal } from "../src/components/StreakCommitmentModal";
import { MikeProPaywall } from "../src/components/premium/MikeProPaywall";
import { PremiumPaywallProvider } from "../src/components/premium/PremiumPaywallController";
import { NUTRIENT_MAP } from "../src/data/nutrients";
import { todayKey } from "../src/lib/dates";
import { dismissOverlays } from "../src/lib/dismissOverlays";
import { defaultState, saveState, type DiaryEntry } from "../src/lib/storage";
import { AppStateProvider, useDayCompletion } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { usePremiumPaywallOptional } from "../src/state/PremiumPaywallContext";
import { PremiumProvider } from "../src/state/PremiumContext";

/* The dialogs that open by themselves, over whatever is on screen. A widget's link closes them like their own close button:
 * a page behind one of them is not a page a tap has landed on. (tests/widget-deep-link.test.tsx has the sheets a person opens.) */

let root: Root | undefined;
const mount = (node: ReactNode) => act(async () => { root = createRoot(document.body.appendChild(document.createElement("div"))); root.render(node); });
async function linkTapped() {
  act(() => dismissOverlays());
  // Some leave with a short motion first.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 260)));
}
const app = (node: ReactNode) => createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(PremiumProvider, null, node)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("a widget's link closes", () => {
  it("the streak card, and leaves a closed one alone", async () => {
    const onClose = vi.fn();
    const card = (open: boolean) => createElement(StreakCommitmentModal, { open, days: 3, strip: [], onClose });
    await mount(card(false));
    await linkTapped();
    expect(onClose).not.toHaveBeenCalled();
    act(() => root!.render(card(true)));
    expect(document.querySelector('[data-testid="streak-commitment-modal"]')).not.toBeNull();
    await linkTapped();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the finished day's reward, and the day stays finished", async () => {
    const date = todayKey();
    const dinner: DiaryEntry = { id: "d", date, foodId: "usda-173944", grams: 118, amount: 118, unit: "g", name: "Banana", meal: "dinner", addedAt: 1 };
    saveState({ ...defaultState(), diary: [dinner] });
    let setComplete!: ReturnType<typeof useDayCompletion>;
    const Day = () => { setComplete = useDayCompletion(); return createElement(DayCompletion, { entries: [dinner], energy: { ...NUTRIENT_MAP.energy, sum: null, complete: false } }); };
    await mount(app(createElement(Day)));
    await act(async () => setComplete(date, true));
    expect(document.querySelector("dialog.day-reward")).not.toBeNull();
    await linkTapped();
    expect(document.querySelector("dialog.day-reward")).toBeNull();
    expect(document.querySelector(".day-completion h2")!.textContent).toBe("Day complete");
  });

  it("the founding offer", async () => {
    const Offer = () => createElement("button", { id: "offer", onClick: ((p) => () => p?.openPaywall("account"))(usePremiumPaywallOptional()) });
    await mount(app(createElement(PremiumPaywallProvider, { onboardingFinished: true, showsOnboardingFlow: false, hasBlockingOverlay: false, nowOverride: Date.parse("2026-12-07T12:00:00-06:00"), children: createElement(Offer) })));
    await act(async () => document.querySelector<HTMLButtonElement>("#offer")!.click());
    const offer = () => document.querySelector('[role="dialog"][aria-label="Free Founding Member Premium"]');
    expect(offer()).not.toBeNull();
    await linkTapped();
    expect(offer()).toBeNull();
  });

  it("the Mike Pro offer", async () => {
    const onClose = vi.fn();
    await mount(app(createElement(MikeProPaywall, { placement: "offer", onClose })));
    expect(document.querySelector("dialog.mike-pro")).not.toBeNull();
    await linkTapped();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
