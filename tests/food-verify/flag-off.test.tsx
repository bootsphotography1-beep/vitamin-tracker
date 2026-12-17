/**
 * VITE_FOOD_VERIFY_ENABLED off (the default in code). The verification path is
 * inert: nothing is queued, verify-custom-food is never called, and the create
 * note, the "Don't add to public database" toggle, the chips and the Privacy
 * section are hidden. Custom foods and custom meals still save locally with
 * their "Custom food" / "Custom meal" labels, and the Meals filter works.
 */
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../../src/state/AppStateContext";
import { CustomFoodScreen } from "../../src/components/CustomFoodScreen";
import { CustomFoodRowChip } from "../../src/components/CustomFoodRowChip";
import { CustomFoodVerificationBlock } from "../../src/components/CustomFoodVerificationBlock";
import { PrivacyPanel } from "../../src/components/PrivacyPanel";
import { SearchScreen } from "../../src/components/SearchScreen";
import {
  FOOD_VERIFY_STORAGE_KEY,
  readFoodVerifyEnabled,
  setFoodVerifyEnabledForTests,
} from "../../src/lib/foodVerification/config";
import {
  attachForegroundFlush,
  enqueueCustomFoodVerification,
  flushVerificationOutbox,
} from "../../src/lib/foodVerification/outbox";
import { defaultState, STORAGE_KEY, type CustomFood, type PersistedState } from "../../src/lib/storage";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function Providers({ children }: { children: ReactNode }) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, children));
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const OATS: CustomFood = {
  id: "custom-oats",
  name: "Overnight oats",
  servingGrams: 240,
  servingLabel: "1 serving",
  perServing: { energy: 240, protein: 8, carbohydrates: 34, totalFat: 6 },
  createdAt: 1,
};
const BOWL: CustomFood = {
  id: "quick-bowl",
  name: "Chicken rice bowl",
  servingGrams: 100,
  servingLabel: "1 serving",
  quickMacro: true,
  perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 },
  createdAt: 2,
};

const SESSION = () => ({ accessToken: "test-access", refreshToken: "test-refresh", userId: "u1" }) as never;
const CONFIG = () => ({ configured: true, url: "https://example.supabase.co", anonKey: "anon" }) as never;

/** A queued item an earlier (flag-on) build left behind, plus a stored status. */
function seedOutbox() {
  const store = {
    items: {
      [OATS.id]: { payload: { name: OATS.name }, attempts: 0, nextAttemptAt: 0, enqueuedAt: 0 },
    },
    statuses: { [OATS.id]: { status: "verified", updatedAt: 1 } },
  };
  window.localStorage.setItem(FOOD_VERIFY_STORAGE_KEY, JSON.stringify(store));
}

function seedState(customFoods: CustomFood[]) {
  const state: PersistedState = {
    ...defaultState(),
    customFoods,
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function Seed({ food, children }: { food: CustomFood; children: ReactNode }) {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "saveCustomFood", food, fromFirstMeal: true });
  }, [dispatch, food]);
  return createElement("div", null, children);
}

let latest: ReturnType<typeof useAppState>["state"] | null = null;
function Probe() {
  latest = useAppState().state;
  return null;
}

