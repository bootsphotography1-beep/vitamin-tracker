import { readFileSync } from "node:fs";
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../../src/state/AppStateContext";
import { CustomFoodScreen } from "../../src/components/CustomFoodScreen";
import { CustomMealSheet } from "../../src/components/CustomMealSheet";
import { CustomFoodVerificationBlock } from "../../src/components/CustomFoodVerificationBlock";
import { PrivacyPanel } from "../../src/components/PrivacyPanel";
import { VerificationChip, VerificationExplainerSheet } from "../../src/components/VerificationChip";
import { sourceLineFor } from "../../src/data/catalogAccess";
import type { Food } from "../../src/data/foodTypes";
import {
  FOOD_VERIFY_CHANGED_EVENT,
  FOOD_VERIFY_STORAGE_KEY,
  readVerificationProvidersCopy,
} from "../../src/lib/foodVerification/config";
import {
  CHIP_LABEL,
  CHIP_ONE_LINE,
  CREATE_NOTE,
  EXPLAINERS,
  OPT_OUT_LABEL,
  chipStateFor,
  privacyLines,
} from "../../src/lib/foodVerification/status";
import { loadState, type CustomFood } from "../../src/lib/storage";
import { consumePendingPreferencesSubpage } from "../../src/lib/gettingStartedModel";
import { setFoodVerifyEnabledForTests } from "../../src/lib/foodVerification/config";

// These suites cover the verification-ON path (the mike-151 release build).
// The flag-off path is covered in flag-off.test.tsx.
beforeEach(() => setFoodVerifyEnabledForTests(true));
afterEach(() => setFoodVerifyEnabledForTests(null));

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

function writeStatus(id: string, status: string) {
  const store = { items: {}, statuses: { [id]: { status, updatedAt: 1 } } };
  window.localStorage.setItem(FOOD_VERIFY_STORAGE_KEY, JSON.stringify(store));
  act(() => {
    window.dispatchEvent(new Event(FOOD_VERIFY_CHANGED_EVENT));
  });
}

/** Seeds one custom food into app state, then renders the children. */
function Seed({ food, children }: { food: CustomFood; children: ReactNode }) {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "saveCustomFood", food, fromFirstMeal: true });
  }, [dispatch, food]);
  return createElement("div", null, children);
}

function CreateHarness({ draft }: { draft: NonNullable<ReturnType<typeof useAppState>["state"]["customDraft"]> }) {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "openCustom", draft });
  }, [dispatch, draft]);
  return createElement(CustomFoodScreen);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("verification chip state", () => {
  it("maps stored statuses to the three visible states", () => {
    const food = {};
    expect(chipStateFor(food, { status: "pending" })).toBe("checking");
    expect(chipStateFor(food, { status: "error_retry" })).toBe("checking");
    expect(chipStateFor(food, { status: "verified" })).toBe("verified");
    // Final decision (Fin, 4:58 PM): already_in_catalog shows Verified.
    expect(chipStateFor(food, { status: "already_in_catalog" })).toBe("verified");
    expect(chipStateFor(food, { status: "local_only" })).toBe("only_for_you");
    expect(chipStateFor(food, { status: "not_eligible" })).toBeNull();
    expect(chipStateFor(food, null)).toBeNull();
  });

  it("never shows a chip for quick-macro entries, whatever the status", () => {
    for (const status of ["pending", "verified", "already_in_catalog", "local_only", "error_retry"] as const) {
      expect(chipStateFor({ quickMacro: true }, { status })).toBeNull();
    }
  });

  it("uses the final labels", () => {
    expect(CHIP_LABEL).toEqual({ checking: "Checking", verified: "Verified", only_for_you: "Only for you" });
  });
});

