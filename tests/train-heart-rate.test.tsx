// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { TrainSettingsPage } from "../src/components/train/TrainSettings";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { TrainNavContext } from "../src/components/train/nav";
import { COACH_STORAGE_KEY, type CoachSettings } from "../src/lib/coach/types";
import { initialTraining, newLift, newRow, readTraining, startDraft } from "../src/lib/train/workout";
import { mockHeartRate } from "../src/lib/train/heartRateMock";
import { createHeartRateDetector } from "../src/lib/train/heartRateDetector";

function bridge() {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  return {
    addListener: vi.fn((event: string, receive: (data: unknown) => void) => {
      const entries = listeners.get(event) ?? new Set();
      entries.add(receive);
      listeners.set(event, entries);
      return Promise.resolve({ remove: () => entries.delete(receive) });
    }),
    emit(event: string, data: unknown) { listeners.get(event)?.forEach(handler => handler(data)); },
    count(event: string) { return listeners.get(event)?.size ?? 0; },
    startWatchHeartRate: vi.fn(async () => {}),
    startHeartRate: vi.fn(async () => {}),
    stopHeartRate: vi.fn(async () => {}),
    requestHeartRateAccess: vi.fn(async () => {}),
    latestRestingHeartRate: vi.fn(async () => ({restingBpm: 68})),
    heartRateStatus: vi.fn(async () => ({ needsRequest: true })),
    getStatus: vi.fn(async () => ({ state: "idle" })),
    scan: vi.fn(async () => {}),
    stopScan: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
  };
}

let root: Root;
let health: ReturnType<typeof bridge>;
let strap: ReturnType<typeof bridge>;
const button = (label: RegExp) => [...document.querySelectorAll("button")].find(el =>
  label.test(el.getAttribute("aria-label") || el.textContent?.trim() || ""));
const click = async (el?: Element | null) => {
  expect(el).toBeTruthy();
  await act(async () => { (el as HTMLElement).click(); });
};

function Settings() {
  const [visible, show] = useState(true);
  return visible ? <TrainNavContext.Provider value={{ route: { name: "settings" }, back: () => show(false), home: vi.fn(), push: vi.fn(), replace: vi.fn() }}>
    <TrainSettingsPage />
  </TrainNavContext.Provider> : null;
}

async function render(source?: CoachSettings["heartRate"], settings: boolean | "hub" = false, configure?: (training: ReturnType<typeof initialTraining>) => void) {
  const training = initialTraining();
  training.settings.heartRate = source;
  const lift = newLift("barbell-bench-press");
  lift.rows.push(newRow(90));
  training.draft = { ...startDraft("kg"), lifts: [lift] };
  training.sessions.push({
    id: "previous", date: "2026-12-01", startedAt: "2026-12-01T08:00:00Z", endedAt: "2026-12-01T08:30:00Z",
    updatedAt: "2026-12-01T08:30:00Z", editVersion: 1, deletedAt: null, deload: false,
    exercises: [{ exerciseId: lift.slot.exerciseId, sets: [
      { id: "earlier", kind: "working", load: { amount: 95, unit: "lb" }, reps: 8, completedAt: "2026-12-01T08:15:00Z" },
    ] }],
  });
  configure?.(training);
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root.render(<PremiumProvider><AppStateProvider><UndoToastProvider><TrainingProvider suspended={false}>
      {settings === "hub" ? <TrainScreen/> : settings && <Settings />}
    </TrainingProvider></UndoToastProvider></AppStateProvider></PremiumProvider>);
  });
  if (!settings) await click(document.querySelector(".tr-bubble-main"));
}

function spike(plugin = health, range?: [number, number]) {
  const now = vi.spyOn(Date, "now");
  const samples = mockHeartRate({ start: Date.now(), sets: 1 }).slice(...(range ?? [0]));
  act(() => {
    for (const reading of samples) {
      now.mockReturnValue(reading.t);
      plugin.emit("heartRate", reading);
    }
  });
}

// Index of the sample where the mock waveform's first set completes, so a test
// can prime the detector just before it and batch the completing readings.
// Mirrors the hook: no resting seed for a strap, no rest timer while priming.
function completionIndex(samples: ReturnType<typeof mockHeartRate>) {
  const detector = createHeartRateDetector({ maxGapMs: 12_000 });
  return samples.findIndex(s => detector.push(s));
}

