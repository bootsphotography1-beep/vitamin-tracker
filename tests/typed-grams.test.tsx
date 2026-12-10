import { act, createElement, useEffect, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { PortionScreen } from "../src/components/PortionScreen";
import { FoodPhotoEstimator, type FoodPhotoEstimatorProps } from "../src/components/FoodPhotoEstimator";
import { FOOD_MAP, FOODS } from "../src/data/foods";
import { scaleFood } from "../src/lib/nutrition";
import { haptic } from "../src/lib/haptics";

/* Typed grams replace the ruler: the in-app portion screen and the onboarding
 * draft share one typed amount field, and the photo estimate states its grams
 * as text. The haptic module is mocked so the commit buzz can be read back. */

vi.mock("../src/lib/haptics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/haptics")>();
  return { ...actual, haptic: vi.fn() };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const oats = FOOD_MAP["usda-173904"];

function Harness({ target, desktop = false }: { target: PortionTarget; desktop?: boolean }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  return state.portion ? createElement(PortionScreen, { desktop }) : null;
}

let mounted: { container: HTMLDivElement; root: Root } | undefined;

function render(node: ReactNode): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted = { container, root };
  return container;
}

/* The phone screen is the v7 AmountCard (portion-amount-input, "Log Foods" commit).
 * The desktop screen keeps the old GramsAmountInput (grams-amount-input, kcal CTA,
 * blur/focus behaviour), so the tests that target those old-only features render `desktop`. */