describe("chip and one-line explanation", () => {
  it("renders each state label; the person icon is on Only for you", () => {
    for (const state of ["checking", "verified", "only_for_you"] as const) {
      const host = mount(createElement(VerificationChip, { state }));
      expect(host.textContent).toBe(CHIP_LABEL[state]);
      expect(host.querySelector("svg")).not.toBeNull();
    }
  });

  it("is a button only when it opens an explainer (Checking has none)", () => {
    const noop = () => {};
    expect(mount(createElement(VerificationChip, { state: "verified", onClick: noop })).querySelector("button")).not.toBeNull();
    expect(mount(createElement(VerificationChip, { state: "only_for_you", onClick: noop })).querySelector("button")).not.toBeNull();
    expect(mount(createElement(VerificationChip, { state: "checking", onClick: noop })).querySelector("button")).toBeNull();
    expect(mount(createElement(VerificationChip, { state: "verified" })).querySelector("button")).toBeNull();
  });

  it("shows the chip and one-line explanation on a custom food detail, and updates live", () => {
    const host = mount(
      createElement(Providers, null, createElement(Seed, { food: OATS }, createElement(CustomFoodVerificationBlock, { foodId: OATS.id }))),
    );
    // Saving queues the food, so it starts as Checking.
    expect(host.querySelector('[data-testid="verification-chip"]')?.textContent).toBe("Checking");
    expect(host.textContent).toContain(CHIP_ONE_LINE.checking);

    writeStatus(OATS.id, "already_in_catalog");
    expect(host.querySelector('[data-testid="verification-chip"]')?.textContent).toBe("Verified");
    expect(host.textContent).toContain(CHIP_ONE_LINE.verified);

    writeStatus(OATS.id, "local_only");
    expect(host.querySelector('[data-testid="verification-chip"]')?.textContent).toBe("Only for you");
    expect(host.textContent).toContain(CHIP_ONE_LINE.only_for_you);
  });

  it("shows no chip for quick-macro entries or for foods that were never queued", () => {
    const quick: CustomFood = { ...OATS, id: "quick-1", quickMacro: true };
    const host = mount(
      createElement(Providers, null, createElement(Seed, { food: quick }, createElement(CustomFoodVerificationBlock, { foodId: quick.id }))),
    );
    writeStatus(quick.id, "verified");
    expect(host.querySelector('[data-testid="verification-chip"]')).toBeNull();

    const opted: CustomFood = { ...OATS, id: "custom-opted", shareOptOut: true };
    const host2 = mount(
      createElement(Providers, null, createElement(Seed, { food: opted }, createElement(CustomFoodVerificationBlock, { foodId: opted.id }))),
    );
    expect(host2.querySelector('[data-testid="verification-chip"]')).toBeNull();
  });
});

describe("explainer sheets", () => {
  it("Only for you: headline, three bullets, two buttons", () => {
    const onClose = vi.fn();
    const onReadMore = vi.fn();
    const host = mount(createElement(VerificationExplainerSheet, { state: "only_for_you", onClose, onReadMore }));
    expect(host.querySelector("h2")?.textContent).toBe("Why is this only for you?");
    expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "We couldn’t match this food to a public database, so it isn’t shared.",
      "Mike checks again later, and whenever you edit it.",
      "It works as normal. It stays only for you, and you can log it and edit it any time.",
    ]);
    click(host.querySelector('[data-testid="verification-sheet-done"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="verification-sheet-done"]')?.textContent).toBe("Got it");
    click(host.querySelector('[data-testid="verification-sheet-privacy"]'));
    expect(onReadMore).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="verification-sheet-privacy"]')?.textContent).toBe("Read more in Privacy");
  });

  it("Verified: headline and three bullets", () => {
    const host = mount(createElement(VerificationExplainerSheet, { state: "verified", onClose: () => {}, onReadMore: () => {} }));
    expect(host.querySelector("h2")?.textContent).toBe("What does Verified mean?");
    expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "We found this food in a public food database.",
      "Mike’s shared copy uses the product’s official numbers, not the ones you typed.",
      "Your own food stays as you saved it.",
    ]);
  });

  it("opens from the chip and Read more in Privacy requests the Privacy page", () => {
    const host = mount(
      createElement(Providers, null, createElement(Seed, { food: OATS }, createElement(CustomFoodVerificationBlock, { foodId: OATS.id }))),
    );
    writeStatus(OATS.id, "local_only");
    click(host.querySelector('button[data-testid="verification-chip"]'));
    expect(document.body.querySelector('[data-testid="verification-sheet-only_for_you"]')).not.toBeNull();
    click(document.body.querySelector('[data-testid="verification-sheet-privacy"]'));
    expect(document.body.querySelector('[data-testid="verification-sheet-only_for_you"]')).toBeNull();
    expect(consumePendingPreferencesSubpage()).toBe("privacy");
  });

  it("has no copy that is not in the deck", () => {
    const all = [
      ...Object.values(CHIP_ONE_LINE),
      ...Object.values(EXPLAINERS).flatMap((e) => [e.headline, ...e.bullets]),
      CREATE_NOTE,
      ...privacyLines({ usda: true, off: true }),
    ].join("\n");
    expect(all).not.toMatch(/linked to you|never shared|never your diary|aren’t linked|not linked/i);
  });
});

