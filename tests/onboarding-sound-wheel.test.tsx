import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { cue, isSfxEnabled, resetSfxForTests, setSfxEnabled } from "../src/lib/sfx";
import { SFX_KIT, ONBOARDING_SFX } from "../src/lib/sfxKit";
import { classifySfx, useOnboardingSound } from "../src/components/firstmeal/useOnboardingSound";
import { FoodNutrientWheel, WHEEL_TURN_MS } from "../src/components/firstmeal/FoodNutrientWheel";
import { WHEEL_FOODS, wheelFoods } from "../src/components/firstmeal/foodWheelData";
import { FOOD_MAP } from "../src/data/foods";
import { NUTRIENT_MAP } from "../src/data/nutrients";

/* Sound and touch through the onboarding, and the food wheel that closes
 * it. Happy-dom has no Web Audio, so these tests hear nothing: they check
 * the haptics land on the sound's transients, the controls pick the right
 * cue, and the wheel's numbers come from the USDA records. */

type HapticCall = string;

function installHaptics(): HapticCall[] {
  const calls: HapticCall[] = [];
  vi.stubGlobal("Capacitor", {
    Plugins: {
      Haptics: {
        impact: async ({ style }: { style: string }) => { calls.push(`impact:${style}`); },
        selectionChanged: async () => { calls.push("selection"); },
        notification: async ({ type }: { type: string }) => { calls.push(`notify:${type}`); },
      },
    },
  });
  return calls;
}

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

let mounted: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  window.localStorage.clear();
  resetSfxForTests();
  vi.useFakeTimers();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the sound kit", () => {
  it("ships a file for every cue the onboarding plays", () => {
    const files = readdirSync(resolve(process.cwd(), "public/sfx"));
    for (const name of ONBOARDING_SFX) expect(files).toContain(SFX_KIT[name].file);
    const credits = readFileSync(resolve(process.cwd(), "public/sfx/CREDITS.md"), "utf8");
    for (const name of ONBOARDING_SFX) expect(credits).toContain(SFX_KIT[name].file);
  });

  it("lands each haptic on the sound's transients", () => {
    const calls = installHaptics();
    cue("dawn");
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(50);
    expect(calls).toEqual(["selection"]);
    vi.advanceTimersByTime(485 - 50);
    expect(calls).toEqual(["selection", "selection", "selection", "selection", "impact:LIGHT", "impact:MEDIUM"]);
  });

  it("plays two-note success as a light tap, then a success buzz on the second note", () => {
    const calls = installHaptics();
    cue("success");
    vi.advanceTimersByTime(40);
    expect(calls).toEqual(["impact:LIGHT"]);
    vi.advanceTimersByTime(300);
    expect(calls).toEqual(["impact:LIGHT", "notify:SUCCESS"]);
  });

  it("stretches the haptics with a slower rate, and can play the sound alone", () => {
    const calls = installHaptics();
    cue("advance", { rate: 0.5 });
    vi.advanceTimersByTime(239);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["impact:LIGHT"]);
    cue("pop", { haptics: false });
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual(["impact:LIGHT"]);
  });

  it("never machine-guns: a tick inside its gap is dropped", () => {
    const calls = installHaptics();
    cue("tick");
    cue("tick");
    vi.advanceTimersByTime(20);
    expect(calls).toEqual(["selection"]);
  });

  it("keeps the haptics when the person turns sound off", () => {
    const calls = installHaptics();
    expect(isSfxEnabled()).toBe(true);
    expect(setSfxEnabled(false)).toBe(true);
    expect(isSfxEnabled()).toBe(false);
    cue("tap");
    vi.advanceTimersByTime(20);
    expect(calls).toEqual(["impact:LIGHT"]);
  });

  it("goes back without a buzz", () => {
    expect(SFX_KIT.back.haptics).toEqual([]);
    expect(SFX_KIT.back.rate).toBeLessThan(1);
  });
});

