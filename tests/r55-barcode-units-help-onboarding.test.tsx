import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { BarcodeScan } from "../src/components/BarcodeScan";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { PortionScreen } from "../src/components/PortionScreen";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { HelpFaqScreen } from "../src/components/HelpFaqScreen";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { FirstMealChooseMeal } from "../src/components/firstmeal/FirstMealChooseMeal";
import { App } from "../src/App";
import { STORAGE_KEY } from "../src/lib/storage";
import { saveUnitSystem, formatHeight, formatWeight } from "../src/components/nutrition-setup/units";
import {
  FOOD_SCALE_PICKS,
  amazonScaleUrl,
  markPostOnboardingHelpPending,
  POST_ONBOARDING_HELP_KEY,
} from "../src/lib/foodScalePicks";
import { saveProfile } from "../src/lib/nutrientReference";
import { CATALOG_FOODS } from "../src/data/catalog";
import { filterFoods } from "../src/lib/search";
import { mapFdcSearchItem, mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";
import { MikeMultiSelect } from "../src/components/ui/MikeMultiSelect";
import { cssSection } from "./cssSection";
import {
  formatConvertedAmount,
  resolveServingUnit,
  universalUnitsForFood,
} from "../src/lib/portionUnits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function withProviders(node: ReturnType<typeof createElement>) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
  document.body.innerHTML = "";
});

