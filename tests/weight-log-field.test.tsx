import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { WeightLogScreen } from "../src/components/WeightLogScreen";
import { WEIGHT_LOG_STORAGE_KEY, loadManualWeightLog, localCalendarKey, type MergedWeightPoint } from "../src/lib/bodyMetrics";
import { APPLE_HEALTH_ENABLED_KEY } from "../src/lib/appleHealth";
import { defaultState, STORAGE_KEY } from "../src/lib/storage";

/* Round 8: the Log weight field. Placeholder follows the last logged weight,
 * typed values save in kg, and Today's Weight card updates without a refresh. */

const UNIT_KEY = "mike:unit-system:v1";
let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  host.id = "root";
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

const click = (el: Element | null) => {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

const setValue = (el: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const field = () => document.body.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!;
const tile = (host: HTMLElement) => host.querySelector('[data-tile="weight"] .mike-tile-value')?.textContent;
/** Let the PushedPage pop land: its listener unmounts the page on transitionend. */
const finishPop = () => {
  const screen = document.body.querySelector<HTMLElement>(".pushed-page-screen");
  if (screen) {
    act(() => {
      screen.dispatchEvent(new Event("transitionend", { bubbles: true }));
    });
  }
};

const point = (kg: number): MergedWeightPoint => {
  const today = localCalendarKey();
  return { id: "m-1", date: today, kg, recordedAt: `${today}T08:00:00.000Z`, source: "manual" };
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Log weight field placeholder", () => {
  it("is 0.0 with no history, in either unit", () => {
    window.localStorage.setItem(UNIT_KEY, "imperial");
    mount(createElement(WeightLogScreen, { series: [], onClose: () => undefined, onSaved: () => undefined }));
    expect(field().placeholder).toBe("0.0");
    expect(field().value).toBe("");
    act(() => mounted!.root.unmount());
    window.localStorage.setItem(UNIT_KEY, "metric");
    mount(createElement(WeightLogScreen, { series: [], onClose: () => undefined, onSaved: () => undefined }));
    expect(field().placeholder).toBe("0.0");
  });

  it("is the last logged weight in the display unit, once the field is emptied", () => {
    window.localStorage.setItem(UNIT_KEY, "imperial");
    mount(createElement(WeightLogScreen, { series: [point(76.4)], onClose: () => undefined, onSaved: () => undefined }));
    expect(field().placeholder).toBe("168.4");
    setValue(field(), "");
    expect(field().placeholder).toBe("168.4");
    act(() => mounted!.root.unmount());
    window.localStorage.setItem(UNIT_KEY, "metric");
    mount(createElement(WeightLogScreen, { series: [point(76)], onClose: () => undefined, onSaved: () => undefined }));
    expect(field().placeholder).toBe("76.0");
  });

  it("sizes the box to the placeholder when empty and steps long entries down instead of clipping", () => {
    window.localStorage.setItem(UNIT_KEY, "imperial");
    mount(createElement(WeightLogScreen, { series: [point(76.4)], onClose: () => undefined, onSaved: () => undefined }));
    setValue(field(), "");
    expect(field().style.width).toBe("5.5ch");
    expect(field().dataset.fit).toBe("full");
    setValue(field(), "168.4");
    expect(field().dataset.fit).toBe("full");
    setValue(field(), "1234.5678");
    expect(field().dataset.fit).toBe("small");
    expect(field().style.width).toBe("9.5ch");
  });
});

describe("Log weight saves in kg and Today updates at once", () => {
  const open = async (units: "imperial" | "metric", seed?: number) => {
    window.localStorage.setItem(UNIT_KEY, units);
    // Health connected (no bridge): the Weight card is then a tap target even with no weigh-ins.
    window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    if (seed != null) {
      window.localStorage.setItem(
        WEIGHT_LOG_STORAGE_KEY,
        JSON.stringify([{ id: "seed", date: localCalendarKey(), kg: seed, recordedAt: new Date(Date.now() - 3_600_000).toISOString() }]),
      );
    }
    const host = mount(
      createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(DiaryScreen))),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    click(host.querySelector('[data-testid="body-tile-weight"]'));
    expect(document.body.querySelector('[data-testid="weight-log-screen"]')).not.toBeNull();
    return host;
  };

  it("typing 168.4 in imperial saves about 76.4 kg and the Weight card shows 168.4 lb after Save", async () => {
    const host = await open("imperial");
    expect(tile(host)).toBe("—");
    setValue(field(), "168.4");
    click(document.body.querySelector('[data-testid="weight-log-save"]'));
    const [entry] = loadManualWeightLog();
    expect(entry.kg).toBeCloseTo(76.4, 1);
    // The page stays for its pop, then unmounts on the transition end.
    expect(document.body.querySelector('[data-testid="weight-log-screen"]')).not.toBeNull();
    finishPop();
    expect(document.body.querySelector('[data-testid="weight-log-screen"]')).toBeNull();
    expect(tile(host)).toBe("168.4 lb");
  });

  it("typing 76.4 in metric saves 76.4 kg and the Weight card shows it after Save", async () => {
    const host = await open("metric");
    setValue(field(), "76.4");
    click(document.body.querySelector('[data-testid="weight-log-save"]'));
    expect(loadManualWeightLog()[0].kg).toBe(76.4);
    expect(tile(host)).toBe("76.4 kg");
  });

  it("replaces an older latest value on the card straight away", async () => {
    const host = await open("metric", 80);
    expect(tile(host)).toBe("80 kg");
    setValue(field(), "79.2");
    click(document.body.querySelector('[data-testid="weight-log-save"]'));
    expect(tile(host)).toBe("79.2 kg");
  });
});

describe("Log weight bounds match the error copy, in the unit typed", () => {
  const LB_COPY = "Enter a weight between 35 and 990 lb.";
  const KG_COPY = "Enter a weight between 15 and 450 kg.";
  const submit = (units: "imperial" | "metric", value: string) => {
    window.localStorage.setItem(UNIT_KEY, units);
    const onSaved = vi.fn();
    mount(createElement(WeightLogScreen, { series: [], onClose: () => undefined, onSaved }));
    setValue(field(), value);
    click(document.body.querySelector('[data-testid="weight-log-save"]'));
    return { onSaved, error: document.body.querySelector(".weight-log-error")?.textContent ?? null };
  };

  it.each([
    ["34.9", false],
    ["35", true],
    ["990", true],
    ["990.1", false],
  ])("imperial %s lb is accepted: %s", (value, accepted) => {
    const { onSaved, error } = submit("imperial", value);
    if (accepted) {
      expect(error).toBeNull();
      expect(onSaved).toHaveBeenCalledTimes(1);
    } else {
      expect(error).toBe(LB_COPY);
      expect(onSaved).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["14.9", false],
    ["15", true],
    ["450", true],
    ["450.1", false],
  ])("metric %s kg is accepted: %s", (value, accepted) => {
    const { onSaved, error } = submit("metric", value);
    if (accepted) {
      expect(error).toBeNull();
      expect(onSaved).toHaveBeenCalledTimes(1);
    } else {
      expect(error).toBe(KG_COPY);
      expect(onSaved).not.toHaveBeenCalled();
    }
  });

  it("stores the accepted imperial bound as kg", () => {
    submit("imperial", "35");
    expect(loadManualWeightLog()[0].kg).toBeCloseTo(15.9, 1);
  });
});
