import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capturePhoto, checkPhoto, isAbortError, readMeal, scanMeal, type PhotoCapture } from "../src/lib/localMeal";

// Seams for the gateway and the training context: the LocalLog component races below drive
// them by hand, while the lib tests keep the real implementations (seams stay null).
const gateway = vi.hoisted(() => ({
  available: null as null | (() => boolean),
  typeLog: null as null | ((text: string, signal?: AbortSignal) => Promise<unknown>),
}));
vi.mock("../src/lib/llmGateway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/llmGateway")>();
  return {
    ...actual,
    gatewayAvailable: () => (gateway.available ? gateway.available() : actual.gatewayAvailable()),
    photoGatewayAvailable: () => (gateway.available ? gateway.available() : actual.photoGatewayAvailable()),
    typeLog: (text: string, signal?: AbortSignal) =>
      (gateway.typeLog ? gateway.typeLog(text, signal) : actual.typeLog(text, signal)),
  };
});

const training = vi.hoisted(() => ({ current: null as null | (() => unknown) }));
vi.mock("../src/components/train/TrainingContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/train/TrainingContext")>();
  return { ...actual, useTraining: () => training.current!() };
});

const appState = vi.hoisted(() => ({ state: { customFoods: [] as unknown[] } }));
vi.mock("../src/state/AppStateContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/AppStateContext")>();
  return { ...actual, useAppState: () => appState };
});

import { LocalLog } from "../src/components/train/LocalLog";
import { initialTraining } from "../src/lib/train/workout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;
afterEach(() => {
  vi.unstubAllGlobals();
  gateway.available = null;
  gateway.typeLog = null;
  training.current = null;
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

/** Flush microtask chains (gateway calls sit several awaits deep) inside act. */
const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i += 1) await act(async () => { await Promise.resolve(); });
};

const button = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll("button"))
    .find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);

async function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await flush();
}

async function type(host: HTMLElement, text: string) {
  const textarea = host.querySelector("textarea")!;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}

function mountLog(workout: boolean, show: (page: null) => void) {
  const base = initialTraining();
  training.current = () => ({
    data: { ...base, settings: { ...base.settings, unit: "kg" } },
    saveSession: () => true,
    backLabel: "Today",
    show,
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  return { host, root };
}

function abortedSignal(): AbortSignal {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
}

const VISION_RESULT = {
  status: "analyzed",
  previewDataUrl: "data:image/jpeg;base64,fixture",
  labels: [{ identifier: "banana", confidence: 0.96 }],
  suggestedAnchorId: "palm",
  suggestedFineTunePercent: 0,
};

function stubVision(result: unknown = VISION_RESULT) {
  const captureAndEstimate = vi.fn().mockResolvedValue(result);
  vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate } } });
  return captureAndEstimate;
}

function makePhoto(): PhotoCapture {
  return {
    preview: "data:image/jpeg;base64,fixture",
    upload: "data:image/jpeg;base64,fixture",
    result: VISION_RESULT as PhotoCapture["result"],
  };
}

describe("abort signals prevent stale cloud uploads and overwrites", () => {
  it("readMeal throws AbortError on an already-aborted signal when offline parsing fails", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    // "zzzqxzzqzz" is not a known food, so offlineMeal throws and we reach the abort check.
    await expect(readMeal("2 zzzqxzzqzz", [], false, abortedSignal())).rejects.toSatisfy(isAbortError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("capturePhoto throws AbortError when the signal aborts during capture", async () => {
    const controller = new AbortController();
    const captureAndEstimate = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.resolve(VISION_RESULT);
    });
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate } } });
    await expect(capturePhoto("camera", controller.signal)).rejects.toSatisfy(isAbortError);
  });

  it("scanMeal throws AbortError when the signal aborts during capture", async () => {
    const controller = new AbortController();
    const captureAndEstimate = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.resolve(VISION_RESULT);
    });
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate } } });
    await expect(scanMeal("library", controller.signal)).rejects.toSatisfy(isAbortError);
  });

  it("checkPhoto throws AbortError on an already-aborted signal before any work", async () => {
    stubVision();
    await expect(checkPhoto(makePhoto(), "", undefined, abortedSignal())).rejects.toSatisfy(isAbortError);
  });

  it("checkPhoto without a signal still works (backward compatible)", async () => {
    stubVision();
    const meal = await checkPhoto(makePhoto(), "");
    expect(meal.items.length).toBeGreaterThan(0);
    expect(meal.photo).toBe(true);
  });

  it("capturePhoto without a signal still works (backward compatible)", async () => {
    stubVision();
    const captured = await capturePhoto("library");
    expect(captured).not.toBeNull();
    expect(captured?.preview).toBeTruthy();
  });

  it("readMeal without a signal still works (backward compatible)", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const meal = await readMeal("2 eggs", []);
    expect(meal.items.length).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("scanMeal without a signal still works (backward compatible)", async () => {
    stubVision();
    const meal = await scanMeal("library");
    expect(meal).not.toBeNull();
    expect(meal?.items.length).toBeGreaterThan(0);
  });
});

describe("LocalLog cancel races", () => {
  it("cancel clears busy at once and a late typeLog reply never opens the workout review", async () => {
    let release: (value: unknown) => void = () => undefined;
    const typeLog = vi.fn((_text: string, _signal?: AbortSignal) =>
      new Promise<unknown>((resolve) => { release = resolve; }));
    gateway.available = () => true;
    gateway.typeLog = typeLog;
    const show = vi.fn();
    const { host, root } = mountLog(true, show);
    await act(async () => { root.render(createElement(LocalLog, { workout: true })); });
    await flush();

    // A line the on-device parser cannot read, so Review workout falls through to the gateway.
    await type(host, "zzz qqq");
    await click(button(host, "Review workout"));
    expect(typeLog).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Checking entry");

    // The person leaves before the gateway answers.
    await click(button(host, "Train"));
    expect(show).toHaveBeenCalledWith(null);
    // Cancel clears busy without waiting for the in-flight call to settle.
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.disabled).toBe(false);

    // The late answer belongs to a cancelled operation: it must not resurrect a review.
    await act(async () => {
      release({ foods: [], exercises: [{ name: "Bench press", sets: 3, reps: 8, weight_kg: 60 }], model: "test" });
    });
    await flush();
    expect(host.querySelector("h1")?.textContent).toBe("Type a workout");
    expect(button(host, "Log workout")).toBeUndefined();
  });

  it("cancel clears busy at once and a late gateway failure never reports on the meal note", async () => {
    vi.useFakeTimers();
    let rejectLate: (err: unknown) => void = () => undefined;
    const typeLog = vi.fn((_text: string, _signal?: AbortSignal) =>
      new Promise<unknown>((_, reject) => { rejectLate = reject; }));
    gateway.available = () => true;
    gateway.typeLog = typeLog;
    const show = vi.fn();
    const { host, root } = mountLog(false, show);
    await act(async () => { root.render(createElement(LocalLog, { workout: false })); });
    await flush();

    // An unknown food: the typing pause fails to resolve it, which offers Review meal.
    await type(host, "zzz qqq");
    await act(async () => { vi.advanceTimersByTime(400); });
    await flush();
    expect(button(host, "Review meal")).toBeTruthy();

    await click(button(host, "Review meal"));
    expect(typeLog).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Checking entry");

    // The person leaves before the gateway answers.
    await click(button(host, "Today"));
    expect(show).toHaveBeenCalledWith(null);
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.disabled).toBe(false);

    // The late failure belongs to a cancelled operation: it must not report on the note.
    await act(async () => { rejectLate(new Error("gateway down")); });
    await flush();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("Quick log");
  });
});