describe("R55 · Symbol-only barcode trigger & unified X close buttons (zero Cancel)", () => {
  it("renders SearchScreen with an icon-only barcode button and an X close button instead of Cancel", () => {
    const mounted = mount(withProviders(createElement(SearchScreen)));
    try {
      const closeBtn = mounted.host.querySelector<HTMLButtonElement>('button.mike-close-btn[aria-label="Close"]');
      expect(closeBtn).not.toBeNull();
      expect(closeBtn?.querySelector("svg")).not.toBeNull();
      expect(closeBtn?.textContent?.trim()).toBe("");
      expect(mounted.host.textContent).not.toContain("Cancel");

      const barcodeBtn = mounted.host.querySelector<HTMLButtonElement>('button.barcode-open[aria-label="Scan barcode"]');
      expect(barcodeBtn).not.toBeNull();
      expect(barcodeBtn?.querySelector("svg")).not.toBeNull();
      expect(barcodeBtn?.textContent?.trim()).toBe("");
    } finally {
      mounted.unmount();
    }
  });

  it("renders CustomFoodScreen with an X close button instead of Cancel", () => {
    const mounted = mount(withProviders(createElement(CustomFoodScreen)));
    try {
      const closeBtn = mounted.host.querySelector<HTMLButtonElement>('button.mike-close-btn[aria-label="Close"]');
      expect(closeBtn).not.toBeNull();
      expect(mounted.host.textContent).not.toContain("Cancel");
    } finally {
      mounted.unmount();
    }
  });

  it("mounts the native X above the VisionKit view and returns a cancelled result", () => {
    const swift = readFileSync(resolve("native/ios/App/App/MikeBarcodePlugin.swift"), "utf8");
    const camera = swift.indexOf("container.view.addSubview(scanner.view)");
    const close = swift.indexOf("addCancelButton(to: container)");
    expect(camera).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(camera);
    expect(swift).toContain("container.view.addSubview(button)");
    expect(swift).toMatch(/#selector\(cancelTapped\), for: \.touchUpInside/);
    expect(swift).toMatch(/func cancelTapped\(\) \{\s+finish\(\.cancelled\)/);
  });

  it("closes the web dialog when the native scanner returns cancellation", async () => {
    const onClose = vi.fn();
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: { MikeBarcode: {
        startScan: vi.fn(async () => ({ status: "cancelled" })),
        cancelScan: vi.fn(async () => undefined),
      } },
    });
    const mounted = mount(createElement(BarcodeScan, { onClose, onSelect: vi.fn(), onCreate: vi.fn() }));
    try {
      await act(async () => {});
      expect(onClose).toHaveBeenCalledOnce();
      expect(mounted.host.querySelector<HTMLDialogElement>("dialog")?.open).toBe(false);
      expect(mounted.host.querySelector('input[aria-label="Barcode number"]')).toBeNull();
    } finally {
      mounted.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("closes the web camera flow from X without scanning a barcode", async () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const mounted = mount(createElement(BarcodeScan, { onClose, onSelect, onCreate: vi.fn() }));
    try {
      expect(mounted.host.querySelector<HTMLDialogElement>("dialog")?.open).toBe(true);
      await act(async () => mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
      expect(mounted.host.querySelector<HTMLDialogElement>("dialog")?.open).toBe(false);
      expect(onClose).toHaveBeenCalledOnce();
      expect(onSelect).not.toHaveBeenCalled();
    } finally {
      mounted.unmount();
    }
  });
});

describe("R55 · Universal serving units (g, oz, lb, ml, fl oz, tsp, tbsp, cup) on every food", () => {
  function PortionHarness({ target }: { target: PortionTarget }) {
    const { state, dispatch } = useAppState();
    const opened = useRef(false);
    useEffect(() => {
      if (opened.current) return;
      opened.current = true;
      dispatch({ type: "openPortion", target });
    }, [dispatch, target]);
    return state.portion ? createElement(PortionScreen) : null;
  }

  it("offers oz, ml, fl oz, tsp, tbsp, and cup on any food and converts to accurate grams", () => {
    const mounted = mount(withProviders(createElement(PortionHarness, { target: { foodId: "usda-173904", meal: "breakfast" } })));
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="portion-unit-select"]')!;
      act(() => {
        trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      const options = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[data-testid="portion-unit-select-listbox"] [role="option"]'),
      ).map((el) => el.textContent ?? "");

      expect(options.some((t) => t.includes("g (grams)"))).toBe(true);
      expect(options.some((t) => t.includes("oz (ounces)"))).toBe(true);
      expect(options.some((t) => t.includes("lb (pounds)"))).toBe(true);
      expect(options.some((t) => t.includes("ml (milliliters)"))).toBe(true);
      expect(options.some((t) => t.includes("fl oz"))).toBe(true);
      expect(options.some((t) => t.includes("tsp"))).toBe(true);
      expect(options.some((t) => t.includes("tbsp"))).toBe(true);
      expect(options.some((t) => t.includes("cup"))).toBe(true);

      // Select oz (ounces) and type 4 -> ~113.4 g persisted
      const ozOpt = document.querySelector<HTMLButtonElement>(
        '[data-testid="portion-unit-select-listbox"] [role="option"][data-value="__unit:oz__"]',
      )!;
      act(() => {
        ozOpt.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      const input = mounted.host.querySelector<HTMLInputElement>("input.field-input")!;
      const label = mounted.host.querySelector<HTMLLabelElement>(`label[for="${input.id}"]`);
      expect(label?.textContent).toBe("Amount (oz)");

      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setter.call(input, "4");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(mounted.host.textContent).toContain("4 oz (113.4 g)");

      const addBtn = Array.from(mounted.host.querySelectorAll("button")).find(
        (b) => /Add to breakfast/.test(b.textContent ?? ""),
      )!;
      expect(addBtn.textContent).toMatch(/^Add to breakfast · .+ kcal$/);
      act(() => {
        addBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      const persisted = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
      expect(persisted.diary[0].grams).toBeCloseTo(113.398, 2);
    } finally {
      mounted.unmount();
    }
  });
});

describe("R55 · Imperial units, calm onboarding progress, and Personalize → Diary", () => {
  it("formats profile summary in ft/in & lb under Imperial and never leaks cm on the Height step", () => {
    saveUnitSystem("imperial");
    saveProfile({ age: 30, sex: "male", heightCm: 177.8, weightKg: 74.84, activity: "moderate" });
    expect(formatHeight(177.8, "imperial")).toBe("5 ft 10 in");
    expect(formatWeight(74.84, "imperial")).toBe("165 lb");

    const prefs = mount(withProviders(createElement(PreferencesScreen)));
    try {
      expect(prefs.host.textContent).toContain("5 ft 10 in");
      expect(prefs.host.textContent).toContain("165 lb");
      expect(prefs.host.textContent).not.toMatch(/177\.8\s*cm|74\.84\s*kg/);
    } finally {
      prefs.unmount();
    }

    const setup = mount(withProviders(createElement(NutritionSetup, { initialStep: "height", onFinish: () => {} })));
    try {
      expect(setup.host.textContent).toContain("How tall are you?");
      expect(setup.host.textContent).not.toContain("About 178 cm");
    } finally {
      setup.unmount();
    }
  });

  it("glides forward to the next onboarding step without overshoot", () => {
    const motion = cssSection("mike-nutrition-setup");
    expect(motion).toMatch(/\.ns-progress-fill\s*\{[^}]*transition:\s*transform 560ms cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
    const setup = mount(withProviders(createElement(NutritionSetup, { onFinish: () => {} })));
    try {
      const content1 = setup.host.querySelector<HTMLElement>(".ns-step-content");
      const fill = setup.host.querySelector<HTMLElement>(".ns-progress-fill");
      expect(content1?.getAttribute("data-enter")).toBe("true");
      expect(fill?.style.transform).toBe(`scaleX(${1 / 6})`);
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
      expect(setup.host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuemax")).toBe("6");
      expect(setup.host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("2");
      expect(fill?.style.transform).toBe(`scaleX(${2 / 6})`);
    } finally {
      setup.unmount();
    }
  });
});

describe("R55 · Food scale onboarding tip, Amazon affiliate link helper, Help & FAQ, & post-onboarding Mike coach", () => {
  it("appends Amazon Associate tag when VITE_AMAZON_ASSOCIATE_TAG is configured", () => {
    const pick = FOOD_SCALE_PICKS[0];
    expect(amazonScaleUrl(pick)).toBe(`https://www.amazon.com/dp/${pick.asin}`);
    vi.stubEnv("VITE_AMAZON_ASSOCIATE_TAG", "mikehealth-20");
    expect(amazonScaleUrl(pick)).toBe(`https://www.amazon.com/dp/${pick.asin}?tag=mikehealth-20`);
  });

  it("no longer shows a food scale tip in onboarding (it lives in Ask Mike)", () => {
    const mounted = mount(
      withProviders(createElement(FirstMealChooseMeal, { onBack: () => {}, onChoose: () => {}, onExit: () => {} })),
    );
    try {
      expect(mounted.host.querySelector('[data-testid="fm-food-scale-tip"]')).toBeNull();
      expect(mounted.host.textContent).not.toMatch(/food scale/i);
    } finally {
      mounted.unmount();
    }
  });

  it("renders Help & FAQ with an Ask Mike food scale row, scale picks, and expandable FAQs", () => {
    const mounted = mount(withProviders(createElement(HelpFaqScreen)));
    try {
      expect(mounted.host.querySelector('[data-testid="help-ask-mike-scale"]')?.textContent).toContain("Ask Mike how to use a food scale");
      expect(mounted.host.querySelector('[data-testid="food-scale-guide"]')).toBeNull();
      expect(mounted.host.querySelector('[data-testid="measuring-tools-guide"]')).not.toBeNull();
      expect(mounted.host.textContent).toContain("Simple, affordable scales");
      expect(mounted.host.textContent).toContain("Frequently asked questions");
      expect(mounted.host.querySelectorAll('a[href*="amazon.com/dp/"]').length).toBe(FOOD_SCALE_PICKS.length);
    } finally {
      mounted.unmount();
    }
  });

  it("shows Mike's post-onboarding Help & FAQ coach card on Diary and opens Help & FAQ on tap", async () => {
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
    markPostOnboardingHelpPending();

    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const mounted = mount(createElement(AuthProvider, null, createElement(App)));
    try {
      // SpotlightTutorial portals to document.body, so query there, not the host.
      const tour = () => document.body.querySelector<HTMLElement>('[data-testid="spotlight-tutorial"]');
      const card = () => document.body.querySelector<HTMLElement>('[data-testid="spotlight-card"]');
      expect(tour()).not.toBeNull();
      expect(card()?.getAttribute("data-step")).toBe("1");
      expect(card()?.textContent).toContain("1 of 3");
      expect(document.body.querySelector('[data-testid="spotlight-skip"]')?.textContent).toContain("Skip tour");

      // Next walks steps 1 → 3, then the last button reads "Start logging".
      const next = () => document.body.querySelector<HTMLButtonElement>('[data-testid="spotlight-next"]')!;
      for (const step of ["2", "3"]) {
        await act(async () => {
          next().dispatchEvent(new MouseEvent("click", { bubbles: true }));
          await Promise.resolve();
        });
        expect(card()?.getAttribute("data-step")).toBe(step);
      }
      expect(next().textContent).toBe("Start logging");
      expect(window.localStorage.getItem(POST_ONBOARDING_HELP_KEY)).toBe("pending");

      await act(async () => {
        next().dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
      });
      expect(tour()).toBeNull();
      expect(window.localStorage.getItem(POST_ONBOARDING_HELP_KEY)).toBe("seen");
    } finally {
      window.matchMedia = originalMatchMedia;
      mounted.unmount();
    }
  });

  it("round 10: iPhone orientation lock defaults to portrait and can rotate to landscape; iPad keeps all orientations", () => {
    const plist = readFileSync(resolve(process.cwd(), "native/ios/App/App/Info.plist"), "utf8");
    expect(plist).toContain("<key>UIRequiresFullScreen</key>");
    // Extract each orientation array by its exact key so the iPhone and ~ipad lists are checked separately.
    const orientationsFor = (key: string): string[] => {
      const match = plist.match(new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`));
      expect(match, `${key} array present`).not.toBeNull();
      return [...(match?.[1] ?? "").matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
    };
    // The lock can only rotate if Info.plist allows both landscape sides on iPhone.
    expect(orientationsFor("UISupportedInterfaceOrientations")).toEqual([
      "UIInterfaceOrientationPortrait",
      "UIInterfaceOrientationLandscapeLeft",
      "UIInterfaceOrientationLandscapeRight",
    ]);
    expect(orientationsFor("UISupportedInterfaceOrientations~ipad")).toEqual([
      "UIInterfaceOrientationPortrait",
      "UIInterfaceOrientationPortraitUpsideDown",
      "UIInterfaceOrientationLandscapeLeft",
      "UIInterfaceOrientationLandscapeRight",
    ]);

    // One shared lock: portrait by default on iPhone, landscape only while locked; iPad is never narrowed.
    const orientationPlugin = readFileSync(resolve(process.cwd(), "native/ios/App/App/MikeOrientationPlugin.swift"), "utf8");
    expect(orientationPlugin).toContain("static var isLandscape: Bool = false");
    expect(orientationPlugin).toContain("isLandscape ? .landscape : .portrait");
    expect(orientationPlugin).toContain("static var currentMask: UIInterfaceOrientationMask");
    expect(orientationPlugin).toContain("UIDevice.current.userInterfaceIdiom == .pad ? .all : phoneMask");

    // UIKit intersects the app delegate and view controller masks: both read the one lock.
    const appDelegate = readFileSync(resolve(process.cwd(), "native/ios/App/App/AppDelegate.swift"), "utf8");
    expect(appDelegate).toContain("supportedInterfaceOrientationsFor");
    expect(appDelegate).toContain("return MikeOrientationLock.currentMask");

    const barcodePlugin = readFileSync(resolve(process.cwd(), "native/ios/App/App/MikeBarcodePlugin.swift"), "utf8");
    expect(barcodePlugin).toContain('systemName: "xmark"');
    expect(barcodePlugin).not.toContain('config.title = "Cancel"');

    const sceneDelegate = readFileSync(resolve(process.cwd(), "native/ios/App/App/SceneDelegate.swift"), "utf8");
    expect(sceneDelegate).toContain("override var supportedInterfaceOrientations: UIInterfaceOrientationMask {\n        MikeOrientationLock.currentMask");
    expect(sceneDelegate).toContain("private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }");
    expect(sceneDelegate).toContain("veil.isUserInteractionEnabled = true");
    expect(sceneDelegate).toContain("veil.isUserInteractionEnabled = false");
  });

  it("R5-NATIVESCROLL: the WebView scroll view is locked on iPhone and scrolls the document on iPad", () => {
    const src = readFileSync(resolve(process.cwd(), "native/ios/App/App/SceneDelegate.swift"), "utf8");
    const start = src.indexOf("private func configureScrollView(in webView: WKWebView)");
    const end = src.indexOf("private func pushSafeAreaInsets");
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, end);
    // iPad branch: scrolling on, vertical bounce, no horizontal, no zoom, no automatic inset (CSS --safe-top owns it).
    const padBranch = body.slice(body.indexOf("if isPad {"), body.indexOf("} else {"));
    expect(padBranch).toContain("sv.isScrollEnabled = !padScrollLocked");
    expect(padBranch).toContain("sv.bounces = true");
    expect(padBranch).toContain("sv.isDirectionalLockEnabled = true");
    // iPhone branch (else): the old contract, exactly.
    const phoneBranch = body.slice(body.indexOf("} else {"), body.indexOf("if sv.zoomScale"));
    expect(phoneBranch).toContain("sv.isScrollEnabled = false");
    expect(phoneBranch).toContain("sv.bounces = false");
    // No unconditional enable/disable outside the idiom check.
    expect(body.replace(padBranch, "").replace(phoneBranch, "")).not.toMatch(/isScrollEnabled\s*=/);
    expect(body).toContain("sv.contentInsetAdjustmentBehavior = .never");
    expect(body).toContain("sv.alwaysBounceHorizontal = false");
    expect(body).toContain("sv.minimumZoomScale = 1.0");
    expect(body).toContain("sv.maximumZoomScale = 1.0");
    // The contentOffset pin must not fight the iPad document scroll: only x is pinned there.
    expect(body).toContain("if let self, self.isPad {");
    expect(body).toContain("if target.x != 0 { target.x = 0 }");
    // iPad keyboard: the pan is clamped so a locked modal is not dragged by the keyboard inset.
    // (R6-NATIVE: the clamp now also requires an unlocked page; a locked one takes no user scroll at all.)
    expect(body).toContain("self.padKeyboardVisible {");
    expect(src).toContain("padKeyboardBaseOffsetY = webView.scrollView.contentOffset.y");
    // Keyboard dismissal must not throw the iPad page back to the top.
    expect(src).toContain("let pinOrigin = !isPad");
  });

  it("R6-NATIVE: a scroll-locked page (open modal) takes no user scrolling on iPad, and keyboard state resets on background and reload", () => {
    const src = readFileSync(resolve(process.cwd(), "native/ios/App/App/SceneDelegate.swift"), "utf8");
    // The page reports its own scroll lock (computed overflow-y of <html>, the same fact desktop.css sets
    // for dialog:modal / [aria-modal] / the context drawer) through a main-frame-only message handler.
    expect(src).toContain('name: "mikeScrollLock"');
    expect(src).toContain("getComputedStyle(root).overflowY");
    expect(src).toContain("guard message.frameInfo.isMainFrame");
    expect(src).toContain("private var padScrollLocked = false");
    // While locked the scroll view takes no user scrolling (a backdrop swipe cannot pan the page and the
    // fixed sheet with it). It is NOT frozen at an offset: WebKit's own reveal of a focused field must stay
    // free, otherwise its visual viewport shifts the sheet (seen on rotate and on foreground).
    const lock = src.slice(src.indexOf("func setPadScrollLocked"), src.indexOf("func resetKeyboardState"));
    expect(lock).toContain("webView?.scrollView.isScrollEnabled = !locked");
    expect(src).toContain("sv.isScrollEnabled = !padScrollLocked");
    expect(src).not.toContain("padScrollLockOffsetY");
    // The keyboard clamp only applies to an unlocked document.
    const kvo = src.slice(src.indexOf("scrollOffsetObservation = sv.observe"), src.indexOf("private func pushSafeAreaInsets"));
    expect(kvo).toContain("if !self.padScrollLocked && self.padKeyboardVisible {");
    // Lock is only honoured on iPad; iPhone never reads it.
    expect(src).toContain("guard isPad else { return }");
    // Reset: a new document (reload / navigation) posts reset, and the scene resets on resign / background.
    expect(src).toContain("func resetKeyboardState(");
    expect(src).toContain("view.endEditing(true)");
    expect(src).toContain("padKeyboardVisible = false");
    expect(src).toContain("func sceneWillResignActive(_ scene: UIScene)");
    expect(src).toContain("func sceneDidEnterBackground(_ scene: UIScene)");
  });
});

describe("R55 · GPT-6.2 Sol review fixes & intent-first search optimization", () => {
  it("calibrates universal volume units to the food's own volume density and keeps 1 g -> lb positive", () => {
    const quakerOatsServings = [{ label: "1/2 cup (40 g)", grams: 40 }, { label: "100 g", grams: 100 }];
    const cup = resolveServingUnit("__unit:cup__", quakerOatsServings);
    expect(cup?.grams).toBeCloseTo(80, 1);
    expect(cup?.estimatedDensity).toBe(false);

    const units = universalUnitsForFood(quakerOatsServings);
    expect(units.find((u) => u.id === "__unit:cup__")?.detail).toBe("80 g");

    // Tiny weights never round down to 0 when converting to pounds
    const lbText = formatConvertedAmount(1 / 453.592, true);
    expect(Number(lbText)).toBeGreaterThan(0);
    expect(Number(lbText) * 453.592).toBeCloseTo(1, 1);
  });

  it("keeps universal oz selected when reopening a first-meal draft row in PortionScreen", () => {
    const mounted = mount(
      withProviders(
        createElement(PortionScreen, {
          draft: {
            food: {
              id: "usda-173944",
              name: "Banana",
              source: "usda",
              per100g: { energy: 89 },
              servings: [{ label: "oz (ounces)", grams: 28.3495 }, { label: "1 medium (118 g)", grams: 118 }],
            },
            meal: "breakfast",
            portion: { amount: 2, basis: { kind: "serving", label: "oz (ounces)", grams: 28.3495 } },
            onDone: () => {},
          },
        }),
      ),
    );
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="portion-unit-select"]')!;
      expect(trigger.textContent).toContain("oz (ounces)");
      expect(trigger.textContent).not.toContain("Choose an option");
    } finally {
      mounted.unmount();
    }
  });

  it("supports keyboard navigation in MikeMultiSelect without closing on ArrowDown and closes on focus leave", () => {
    const onChange = vi.fn();
    const mounted = mount(
      createElement(
        "div",
        null,
        createElement(MikeMultiSelect, {
          testId: "test-multi",
          ariaLabel: "Exclusions",
          values: [],
          options: [
            { value: "dairy", label: "Dairy" },
            { value: "eggs", label: "Eggs" },
            { value: "peanuts", label: "Peanuts" },
          ],
          onChange,
        }),
        createElement("button", { type: "button", id: "outside-btn" }, "Outside"),
      ),
    );
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="test-multi"]')!;
      trigger.focus();
      act(() => {
        trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(document.querySelector('[data-testid="test-multi-listbox"]')).not.toBeNull();

      // ArrowDown while open moves into options instead of closing the menu
      act(() => {
        trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      });
      expect(document.querySelector('[data-testid="test-multi-listbox"]')).not.toBeNull();
      expect(document.activeElement?.getAttribute("data-value")).toBe("dairy");

      // Focusing outside closes the menu cleanly
      const outside = mounted.host.querySelector<HTMLButtonElement>("#outside-btn")!;
      act(() => {
        outside.focus();
      });
      expect(document.querySelector('[data-testid="test-multi-listbox"]')).toBeNull();
    } finally {
      mounted.unmount();
    }
  });

  it("hides metric abbreviations when Imperial is active and avoids static prices on scale picks", () => {
    saveUnitSystem("imperial");
    const setup = mount(withProviders(createElement(NutritionSetup, { initialStep: "height", onFinish: () => {} })));
    try {
      expect(setup.host.textContent).not.toMatch(/\bcm\b|\bkg\b/i);
    } finally {
      setup.unmount();
    }
    for (const pick of FOOD_SCALE_PICKS) {
      expect(pick.badge).not.toMatch(/\$/);
      expect(pick.highlight).not.toMatch(/\$/);
    }
  });

  it("ranks everyday intended common foods ahead of obscure derivatives and store brands", () => {
    expect(filterFoods(CATALOG_FOODS, "oatmeal", "all")[0]?.id).toBe("usda-173905");
    expect(filterFoods(CATALOG_FOODS, "coffee", "all")[0]?.name).toMatch(/^Beverages, coffee, brewed/i);
    expect(filterFoods(CATALOG_FOODS, "steak", "all")[0]?.name).toMatch(/^Beef,.*steak/i);
    expect(filterFoods(CATALOG_FOODS, "turkey", "all")[0]?.name).toMatch(/^Turkey,/i);
    expect(filterFoods(CATALOG_FOODS, "tomato", "all")[0]?.name).toMatch(/^Tomatoes, red, ripe/i);
    expect(filterFoods(CATALOG_FOODS, "apple", "all")[0]?.id).toBe("usda-171688");
    expect(filterFoods(CATALOG_FOODS, "apple", "all")[1]?.name).not.toMatch(/rose-apple/i);
    expect(filterFoods(CATALOG_FOODS, "yogurt", "all")[0]?.id).toBe("usda-170886");
    expect(filterFoods(CATALOG_FOODS, "yogurt", "all")[1]?.name).not.toMatch(/tofu/i);
    expect(filterFoods(CATALOG_FOODS, "milk", "all")[0]?.id).toBe("usda-170872");
    expect(filterFoods(CATALOG_FOODS, "milk", "all")[1]?.name).not.toMatch(/milkfish|condensed/i);
    expect(filterFoods(CATALOG_FOODS, "butter", "all")[0]?.name).toMatch(/^Butter,/i);
    expect(filterFoods(CATALOG_FOODS, "butter", "all")[1]?.name).not.toMatch(/butterfish/i);
    expect(filterFoods(CATALOG_FOODS, "bread", "all")[0]?.name).toMatch(/whole-wheat bread|bread, wheat/i);
    expect(filterFoods(CATALOG_FOODS, "cheese", "all")[0]?.id).toBe("usda-173414");
    expect(filterFoods(CATALOG_FOODS, "peanut butter", "all")[0]?.id).toBe("usda-172470");
    expect(filterFoods(CATALOG_FOODS, "rice", "all")[0]?.id).toBe("usda-169704");
    expect(filterFoods(CATALOG_FOODS, "rice", "all")[1]?.name).toMatch(/^Rice, white/i);
    expect(filterFoods(CATALOG_FOODS, "salmon", "all")[0]?.name).toMatch(/salmon, Atlantic/i);

    // Online branded query: Quaker beats obscure regional store brands + avoids "Organic Organic" duplication
    const onlineRiceCakes = [
      mapFdcSearchItem({ fdcId: 9001, description: "RICE CAKES, LIGHTLY SALTED", brandName: "BEST CHOICE", dataType: "Branded", foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 400 }] })!,
      mapFdcSearchItem({ fdcId: 9002, description: "ORGANIC RICE CAKES, LIGHTLY SALTED", brandName: "CLEARLY ORGANIC", dataType: "Branded", foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 400 }] })!,
      mapFdcSearchItem({ fdcId: 9003, description: "RICE CAKES LIGHTLY SALTED 4.47 OUNCE PLASTIC BAG", brandName: "QUAKER", dataType: "Branded", foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 392 }] })!,
      mapFdcSearchItem({ fdcId: 9004, description: "RICE CAKES, LIGHTLY SALTED", brandName: "SHOPRITE", dataType: "Branded", foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 400 }] })!,
      mapOpenFoodFactsItem({ code: "12345", product_name: "Lightly salted rice cakes", nutriments: { "energy-kcal_100g": 400 } })!,
    ];
    expect(onlineRiceCakes[1].name).toBe("Clearly Organic Rice Cakes, Lightly Salted");
    const ranked = filterFoods(onlineRiceCakes, "Rice cake lightly salted", "all");
    expect(ranked[0]?.brand).toBe("Quaker");

    // Diary frequency lifts a food the user logs regularly
    const freq = new Map<string, number>([["usda-168878", 5]]);
    const riceWithHistory = filterFoods(CATALOG_FOODS, "rice", "all", { frequency: freq });
    expect(riceWithHistory[0]?.id).toBe("usda-168878");
  });
});