describe("create custom food", () => {
  const typed = { name: "Overnight oats", servingGrams: "240", values: { energy: "240", protein: "8" } };

  it("typed foods: shows the note and an opt-out toggle that is off by default", () => {
    const host = mount(createElement(Providers, null, createElement(CreateHarness, { draft: typed })));
    expect(host.querySelector('[data-testid="custom-food-verify-note"]')?.textContent).toBe(
      "This food goes through verification before it’s added to our public database.",
    );
    const toggle = host.querySelector('[data-testid="custom-food-share-opt-out"]');
    expect(toggle?.textContent).toContain("Don’t add to public database");
    expect(toggle?.getAttribute("aria-checked")).toBe("false");
    expect(OPT_OUT_LABEL).toBe("Don’t add to public database");
  });

  it("saving with the toggle left off does not set shareOptOut", () => {
    const host = mount(createElement(Providers, null, createElement(CreateHarness, { draft: typed })));
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Save custom food")) ?? null);
    const saved = loadState().state.customFoods.find((f) => f.name === "Overnight oats");
    expect(saved).toBeTruthy();
    expect(saved?.shareOptOut).toBeUndefined();
  });

  it("turning the toggle on sets CustomFood.shareOptOut and the food is not queued", () => {
    const host = mount(createElement(Providers, null, createElement(CreateHarness, { draft: typed })));
    click(host.querySelector('[data-testid="custom-food-share-opt-out"]'));
    expect(host.querySelector('[data-testid="custom-food-share-opt-out"]')?.getAttribute("aria-checked")).toBe("true");
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Save custom food")) ?? null);
    const saved = loadState().state.customFoods.find((f) => f.name === "Overnight oats");
    expect(saved?.shareOptOut).toBe(true);
    const outbox = JSON.parse(window.localStorage.getItem(FOOD_VERIFY_STORAGE_KEY) ?? "{}") as { items?: Record<string, unknown> };
    expect(Object.keys(outbox.items ?? {})).toHaveLength(0);
  });

  it("barcode create flow: no toggle and no note", () => {
    const host = mount(
      createElement(Providers, null, createElement(CreateHarness, { draft: { ...typed, gtinUpc: "012345678905", submitToDb: true } })),
    );
    expect(host.querySelector('[data-testid="custom-food-gtin"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="custom-food-share-opt-out"]')).toBeNull();
    expect(host.querySelector('[data-testid="custom-food-submit-db"]')).toBeNull();
    expect(host.querySelector('[data-testid="custom-food-verify-note"]')).toBeNull();
    expect(host.textContent).not.toContain("public database");
  });

  it("barcode save never carries shareOptOut, even if a stale draft had it", () => {
    const host = mount(
      createElement(Providers, null, createElement(CreateHarness, { draft: { ...typed, gtinUpc: "012345678905", shareOptOut: true } })),
    );
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Save custom food")) ?? null);
    const saved = loadState().state.customFoods.find((f) => f.name === "Overnight oats");
    expect(saved?.gtinUpc).toBe("012345678905");
    expect(saved?.shareOptOut).toBeUndefined();
  });
});