describe("every onboarding control picks its cue", () => {
  function el(html: string): Element {
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    return wrap.firstElementChild!;
  }

  it("maps choices, back, primary and plain buttons", () => {
    expect(classifySfx(el('<button role="radio" aria-checked="false">Female</button>'))).toBe("select");
    expect(classifySfx(el('<button class="ns-choice-card">Lose</button>'))).toBe("select");
    expect(classifySfx(el('<div role="option">Dairy</div>'))).toBe("select");
    expect(classifySfx(el('<button class="fm-back">Back</button>'))).toBe("back");
    expect(classifySfx(el('<button type="submit" class="mike-button">Continue</button>'))).toBe("advance");
    expect(classifySfx(el('<button class="mike-button">Continue</button>'))).toBe("advance");
    expect(classifySfx(el('<button class="mike-button mike-button-quiet">Skip</button>'))).toBe("tap");
  });

  it("lets a control choose its own cue, or none", () => {
    expect(classifySfx(el('<button data-sfx="pop">Add</button>'))).toBe("pop");
    expect(classifySfx(el('<button data-sfx="none">Start tracking</button>'))).toBeNull();
    expect(classifySfx(el('<button data-sfx="not-a-cue">?</button>'))).toBeNull();
  });

  it("plays from one listener on the walkthrough, and warns when a problem appears", () => {
    const calls = installHaptics();
    function Host() {
      const ref = useRef<HTMLDivElement>(null);
      useOnboardingSound(ref);
      return createElement(
        "div",
        { ref, "data-testid": "host" },
        createElement("button", { role: "radio", "aria-checked": false, "data-testid": "choice" }, "Female"),
        createElement("button", { disabled: true, className: "mike-button", "data-testid": "off" }, "Continue"),
      );
    }
    mounted = mount(createElement(Host));
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="choice"]')!.click());
    vi.advanceTimersByTime(30);
    expect(calls).toEqual(["selection"]);

    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="off"]')!.click());
    vi.advanceTimersByTime(200);
    expect(calls).toEqual(["selection"]);
  });
});

describe("the food wheel's numbers come from the USDA records", () => {
  it("lists eight foods, each one household serving", () => {
    const foods = wheelFoods();
    expect(foods).toHaveLength(WHEEL_FOODS.length);
    const banana = foods.find((food) => food.glyph === "banana")!;
    const record = FOOD_MAP["usda-173944"];
    expect(banana.serving).toBe("1 medium · 118 g");
    expect(banana.kcal).toBe(Math.round((record.per100g.energy! * 118) / 100));
  });

  it("highlights the two micronutrients a serving gives the most of, by %DV", () => {
    for (const food of wheelFoods()) {
      const record = FOOD_MAP[food.foodId];
      const grams = record.servings[0].grams;
      expect(food.micros.length).toBeLessThanOrEqual(2);
      for (const micro of food.micros) {
        const def = NUTRIENT_MAP[micro.id];
        expect(def.referenceFormNote).toBeUndefined();
        expect(["sodium", "niacin", "manganese", "copper"]).not.toContain(micro.id);
        const expected = Math.round(((record.per100g[micro.id]! * grams) / 100 / def.dailyValue!) * 100);
        expect(micro.percentDv).toBe(expected);
      }
      if (food.micros.length === 2) expect(food.micros[0].percentDv).toBeGreaterThanOrEqual(food.micros[1].percentDv);
    }
  });
});

describe("the food wheel", () => {
  it("floats in, then turns a card at a time with a tick", () => {
    const calls = installHaptics();
    mounted = mount(createElement(FoodNutrientWheel, { entered: true, still: false }));
    const front = () => mounted!.host.querySelector('.fm2-wheel-spoke[data-pos="0"] .fm2-wheel-name')?.textContent;
    expect(front()).toBe("Avocado");

    // The arrival: the front card's pop lands with a light haptic.
    act(() => vi.advanceTimersByTime(140 + 260));
    expect(calls).toContain("impact:LIGHT");

    act(() => vi.advanceTimersByTime(900 + WHEEL_TURN_MS));
    expect(front()).toBe("Banana");
    expect(calls.filter((call) => call === "selection")).toHaveLength(1);
  });

  it("brings a side card to the front when tapped, and holds still", () => {
    installHaptics();
    mounted = mount(createElement(FoodNutrientWheel, { entered: true, still: false }));
    const left = mounted.host.querySelector<HTMLButtonElement>('.fm2-wheel-spoke[data-pos="-1"] .fm2-wheel-card')!;
    act(() => left.click());
    expect(mounted.host.querySelector('.fm2-wheel-spoke[data-pos="0"] .fm2-wheel-name')?.textContent).toBe("Almonds");
    // The turn that falls inside the six-second hold is skipped…
    act(() => vi.advanceTimersByTime(900 + WHEEL_TURN_MS));
    expect(mounted.host.querySelector('.fm2-wheel-spoke[data-pos="0"] .fm2-wheel-name')?.textContent).toBe("Almonds");
    // …and the wheel carries on once it has passed.
    act(() => vi.advanceTimersByTime(WHEEL_TURN_MS));
    expect(mounted.host.querySelector('.fm2-wheel-spoke[data-pos="0"] .fm2-wheel-name')?.textContent).toBe("Avocado");
  });

  it("stands still under Reduce Motion", () => {
    mounted = mount(createElement(FoodNutrientWheel, { entered: true, still: true }));
    act(() => vi.advanceTimersByTime(20_000));
    expect(mounted.host.querySelector('.fm2-wheel-spoke[data-pos="0"] .fm2-wheel-name')?.textContent).toBe("Avocado");
    expect(mounted.host.querySelector('[data-testid="fm-food-wheel"]')?.getAttribute("data-still")).toBe("true");
  });
});