/** Crafted waveform: [seconds, fromBpm, toBpm] segments sampled every 2 s,
 * so a test controls exactly when a rise, plateau and recovery happen. */
function wave(start: number, segments: [number, number, number][]) {
  const out: { t: number; bpm: number }[] = [];
  let t = start;
  for (const [seconds, from, to] of segments) {
    const steps = Math.max(1, Math.round(seconds / 2));
    for (let i = 0; i < steps; i++) {
      out.push({ t, bpm: Math.round(from + (to - from) * (i / steps)) });
      t += 2000;
    }
  }
  return out;
}

describe("Train heart rate", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Element.prototype.animate ??= vi.fn(() => ({ cancel() {}, finish() {} })) as never;
    Element.prototype.getAnimations ??= () => [];
    health = bridge();
    strap = bridge();
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: health, MikeHeartStrap: strap } });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = "";
    localStorage.clear();
    vi.useRealTimers();
    history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("counts an actual footer view once, keeps the introduction stable, then switches to the quiet link", async () => {
    let visibility!: (ratio: number) => void;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: HTMLElement) {
        if (target.classList.contains("tr-wear-entry")) visibility = ratio =>
          this.callback([{ target, isIntersecting: true, intersectionRatio: ratio } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      disconnect() {}
      unobserve() {}
    });
    await render(undefined, "hub");
    act(() => visibility(.3));
    expect(readTraining().settings.wearableIntroSeen).toBeUndefined();
    act(() => visibility(.8));
    expect(readTraining().settings.wearableIntroSeen).toBe(true);
    expect(button(/Connect via Bluetooth/)).toBeTruthy();
    expect(strap.scan).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    const saved = readTraining();
    await render(undefined, "hub", training => { training.settings = saved.settings; });
    expect(button(/Connect a Bluetooth wearable/)).toBeTruthy();
    expect(strap.scan).not.toHaveBeenCalled();
  });

  it("introduces Bluetooth once above Train settings and keeps the prior source on cancel", async () => {
    await render({ source: "watch" }, "hub");
    expect(strap.scan).not.toHaveBeenCalled();
    expect(strap.connect).not.toHaveBeenCalled();
    const intro = button(/Connect via Bluetooth/);
    expect(intro?.nextElementSibling?.textContent).toContain("Train settings");
    await click(intro);
    expect(strap.scan).toHaveBeenCalledOnce();
    expect(document.querySelector(".tr-wear-scan")?.getAttribute("data-busy")).toBe("false");
    expect(document.body.textContent).toContain("Checking Bluetooth");
    act(() => strap.emit("status", { state: "scanning" }));
    expect(document.querySelector(".tr-wear-scan")?.getAttribute("data-busy")).toBe("true");
    expect(document.body.textContent).toContain("Looking for wearables");
    await click(button(/Cancel scan/));
    expect(strap.stopScan).toHaveBeenCalledOnce();
    expect(strap.count("device")).toBe(0);
    expect(readTraining().settings.heartRate).toEqual({ source: "watch" });
    expect(readTraining().settings.wearableIntroSeen).toBe(true);
    expect(button(/Connect a Bluetooth wearable/)).toBeTruthy();
    expect(button(/Connect via Bluetooth/)).toBeUndefined();
  });

  it("commits only a successful pairing, shares it with the workout and supports disconnect", async () => {
    await render({ source: "health" }, "hub");
    await click(button(/Connect via Bluetooth/));
    act(() => {
      strap.emit("status", { state: "scanning" });
      strap.emit("device", { id: "band", name: "Test wearable" });
    });
    await click(button(/Test wearable/));
    expect(strap.stopScan).toHaveBeenCalledOnce();
    expect(readTraining().settings.heartRate).toEqual({ source: "health" });
    act(() => strap.emit("status", { state: "connected", id: "other" }));
    expect(readTraining().settings.heartRate).toEqual({ source: "health" });
    // The draft subscribes after pairing and reads the existing native connection.
    const paired = { state: "connected", id: "band", name: "Test wearable" };
    strap.getStatus.mockResolvedValue(paired);
    await act(async () => strap.emit("status", paired));
    expect(readTraining().settings.heartRate).toEqual({ source: "strap", strapId: "band" });
    expect(localStorage.getItem(COACH_STORAGE_KEY)).not.toContain("Test wearable");
    await click(button(/^Done$/));
    expect(strap.connect).toHaveBeenCalledOnce();
    expect(strap.disconnect).not.toHaveBeenCalled();
    expect(document.querySelector(".tr-wear-quiet")?.textContent).toContain("Connected");
    spike(strap);
    expect(readTraining().draft?.lifts[0].rows[0].autoLogged).toBe(true);
    await click(document.querySelector(".tr-wear-quiet"));
    await click(button(/^Disconnect$/));
    expect(strap.disconnect).toHaveBeenCalledOnce();
    expect(readTraining().settings.heartRate).toBeUndefined();
  });

  it("handles denial, Bluetooth off and an empty scan, starting the timeout only after permission", async () => {
    vi.useFakeTimers();
    await render(undefined, "hub", training => { training.draft = undefined; });
    await click(button(/Connect via Bluetooth/));
    act(() => { vi.advanceTimersByTime(21_000); });
    expect(strap.stopScan).not.toHaveBeenCalled();
    act(() => strap.emit("status", { state: "denied" }));
    expect(document.body.textContent).toContain("Allow Bluetooth");
    await click(button(/Try again/));
    act(() => strap.emit("status", { state: "unavailable" }));
    expect(document.body.textContent).toContain("Turn on Bluetooth");
    await click(button(/Try again/));
    act(() => strap.emit("status", { state: "scanning" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(45_000); });
    expect(document.body.textContent).toContain("No wearables found");
    expect(strap.count("device")).toBe(0);
    await click(button(/Try again/));
    expect(strap.scan).toHaveBeenCalledTimes(4);
    await click(button(/Close wearable setup/));
    expect(strap.count("device")).toBe(0);
  });

  it("cancels a pending connection and ignores late success", async () => {
    await render({ source: "watch" }, "hub");
    await click(button(/Connect via Bluetooth/));
    act(() => strap.emit("device", { id: "band", name: "Test wearable" }));
    await click(button(/Test wearable/));
    await click(button(/Close wearable setup/));
    expect(strap.disconnect).toHaveBeenCalledOnce();
    act(() => strap.emit("status", { state: "connected", id: "band" }));
    expect(readTraining().settings.heartRate).toEqual({ source: "watch" });
    expect(strap.count("status")).toBe(0);
  });

  it("leaves both plugins untouched by default", async () => {
    await render();
    expect(health.addListener).not.toHaveBeenCalled();
    expect(strap.getStatus).not.toHaveBeenCalled();
    expect(strap.connect).not.toHaveBeenCalled();
    expect(health.requestHeartRateAccess).not.toHaveBeenCalled();
    expect(button(/Log set\?/)).toBeUndefined();
  });

  it("logs automatically with previous units and reps, and starts rest exactly once", async () => {
    await render({ source: "health" });
    expect(health.startHeartRate).toHaveBeenCalledTimes(1);
    spike();
    expect(button(/Log set\?/i)).toBeUndefined();
    const { timer, lifts } = readTraining().draft!;
    const [first, second] = lifts[0].rows;
    expect(first).toMatchObject({ weight: "95", unit: "lb", reps: "8", done: expect.any(String) });
    expect(second.done).toBeUndefined();
    expect(timer).toMatchObject({ id: first.id, seconds: 90 });
    expect(document.querySelector(".tr-glassbar-rest")).toBeTruthy();
    expect(button(/^Undo$/)).toBeTruthy();
    expect(document.body.textContent).toContain("Set 1 auto-logged");
    expect(localStorage.getItem(COACH_STORAGE_KEY)).not.toMatch(/"bpm"|restingBpm/);
  });

  it("uses the strap alone and undoes both accepted hints and rest", async () => {
    await render({ source: "strap", strapId: "strap-1" });
    expect(strap.connect).toHaveBeenCalledWith({ id: "strap-1" });
    expect(health.startHeartRate).not.toHaveBeenCalled();
    act(() => strap.emit("status", { state: "connected" }));
    const before = readTraining().draft;
    spike(strap);
    expect(readTraining().draft?.timer).toBeTruthy();
    await click(button(/^Undo$/));
    expect(readTraining().draft).toEqual(before);
    // The bar eases out after the undo, so only its live state counts here.
    expect(document.querySelector(".tr-glassbar:not([inert]) .tr-glassbar-rest")).toBeNull();
    await click(button(/^Complete set 1$/));
    expect(readTraining().draft?.lifts[0].rows[0].done).toBeTruthy();
  });

  it("rejects delayed and implausible data and never double logs a manual set", async () => {
    await render({ source: "health" });
    act(() => {
      mockHeartRate({ start: Date.now() - 600_000, sets: 1 }).forEach(s => health.emit("heartRate", s));
      for (const bpm of [0, 260, NaN]) health.emit("heartRate", { t: Date.now(), bpm });
    });
    expect(document.querySelector(".tr-header")?.textContent).toContain("Waiting for heart rate");
    expect(readTraining().draft?.timer).toBeUndefined();
    spike(health, [0, 16]);
    await click(button(/^Complete set 1$/));
    const before = readTraining().draft;
    spike();
    expect(readTraining().draft?.lifts).toEqual(before?.lifts);
    expect(button(/^Undo$/)).toBeUndefined();
  });

  it("starts only the Watch stream, targets the chosen lift and skips warm-up and drop rows", async () => {
    await render({ source: "watch" }, false, training => {
      const lift = newLift("push-up");
      lift.rows.unshift({ ...newRow(0), kind: "warmup" }, { ...newRow(0), kind: "drop" });
      lift.rows[2].reps = "12";
      training.draft!.lifts.push(lift);
    });
    expect(health.startWatchHeartRate).toHaveBeenCalledOnce();
    expect(health.startHeartRate).not.toHaveBeenCalled();
    expect(strap.connect).not.toHaveBeenCalled();
    await click(button(/Auto-log sets for push/i));
    spike();
    const { lifts, timer } = readTraining().draft!;
    expect(lifts[0].rows.some(r => r.done)).toBe(false);
    expect(lifts[1].rows.map(r => !!r.done)).toEqual([false, false, true]);
    expect(timer?.id).toBe(lifts[1].rows[2].id);
    expect(lifts[1].rows[2]).toMatchObject({ reps: "12", autoLogged: true });
  });

  it("records an empty working set without inventing reps or load, supports edits and finishes", async () => {
    await render({ source: "health" }, false, training => {
      training.sessions = [];
      training.draft!.lifts[0].rows.pop();
    });
    spike();
    const { done, weight, reps } = readTraining().draft!.lifts[0].rows[0];
    expect(done).toBeTruthy();
    expect([weight, reps]).toEqual(["", ""]);
    expect(document.querySelector(".tr-hr-missing")?.textContent).toContain("before finishing");
    expect(document.querySelector(".tr-header")?.textContent).toContain("1 of 1 sets");
    await click(button(/^Finish$/));
    expect(readTraining().sessions).toHaveLength(0);
    for (const [name, value] of [["weight", "42"], ["reps", "9"]]) {
      const input = document.querySelector<HTMLInputElement>('input[aria-label$="' + name + ' 1"]')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    expect(document.querySelector('.mike-inline-reveal[aria-hidden="false"] .tr-hr-missing')).toBeNull();
    expect(readTraining().draft?.timer).toBeTruthy();
    await click(button(/^Finish$/));
    expect(readTraining().draft).toBeUndefined();
    expect(readTraining().sessions[0].exercises[0].sets).toEqual([
      expect.objectContaining({ completedAt: done, kind: "working", reps: 9, load: { amount: 42, unit: "kg" } }),
    ]);
    expect(health.stopHeartRate).toHaveBeenCalledOnce();
    expect(health.count("heartRate")).toBe(0);
  });

  it("does not transfer a partially detected effort to a different exercise", async () => {
    await render({ source: "health" }, false, training => {
      training.draft!.lifts.push(newLift("push-up"));
    });
    const samples = mockHeartRate({ start: Date.now(), sets: 1 });
    const now = vi.spyOn(Date, "now");
    const emit = (reading: typeof samples[number]) => {
      now.mockReturnValue(reading.t);
      health.emit("heartRate", reading);
    };
    act(() => samples.slice(0, 18).forEach(emit));
    await click(button(/Auto-log sets for push/i));
    act(() => samples.slice(18).forEach(emit));
    expect(readTraining().draft!.lifts.flatMap(l => l.rows).some(r => r.done)).toBe(false);
    expect(health.startHeartRate).toHaveBeenCalledOnce();
  });

  it("does not log a set without an active exercise or create rows beyond the plan", async () => {
    await render({ source: "health" }, false, training => { training.draft!.lifts = []; });
    spike();
    expect(readTraining().draft?.lifts).toEqual([]);
    expect(button(/^Undo$/)).toBeUndefined();
  });

  it("keeps the last source visible but inert during collapse and reverses on a second tap", async () => {
    await render({ source: "health" }, true);
    const toggle = document.querySelector('[aria-label="Heart rate"] [role="switch"]')!;
    const connect = button(/Connect Apple Health/);
    const panel = connect?.closest(".mike-inline-reveal");
    expect(panel).toBeTruthy();
    await click(toggle);
    expect(readTraining().settings.heartRate).toBeUndefined();
    expect(connect?.isConnected).toBe(true);
    expect(connect?.closest('[aria-hidden="true"][inert]')).toBeTruthy();
    await click(toggle);
    expect(button(/Connect Apple Health/)?.closest(".mike-inline-reveal")).toBe(panel);
    expect(panel?.getAttribute("data-state")).toBe("open");
    expect(panel?.hasAttribute("inert")).toBe(false);
  });

  it("switches sources, deduplicates scan results and releases the shared connection when disabled", async () => {
    await render(undefined, true);
    const toggle = document.querySelector('[aria-label="Heart rate"] [role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await click(toggle);
    expect(health.requestHeartRateAccess).not.toHaveBeenCalled();
    await click(button(/Connect Apple Health/));
    expect(health.requestHeartRateAccess).toHaveBeenCalledOnce();
    await click(button(/^Bluetooth wearable/));
    expect(health.stopHeartRate).toHaveBeenCalled();
    expect(health.count("heartRate")).toBe(0);
    await click(button(/Scan for wearables/));
    expect(strap.scan).toHaveBeenCalledOnce();
    act(() => {
      strap.emit("status", {state: "scanning"});
      strap.emit("device", {id: "id1", name: "Chest strap"});
      strap.emit("device", {id: "id1", name: "Chest strap"});
    });
    expect(document.querySelectorAll(".tr-hr-device")).toHaveLength(1);
    await click(button(/Chest strap/));
    expect(strap.connect).toHaveBeenCalledOnce();
    expect(strap.connect).toHaveBeenCalledWith({id: "id1"});
    act(() => strap.emit("status", { state: "connected", id: "id1", name: "Chest strap" }));
    expect(readTraining().settings.heartRate).toEqual({ source: "strap", strapId: "id1" });
    expect(localStorage.getItem(COACH_STORAGE_KEY)).not.toContain("Chest strap");
    await click(button(/^Disconnect$/));
    expect(strap.disconnect).toHaveBeenCalledOnce();
    expect(readTraining().settings.heartRate?.strapId).toBeUndefined();
    await click(toggle);
    expect(readTraining().settings.heartRate).toBeUndefined();
    expect(strap.count("status")).toBe(0);
    expect(strap.count("device")).toBe(0);
    expect(strap.count("heartRate")).toBe(0);
  });

  it("reports a missing bridge and leaves manual logging available", async () => {
    vi.stubGlobal("Capacitor", undefined);
    await render({source: "health"});
    expect(document.querySelector(".tr-header")?.textContent).toContain("unavailable");
    await click(button(/^Complete set 1$/));
    expect(readTraining().draft?.lifts[0].rows[0].done).toBeTruthy();
  });

  it("stops live queries on discard and ignores events after teardown", async () => {
    await render({ source: "health" });
    const old = health.addListener.mock.calls.find(([name]) => name === "heartRate")![1];
    localStorage.removeItem(COACH_STORAGE_KEY);
    await act(async () => { window.dispatchEvent(new Event("mike:training-erased")); });
    expect(health.stopHeartRate).toHaveBeenCalledOnce();
    expect(health.count("heartRate")).toBe(0);
    act(() => old({ t: Date.now(), bpm: 95 }));
    expect(readTraining().draft).toBeUndefined();
  });

  it("reports denied Bluetooth access and suppresses stale callbacks after changing source", async () => {
    await render({ source: "strap", strapId: "strap-1" }, true);
    const old = strap.addListener.mock.calls.find(([name]) => name === "heartRate")![1];
    act(() => strap.emit("status", { state: "denied" }));
    expect(document.querySelector(".tr-hr-msg")?.textContent).toContain("Allow Bluetooth");
    await click(button(/^Apple Health$/));
    expect(strap.disconnect).toHaveBeenCalledOnce();
    expect(strap.count("heartRate")).toBe(0);
    act(() => old({ t: Date.now(), bpm: 90 }));
    expect(document.querySelector(".tr-header")?.textContent).toContain("Waiting for heart rate");
    act(() => health.emit("heartRateError", { message: "error" }));
    expect(document.querySelector(".tr-header")?.textContent).toContain("unavailable");
  });

  it("does not accept events from a lost or unrelated strap", async () => {
    await render({ source: "strap", strapId: "id1" });
    act(() => strap.emit("status", { state: "connected", id: "id2" }));
    spike(strap);
    act(() => strap.emit("status", { state: "disconnected" }));
    spike(strap);
    expect(readTraining().draft?.lifts[0].rows.some(r => r.done)).toBe(false);
  });

  it("keeps the development waveform separate and logs each recovery once across rest", async () => {
    vi.useFakeTimers();
    history.replaceState(null, "", "/?mockHeartRate=1");
    await render({ source: "health" });
    await vi.dynamicImportSettled();
    expect(health.startHeartRate).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(85_000); });
    const count = () => readTraining().draft!.lifts[0].rows.filter(r => r.done).length;
    expect(count()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(count()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(130_000); });
    expect(count()).toBe(2);
  });

  it("keeps listening when settings closes over a minimized workout", async () => {
    await render({ source: "strap", strapId: "id1" }, true);
    expect(strap.connect).toHaveBeenCalledOnce();
    act(() => strap.emit("status", { state: "connected", id: "id1", name: "Chest strap" }));
    // The workout holds two (its readings and the silent-strap watch), settings one.
    expect(strap.count("heartRate")).toBe(3);
    await click(document.querySelector(".tr-detail-back"));
    expect(strap.disconnect).not.toHaveBeenCalled();
    expect(strap.count("heartRate")).toBe(2);
    spike(strap);
    await click(document.querySelector(".tr-bubble-main"));
    expect(readTraining().draft?.lifts[0].rows[0].done).toBeTruthy();
  });

  it("rejects readings that share a JS batch with a strap disconnect", async () => {
    await render({ source: "strap", strapId: "id1" });
    act(() => strap.emit("status", { state: "connected", id: "id1" }));
    const now = vi.spyOn(Date, "now");
    const samples = mockHeartRate({ start: Date.now(), sets: 1 });
    const split = completionIndex(samples);
    expect(split).toBeGreaterThan(0);
    const emit = (reading: (typeof samples)[number]) => {
      now.mockReturnValue(reading.t);
      strap.emit("heartRate", reading);
    };
    const logged = () => readTraining().draft?.lifts[0].rows.some(r => r.done) ?? false;
    // Prime the effort up to just before its recovery completes.
    act(() => samples.slice(0, split).forEach(emit));
    expect(logged()).toBe(false);
    // The disconnect and the completing readings land in one JS batch, before
    // React commits the new status.
    act(() => {
      strap.emit("status", { state: "disconnected" });
      samples.slice(split).forEach(emit);
    });
    expect(logged()).toBe(false);
    // The gate reopens once the configured strap reconnects.
    act(() => strap.emit("status", { state: "connected", id: "id1" }));
    const later = mockHeartRate({ start: samples[samples.length - 1].t + 30_000, sets: 1 });
    act(() => later.forEach(emit));
    expect(logged()).toBe(true);
  });

  it("rejects readings that share a JS batch with an unrelated strap status", async () => {
    await render({ source: "strap", strapId: "id1" });
    act(() => strap.emit("status", { state: "connected", id: "id1" }));
    const now = vi.spyOn(Date, "now");
    const samples = mockHeartRate({ start: Date.now(), sets: 1 });
    const split = completionIndex(samples);
    expect(split).toBeGreaterThan(0);
    const emit = (reading: (typeof samples)[number]) => {
      now.mockReturnValue(reading.t);
      strap.emit("heartRate", reading);
    };
    const logged = () => readTraining().draft?.lifts[0].rows.some(r => r.done) ?? false;
    act(() => samples.slice(0, split).forEach(emit));
    expect(logged()).toBe(false);
    // Another strap reports connected in the same batch as the completing readings.
    act(() => {
      strap.emit("status", { state: "connected", id: "id2" });
      samples.slice(split).forEach(emit);
    });
    expect(logged()).toBe(false);
  });

  it("suppresses a stale getStatus answer that arrives after newer status events", async () => {
    let resolveStatus!: (status: { state: string; id?: string }) => void;
    strap.getStatus.mockImplementation(() => new Promise<{ state: string; id?: string }>(resolve => { resolveStatus = resolve; }));
    await render({ source: "strap", strapId: "id1" });
    act(() => strap.emit("status", { state: "connected", id: "id1" }));
    act(() => strap.emit("status", { state: "disconnected" }));
    await act(async () => { resolveStatus({ state: "connected", id: "id1" }); });
    spike(strap);
    expect(readTraining().draft?.lifts[0].rows.some(r => r.done)).toBe(false);
  });

  it("updates a discovered strap's name in memory only", async () => {
    await render({ source: "strap" }, true);
    await click(button(/Scan for wearables/));
    act(() => {
      strap.emit("device", { id: "id1", name: "Chest strap" });
      strap.emit("device", { id: "id1", name: "Renamed strap" });
    });
    const devices = document.querySelectorAll(".tr-hr-device");
    expect(devices).toHaveLength(1);
    expect(devices[0].textContent).toContain("Renamed strap");
    expect(localStorage.getItem(COACH_STORAGE_KEY)).not.toContain("Renamed strap");
  });

  it("ignores a permission answer that arrives after the source changed", async () => {
    let resolveRequest!: () => void;
    health.requestHeartRateAccess.mockImplementation(() => new Promise<void>(resolve => { resolveRequest = resolve; }));
    await render({ source: "health" }, true);
    await click(button(/Connect Apple Health/));
    await click(button(/^Bluetooth wearable/));
    await click(button(/^Apple Health$/));
    expect(button(/Connect Apple Health/)).toBeTruthy();
    await act(async () => { resolveRequest(); });
    expect(button(/Connect Apple Health/)).toBeTruthy();
  });

  it("does not interpret a completed permission request as a live reading", async () => {
    health.heartRateStatus.mockResolvedValue({ needsRequest: false });
    await render({ source: "health" }, true);
    expect(button(/Connect Apple Health/)).toBeUndefined();
    expect(document.querySelector(".tr-hr-msg")?.textContent).toContain("check Mike’s heart rate access");
    expect(document.querySelector(".tr-header")?.textContent).toContain("Waiting for heart rate");
  });

  it("logs every set on exact 90 s rests with the done and rest backdated to the detection", async () => {
    health.latestRestingHeartRate.mockResolvedValue({});
    await render({ source: "health" });
    const start = Date.now();
    const samples = wave(start, [
      [20, 60, 60], [10, 60, 130], [20, 130, 130], [10, 130, 70], [14, 70, 70],
      [71, 70, 62],
      [10, 62, 130], [20, 130, 130], [10, 130, 70], [14, 70, 70],
    ]);
    // One act per sample, like real time: each commit lands before the next reading.
    const now = vi.spyOn(Date, "now");
    const confirmed: number[] = [];
    let seen = 0;
    for (const sample of samples) {
      now.mockReturnValue(sample.t);
      await act(async () => { health.emit("heartRate", sample); });
      const count = readTraining().draft?.lifts[0].rows.filter(r => r.done).length ?? 0;
      while (seen < count) { confirmed.push(sample.t); seen += 1; }
    }
    now.mockRestore();
    expect(confirmed).toHaveLength(2);
    const { lifts, timer } = readTraining().draft!;
    const [first, second] = lifts[0].rows;
    expect(first.autoLogged).toBe(true);
    expect(second.autoLogged).toBe(true);
    // Backdated: each done is when the recovery began, not the confirming sample.
    expect(Date.parse(first.done!)).toBeLessThan(confirmed[0]);
    expect(Date.parse(second.done!)).toBeLessThan(confirmed[1]);
    expect(Date.parse(second.done!)).toBeGreaterThan(Date.parse(first.done!));
    // The rest is backdated to the same moment as its set.
    expect(timer).toEqual({ id: second.id, seconds: 90, endAt: Date.parse(second.done!) + 90_000 });
  });

  it("an effort during a rest ends the rest and logs the set", async () => {
    health.latestRestingHeartRate.mockResolvedValue({});
    await render({ source: "health" });
    const start = Date.now();
    const now = vi.spyOn(Date, "now");
    const emit = async (sample: { t: number; bpm: number }) => {
      now.mockReturnValue(sample.t);
      await act(async () => { health.emit("heartRate", sample); });
    };
    for (const sample of wave(start, [[20, 60, 60], [10, 60, 130], [20, 130, 130], [10, 130, 70], [14, 70, 70]])) await emit(sample);
    const afterFirst = readTraining().draft!;
    const first = afterFirst.lifts[0].rows[0];
    expect(first.done).toBeTruthy();
    const restEnd = afterFirst.timer!.endAt;
    expect(restEnd).toBe(Date.parse(first.done!) + 90_000);
    // A new effort rises during the rest: it ends the rest early and logs itself.
    let clearedAt = 0;
    let loggedAt = 0;
    for (const sample of wave(start + 74_000, [[26, 70, 62], [10, 62, 130], [20, 130, 130], [10, 130, 70], [14, 70, 70]])) {
      await emit(sample);
      const draft = readTraining().draft!;
      if (!clearedAt && !draft.timer) clearedAt = sample.t;
      if (!loggedAt && draft.lifts[0].rows[1].done) loggedAt = sample.t;
    }
    now.mockRestore();
    expect(clearedAt).toBeGreaterThan(0);
    expect(loggedAt).toBeGreaterThan(clearedAt);
    const { lifts, timer } = readTraining().draft!;
    const second = lifts[0].rows[1];
    expect(second.autoLogged).toBe(true);
    // Backdated before the rest would have ended on its own.
    expect(Date.parse(second.done!)).toBeLessThan(restEnd);
    expect(timer).toEqual({ id: second.id, seconds: 90, endAt: Date.parse(second.done!) + 90_000 });
  });

  it("a rest ending mid-effort does not cancel the effort", async () => {
    health.latestRestingHeartRate.mockResolvedValue({});
    await render({ source: "health" });
    const start = Date.now();
    const now = vi.spyOn(Date, "now");
    const emit = async (sample: { t: number; bpm: number }) => {
      now.mockReturnValue(sample.t);
      await act(async () => { health.emit("heartRate", sample); });
    };
    for (const sample of wave(start, [[20, 60, 60], [10, 60, 130], [20, 130, 130], [10, 130, 70], [14, 70, 70]])) await emit(sample);
    expect(readTraining().draft!.timer).toBeTruthy();
    // The next rise straddles the rest end: the effort is under way when the
    // logger's clock runs the rest out and clears the timer.
    for (const sample of wave(start + 74_000, [[56, 70, 62], [10, 62, 130]])) await emit(sample);
    now.mockReturnValue(start + 140_000);
    await act(async () => {
      health.emit("heartRate", { t: start + 140_000, bpm: 130 });
      health.emit("heartRate", { t: start + 142_000, bpm: 130 });
    });
    // Let the logger's 200 ms clock tick past the rest end so it clears the timer.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(readTraining().draft!.timer).toBeUndefined();
    for (const sample of wave(start + 144_000, [[16, 130, 130], [10, 130, 70], [14, 70, 70]])) await emit(sample);
    now.mockRestore();
    const { lifts, timer } = readTraining().draft!;
    const second = lifts[0].rows[1];
    expect(second.done).toBeTruthy();
    expect(second.autoLogged).toBe(true);
    expect(timer).toEqual({ id: second.id, seconds: 90, endAt: Date.parse(second.done!) + 90_000 });
  });
});