describe("search source line for shared foods", () => {
  const base: Food = { id: "shared-1", name: "Greek yogurt, vanilla, whole milk", source: "usda", per100g: {}, servings: [] };

  it("shows the source line only: USDA FoodData Central or Open Food Facts", () => {
    expect(sourceLineFor({ ...base, sharedSource: "usda" })).toBe("USDA FoodData Central");
    expect(sourceLineFor({ ...base, sharedSource: "openfoodfacts", brand: "Some Brand" })).toBe("Open Food Facts");
  });

  it("leaves catalog lines alone", () => {
    expect(sourceLineFor(base)).toBe("USDA · SR Legacy");
  });
});

describe("Privacy page", () => {
  it("lists the five short lines (USDA and Open Food Facts by default)", () => {
    const host = mount(createElement(PrivacyPanel, { onBack: () => {} }));
    const section = host.querySelector('[data-testid="privacy-custom-foods"]');
    expect(section?.querySelector("h2")?.textContent).toBe("Checking custom foods");
    expect([...(section?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual([
      "Custom foods go through verification before they’re added to our public database.",
      "Mike compares the food with USDA FoodData Central and Open Food Facts.",
      "If it matches, Mike adds a copy built from the public source’s own data.",
      "You can choose “Don’t add to public database” when you create a custom food.",
      "Barcode foods that aren’t already in our database are added after verification.",
    ]);
  });

  it("names only USDA when Open Food Facts is switched off", () => {
    const providers = readVerificationProvidersCopy("usda");
    expect(privacyLines(providers)[1]).toBe("Mike compares the food with USDA FoodData Central.");
    expect(privacyLines(providers)).toHaveLength(5);
  });
});

describe("custom meal sheet copy", () => {
  const today = "2026-12-11";

  it("the quick-macro step is titled Custom meal and defaults the name to Custom <meal>", () => {
    const host = mount(
      createElement(
        Providers,
        null,
        createElement(CustomMealSheet, { open: true, meal: "snacks", date: today, initialStep: "quick", onClose: () => {} }),
      ),
    );
    expect(host.querySelector(".mike-sheet-title")?.textContent).toBe("Custom meal");
    expect(host.querySelector('[data-testid="quick-macro-name"]')?.getAttribute("placeholder")).toBe("Custom snacks");
    expect(host.textContent).not.toMatch(/Quick (log|macros|meal|snacks)|Edit quick/);
  });

  it("the choice card reads Enter the numbers, not Quick log", () => {
    const host = mount(
      createElement(
        Providers,
        null,
        createElement(CustomMealSheet, { open: true, meal: "dinner", date: today, onClose: () => {} }),
      ),
    );
    const card = host.querySelector('[data-testid="custom-meal-choose-quick"]');
    expect(card?.textContent).toContain("Enter the numbers when you already know them.");
    expect(host.textContent).not.toMatch(/Quick log/);
  });

  it("the default name of a new custom meal is Custom <meal>, saved as a quick-macro entry", () => {
    const host = mount(
      createElement(
        Providers,
        null,
        createElement(CustomMealSheet, { open: true, meal: "dinner", date: today, initialStep: "quick", onClose: () => {} }),
      ),
    );
    const protein = host.querySelector<HTMLInputElement>('[data-testid="quick-macro-protein"]')!;
    changeInput(protein, "30");
    click(host.querySelector('[data-testid="quick-macro-submit"]'));
    const saved = loadState().state;
    const entry = saved.diary.find((e) => e.meal === "dinner");
    expect(entry?.name).toBe("Custom dinner");
    expect(saved.customFoods.find((f) => f.id === entry?.foodId)?.quickMacro).toBe(true);
  });
});

describe("no analytics in the new code", () => {
  const files = [
    "src/lib/foodVerification/status.ts",
    "src/components/VerificationChip.tsx",
    "src/components/CustomFoodVerificationBlock.tsx",
    "src/components/CustomFoodRowChip.tsx",
  ];
  it.each(files)("%s imports no analytics, PostHog, Superwall or Gemini", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/analytics|posthog|trackEvent|superwall|gemini/i);
  });
});