function CreateHarness() {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "openCustom" });
  }, [dispatch]);
  return createElement(CustomFoodScreen);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  latest = null;
  // The build setting, not a test override: off unless the env sets it.
  setFoodVerifyEnabledForTests(null);
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  setFoodVerifyEnabledForTests(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("VITE_FOOD_VERIFY_ENABLED", () => {
  it("defaults to false and only the exact value true turns it on", () => {
    expect(readFoodVerifyEnabled()).toBe(false);
    expect(readFoodVerifyEnabled("false")).toBe(false);
    expect(readFoodVerifyEnabled("")).toBe(false);
    expect(readFoodVerifyEnabled("1")).toBe(false);
    expect(readFoodVerifyEnabled("TRUE")).toBe(true);
    expect(readFoodVerifyEnabled(" true ")).toBe(true);
    expect(readFoodVerifyEnabled(true)).toBe(true);
  });
});

describe("flag off: verify-custom-food is never called", () => {
  it("enqueue queues nothing and never fetches", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchSpy);
    expect(enqueueCustomFoodVerification(OATS)).toBe("not_eligible");
    expect(enqueueCustomFoodVerification({ ...OATS, id: "barcode", gtinUpc: "0123456789012" })).toBe("not_eligible");
    await Promise.resolve();
    await Promise.resolve();
    expect(window.localStorage.getItem(FOOD_VERIFY_STORAGE_KEY)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("flush sends nothing, even for items an earlier build queued, while signed in", async () => {
    seedOutbox();
    const fetchImpl = vi.fn<typeof fetch>();
    await flushVerificationOutbox({ fetchImpl, readSession: SESSION, readConfig: CONFIG, now: () => 10 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returning to the foreground sends nothing", async () => {
    seedOutbox();
    const fetchImpl = vi.fn<typeof fetch>();
    const detach = attachForegroundFlush({ fetchImpl, readSession: SESSION, readConfig: CONFIG, now: () => 10 });
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    detach();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("saving a custom food in the app never reaches the verification endpoint", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchSpy);
    mount(createElement(Providers, null, createElement(Seed, { food: OATS }, null)));
    await act(async () => {
      await Promise.resolve();
    });
    const calls = fetchSpy.mock.calls.map(([url]) => String(url));
    expect(calls.some((url) => url.includes("verify-custom-food"))).toBe(false);
    expect(window.localStorage.getItem(FOOD_VERIFY_STORAGE_KEY)).toBeNull();
  });
});

describe("flag off: no verification UI", () => {
  it("the create screen has no verification note and no public-database toggle", () => {
    const host = mount(createElement(Providers, null, createElement(CreateHarness)));
    expect(host.querySelector('[data-testid="custom-food-verify-note"]')).toBeNull();
    expect(host.querySelector('[data-testid="custom-food-share-opt-out"]')).toBeNull();
    expect(host.textContent).not.toMatch(/public database|verification/i);
    // The form itself is still there.
    expect(host.textContent).toContain("Save custom food");
  });

  it("no chip on the food detail or in a row, even with a stored status", () => {
    seedOutbox();
    const host = mount(
      createElement(
        Providers,
        null,
        createElement(
          Seed,
          { food: OATS },
          createElement(CustomFoodVerificationBlock, { foodId: OATS.id }),
          createElement(CustomFoodRowChip, { foodId: OATS.id }),
        ),
      ),
    );
    expect(host.querySelector('[data-testid="verification-chip"]')).toBeNull();
    expect(host.textContent).toBe("");
  });

  it("the Privacy page leaves out the custom food verification section", () => {
    const host = mount(createElement(Providers, null, createElement(PrivacyPanel)));
    expect(host.querySelector('[data-testid="privacy-custom-foods"]')).toBeNull();
  });
});

describe("flag off: custom foods and custom meals still work locally", () => {
  it("a custom food saves on the device and shows the Custom food label with no chip", () => {
    seedState([]);
    const host = mount(createElement(Providers, null, createElement(Seed, { food: OATS }, createElement(SearchScreen)), createElement(Probe)));
    expect(latest?.customFoods.map((f) => f.id)).toContain(OATS.id);
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as PersistedState;
    expect(stored.customFoods?.map((f) => f.id)).toContain(OATS.id);

    click(host.querySelector('[data-testid="search-filter-trigger"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')].find((t) => t.textContent === "Custom foods") ?? null);
    const labels = [...host.querySelectorAll(".mike-vrow-label")].map((el) => el.textContent);
    expect(labels).toContain("Custom food");
    expect(host.querySelector('[data-testid="verification-chip"]')).toBeNull();
  });

  it("the Custom meals tab lists custom meals with the Custom meal label and filters by query", () => {
    seedState([OATS, BOWL]);
    const host = mount(createElement(Providers, null, createElement(SearchScreen), createElement(Probe)));
    click(host.querySelector('[data-testid="search-filter-trigger"]'));
    const tabs = [...host.querySelectorAll('[role="menuitemradio"]')];
    expect(tabs.map((t) => t.textContent)).toEqual(["All foods", "My favorites", "Custom foods", "Custom meals"]);
    click(tabs.find((t) => t.textContent === "Custom meals") ?? null);
    const names = [...host.querySelectorAll(".food-row.search-result .food-name")].map((el) => el.textContent);
    expect(names).toEqual(["Chicken rice bowl"]);
    expect([...host.querySelectorAll(".mike-vrow-label")].map((el) => el.textContent)).toEqual(["Custom meal"]);
    expect(host.querySelector('[data-testid="verification-chip"]')).toBeNull();

    changeInput(host.querySelector<HTMLInputElement>("#food-search")!, "zzzz");
    expect(host.querySelector('[data-testid="custom-meals-empty"]')?.textContent).toContain("No custom meals match this search.");
  });
});