function mountPortion(target: PortionTarget = { foodId: oats.id, meal: "breakfast" }, opts: { desktop?: boolean } = {}) {
  const desktop = !!opts.desktop;
  const container = render(createElement(AppStateProvider, null, createElement(Harness, { target, desktop })));
  const amount = () => {
    const node = container.querySelector<HTMLInputElement>(desktop ? '[data-testid="grams-amount-input"]' : '[data-testid="portion-amount-input"]');
    if (!node) throw new Error("typed amount input not found");
    return node;
  };
  const setAmount = (value: string) => {
    const node = amount();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const commit = () => {
    // React's onBlur listens for focusout.
    act(() => { amount().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  };
  const addButton = () => container.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant') ?? undefined;
  return { container, amount, setAmount, commit, addButton };
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(haptic).mockClear();
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = undefined;
  }
});

describe("typed grams on the portion screen", () => {
  it("shows one large typed amount field in grams, and no ruler or slider", () => {
    const app = mountPortion();
    const input = app.amount();
    expect(input.getAttribute("inputmode")).toBe("decimal");
    expect(input.getAttribute("aria-label")).toBe("Amount (g)");
    expect(app.container.querySelector('[data-testid="portion-unit-select"]')?.textContent?.trim()).toBe("g");
    expect(app.container.querySelector('[data-testid="gram-ruler-scroll"]')).toBeNull();
    expect(app.container.querySelector(".gram-ruler")).toBeNull();
    expect(app.container.querySelector('input[type="range"]')).toBeNull();
  });

  it("desktop keeps the spinbutton field with its g suffix", () => {
    const app = mountPortion(undefined, { desktop: true });
    const input = app.amount();
    expect(input.getAttribute("role")).toBe("spinbutton");
    expect(input.getAttribute("inputmode")).toBe("decimal");
    expect(input.getAttribute("aria-label")).toBe("Amount (g)");
    expect(app.container.querySelector(".grams-amount-unit")?.textContent).toBe("g");
  });

  it("updates the calories live as the person types the grams (desktop CTA; the phone CTA is just Log Foods)", () => {
    const app = mountPortion(undefined, { desktop: true });
    app.setAmount("186");
    const expected = Math.round(scaleFood(oats, 186).energy!);
    expect(app.addButton()?.textContent?.trim()).toBe(`Add to breakfast · ${expected} kcal`);
    app.setAmount("40");
    expect(app.addButton()?.textContent?.trim()).toBe(`Add to breakfast · ${Math.round(scaleFood(oats, 40).energy!)} kcal`);
  });

  it("accepts up to 3,000 g and refuses more with the existing error style", () => {
    const app = mountPortion();
    app.setAmount("3000");
    expect(app.amount().getAttribute("aria-invalid")).toBeNull();
    expect(app.addButton()?.disabled).toBe(false);

    app.setAmount("3001");
    expect(app.amount().getAttribute("aria-invalid")).toBe("true");
    const errorId = app.amount().getAttribute("aria-describedby");
    expect(document.getElementById(errorId!)?.textContent).toBe("Enter up to 3,000 g.");
    expect(document.getElementById(errorId!)?.getAttribute("role")).toBe("alert");
    expect(app.addButton()?.disabled).toBe(true);
  });

  it.each(["", "0", "-5", "abc"])("keeps the commit disabled for %j", (value) => {
    const app = mountPortion();
    app.setAmount(value);
    expect(app.addButton()?.disabled).toBe(true);
    expect(app.amount().getAttribute("aria-invalid")).toBe("true");
  });

  it("selects the whole amount when the field takes focus (desktop field only; the v7 field has no select-on-focus)", () => {
    const app = mountPortion(undefined, { desktop: true });
    const input = app.amount();
    const select = vi.spyOn(input, "select");
    act(() => { input.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(select).toHaveBeenCalled();
    select.mockRestore();
  });

  it("buzzes light when a valid amount is committed, and warning when it is not (desktop field only; the v7 field has no blur commit)", () => {
    const app = mountPortion(undefined, { desktop: true });
    app.setAmount("186");
    app.commit();
    expect(haptic).toHaveBeenLastCalledWith("light");

    vi.mocked(haptic).mockClear();
    app.setAmount("0");
    app.commit();
    expect(haptic).toHaveBeenLastCalledWith("warning");
    expect(haptic).toHaveBeenCalledTimes(1);
  });

  it("a commit with no typing in between buzzes nothing (desktop field only)", () => {
    const app = mountPortion(undefined, { desktop: true });
    app.commit();
    expect(haptic).not.toHaveBeenCalled();
  });
});

describe("photo estimate result view", () => {
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  function mountEstimator(overrides: Partial<FoodPhotoEstimatorProps> = {}) {
    const props: FoodPhotoEstimatorProps = {
      open: true,
      desktop: true,
      mealLabel: "Lunch",
      foods: FOODS,
      onClose: vi.fn(),
      onApplyEstimate: vi.fn(),
      onDirectLog: vi.fn(),
      ...overrides,
    };
    const container = render(createElement(FoodPhotoEstimator, props));
    return { container, props };
  }

  it("states the estimated grams as text, with no ruler or slider, and logs that same amount", async () => {
    const { props } = mountEstimator();
    const input = document.querySelector<HTMLInputElement>('[data-testid="estimator-photo-input"]')!;
    Object.defineProperty(input, "files", { value: [new File(["photo"], "meal.png", { type: "image/png" })] });
    act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    await flush();

    // Pick a common food to reach the result view (no Apple Vision in this environment).
    const chip = document.querySelector<HTMLButtonElement>('[data-testid^="estimator-quick-"]');
    expect(chip, "a quick-pick food").not.toBeNull();
    act(() => chip!.click());
    await flush();

    const grams = document.querySelector('[data-testid="estimator-grams"]');
    expect(grams?.textContent).toMatch(/^~\d+ g$/);
    const amount = Number(grams!.textContent!.replace(/[^\d]/g, ""));

    const dialog = document.querySelector('[data-testid="food-photo-estimator"]')!;
    expect(dialog.querySelector('input[role="spinbutton"]')).toBeNull();
    expect(dialog.querySelector('input[type="range"]')).toBeNull();
    expect(dialog.querySelector(".gram-ruler")).toBeNull();

    const log = document.querySelector<HTMLButtonElement>('[data-testid="estimator-direct-log"]')!;
    expect(log.textContent).toBe(`Log to Lunch (~${amount} g)`);
    act(() => log.click());
    expect(props.onDirectLog).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), amount);
  });

  it("keeps the 'Adjust exact portion' link, which opens the typed-grams portion at the estimate", async () => {
    const { props } = mountEstimator();
    const input = document.querySelector<HTMLInputElement>('[data-testid="estimator-photo-input"]')!;
    Object.defineProperty(input, "files", { value: [new File(["photo"], "meal.png", { type: "image/png" })] });
    act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    await flush();
    act(() => document.querySelector<HTMLButtonElement>('[data-testid^="estimator-quick-"]')!.click());
    await flush();

    const adjust = document.querySelector<HTMLButtonElement>('[data-testid="estimator-apply"]');
    expect(adjust?.textContent).toBe("Adjust exact portion");
    const amount = Number(document.querySelector('[data-testid="estimator-grams"]')!.textContent!.replace(/[^\d]/g, ""));
    act(() => adjust!.click());
    expect(props.onApplyEstimate).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), amount);
  });
});
