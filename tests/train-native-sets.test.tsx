// @vitest-environment happy-dom
/**
 * Native strap detection (locked-phone set logging): a strap bridge with
 * setWorkout owns detection, in the foreground and while the phone is locked.
 * JS arms it with a snapshot, reads back the sets it logged and merges them
 * idempotently; the JS detector never runs on this path.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY, type CoachSettings } from "../src/lib/coach/types";
import { acquireStrap, strapConnectionLost, type DetectedSet, type NativeWorkout, type StrapPlugin } from "../src/lib/train/heartRateStream";
import { initialTraining, newLift, newRow, readTraining, type Draft, type Training } from "../src/lib/train/workout";
import { mockHeartRate } from "../src/lib/train/heartRateMock";

function bridge() {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  return {
    addListener: vi.fn((event: string, receive: (data: unknown) => void) => {
      const entries = listeners.get(event) ?? new Set<(data: unknown) => void>();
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
    latestRestingHeartRate: vi.fn(async () => ({})),
    heartRateStatus: vi.fn(async () => ({ needsRequest: false })),
    getStatus: vi.fn(async () => ({ state: "idle" })),
    scan: vi.fn(async () => {}),
    stopScan: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
  };
}

/** The strap bridge with the new optional methods, modelling the native side
 * per the contract: pending sets are dropped only when a snapshot's `merged`
 * acknowledges them; a null workout clears everything persisted. */
function nativeStrap() {
  const base = bridge();
  const strap = {
    ...base,
    getStatus: vi.fn(async () => ({ state: "connected", id: "strap-1" })),
    setKeepAwake: vi.fn(async (_: { on: boolean }) => {}),
    pending: [] as DetectedSet[],
    endedRest: 0,
    setWorkout: vi.fn(async ({ workout }: { workout: NativeWorkout | null }) => {
      if (!workout) { strap.pending = []; strap.endedRest = 0; return; }
      const merged = new Set(workout.merged);
      strap.pending = strap.pending.filter(set => !merged.has(set.id));
    }),
    detectedSets: vi.fn(async () => ({ sets: [...strap.pending], endedRest: strap.endedRest })),
  };
  return strap;
}

let root: Root | undefined;
let host: HTMLElement | undefined;
let health: ReturnType<typeof bridge>;
let strap: ReturnType<typeof nativeStrap>;

/** Two lifts; the squat is active, so its row is the first target. */
function makeDraft(): Draft {
  const bench = newLift("barbell-bench-press");
  bench.rows.push(newRow(60));
  const squat = newLift("barbell-back-squat");
  return { id: "draft-1", name: "Workout", unit: "kg", start: Date.now() - 600_000,
    lifts: [bench, squat], activeLiftId: squat.id };
}

function tree(suspended: boolean) {
  return <PremiumProvider><AppStateProvider><UndoToastProvider>
    <TrainingProvider suspended={suspended}><div /></TrainingProvider>
  </UndoToastProvider></AppStateProvider></PremiumProvider>;
}

async function renderNative(options: { draft?: Draft | null; heartRate?: CoachSettings["heartRate"]; suspended?: boolean; restSound?: boolean } = {}) {
  const training = initialTraining();
  training.settings.heartRate = options.heartRate ?? { source: "strap", strapId: "strap-1" };
  training.settings.restTimerSound = options.restSound ?? false;
  training.draft = options.draft === undefined ? makeDraft() : options.draft ?? undefined;
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root!.render(tree(options.suspended ?? false)); });
  // Let the mount read of detectedSets settle.
  await act(async () => {});
}

/** Re-render the same provider with a different suspended flag, keeping state. */
async function rerender(suspended: boolean) {
  await act(async () => { root!.render(tree(suspended)); });
  await act(async () => {});
}

/** Unmount and remount against the same storage, like a resume after a lock. */
async function remount() {
  await act(async () => { root!.unmount(); });
  host!.remove();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root!.render(tree(false)); });
  await act(async () => {});
}

function stored(): Training {
  return JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!) as Training;
}

async function reseed(update: (training: Training) => void) {
  const training = stored();
  update(training);
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
  await act(async () => { window.dispatchEvent(new Event("mike:training-erased")); });
}

const undoButton = () => document.querySelector<HTMLElement>('[data-testid="undo-toast-action"]');

describe("native strap set logging", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Element.prototype.animate ??= vi.fn(() => ({ cancel() {}, finish() {} })) as never;
    Element.prototype.getAnimations ??= () => [];
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    health = bridge();
    strap = nativeStrap();
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: health, MikeHeartStrap: strap } });
  });
  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    root = undefined;
    host?.remove();
    host = undefined;
    document.body.innerHTML = "";
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("acquireStrap reconnects after a rejected connect and after a drop status while another holder keeps its lease", async () => {
    const plugin = strap as unknown as StrapPlugin;
    strap.connect.mockRejectedValueOnce(new Error("nope"));
    const failed = vi.fn();
    const releaseA = acquireStrap(plugin, "strap-1", failed);
    const releaseB = acquireStrap(plugin, "strap-1", vi.fn());
    expect(strap.connect).toHaveBeenCalledTimes(1);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(failed).toHaveBeenCalled();
    // The lease is dead but the second holder still holds it: the next acquire reconnects.
    const releaseC = acquireStrap(plugin, "strap-1", vi.fn());
    expect(strap.connect).toHaveBeenCalledTimes(2);
    // A drop status marks the shared lease dead; the next acquire reconnects again.
    strapConnectionLost({ state: "disconnected" });
    const releaseD = acquireStrap(plugin, "strap-1", vi.fn());
    expect(strap.connect).toHaveBeenCalledTimes(3);
    // A status naming another device leaves the lease alone.
    strapConnectionLost({ state: "disconnected", id: "other" });
    const releaseE = acquireStrap(plugin, "strap-1", vi.fn());
    expect(strap.connect).toHaveBeenCalledTimes(3);
    // Releases still count on the one shared lease.
    releaseA(); releaseB(); releaseC(); releaseD(); releaseE();
    expect(strap.disconnect).toHaveBeenCalledTimes(1);
  });

  it("arms the native detector with the snapshot in target order and acknowledges merges", async () => {
    const draft = makeDraft();
    await renderNative({ draft });
    const first = strap.setWorkout.mock.calls[0][0].workout as NativeWorkout;
    expect(first).toEqual({
      draftId: draft.id, strapId: "strap-1", start: draft.start,
      targets: [
        { rowId: draft.lifts[1].rows[0].id, rest: 90 },
        { rowId: draft.lifts[0].rows[0].id, rest: 90 },
        { rowId: draft.lifts[0].rows[1].id, rest: 60 },
      ],
      restEnd: 0, restSound: false, merged: [],
    });
    expect(strap.setKeepAwake).toHaveBeenCalledWith({ on: true });
    // A set logged while locked merges onto its row; the next snapshot acknowledges it.
    strap.pending = [{ id: "set-1", draftId: draft.id, rowId: draft.lifts[1].rows[0].id, at: Date.now() - 30_000 }];
    await act(async () => { strap.emit("setsChanged", {}); });
    await act(async () => {});
    expect(readTraining().draft!.mergedSets).toEqual(["set-1"]);
    const acknowledged = strap.setWorkout.mock.calls.at(-1)![0].workout as NativeWorkout;
    expect(acknowledged.merged).toEqual(["set-1"]);
    expect(acknowledged.targets.map(target => target.rowId)).toEqual([
      draft.lifts[0].rows[0].id, draft.lifts[0].rows[1].id,
    ]);
    // The native side dropped the acknowledged set: a repeated read changes nothing.
    const before = stored();
    await act(async () => { strap.emit("setsChanged", {}); });
    await act(async () => {});
    expect(stored()).toEqual(before);
    // The page becoming visible re-sends the snapshot (after reading first).
    const sent = strap.setWorkout.mock.calls.length;
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => {});
    expect(strap.setWorkout.mock.calls.length).toBeGreaterThan(sent);
    expect((strap.setWorkout.mock.calls.at(-1)![0].workout as NativeWorkout).merged).toEqual(["set-1"]);
  });

  it("merges two sets logged while locked once each onto the right rows with the right rest timer", async () => {
    const draft = makeDraft();
    const now = Date.now();
    const squatRow = draft.lifts[1].rows[0];
    const benchRow = draft.lifts[0].rows[0];
    strap.pending = [
      { id: "set-1", draftId: draft.id, rowId: squatRow.id, at: now - 120_000 },
      { id: "set-2", draftId: draft.id, rowId: benchRow.id, at: now - 60_000 },
    ];
    await renderNative({ draft });
    const merged = readTraining().draft!;
    const rows = merged.lifts.flatMap(l => l.rows);
    const first = rows.find(r => r.id === squatRow.id)!;
    const second = rows.find(r => r.id === benchRow.id)!;
    expect(first.done).toBe(new Date(now - 120_000).toISOString());
    expect(second.done).toBe(new Date(now - 60_000).toISOString());
    expect(first.autoLogged).toBe(true);
    expect(second.autoLogged).toBe(true);
    expect(merged.mergedSets).toEqual(["set-1", "set-2"]);
    // The later set's rest replaced the earlier one, backdated to its own at.
    expect(merged.timer).toEqual({ id: benchRow.id, seconds: 90, endAt: now - 60_000 + 90_000 });
    // One toast for both sets; its Undo reverts both, newest first.
    expect(document.body.textContent).toContain("2 sets auto-logged");
    const undo = undoButton();
    expect(undo).toBeTruthy();
    await act(async () => { undo!.click(); });
    const reverted = readTraining().draft!;
    expect(reverted.lifts.flatMap(l => l.rows).every(r => !r.done)).toBe(true);
    expect(reverted.timer).toBeUndefined();
    // Undo never allows a merged set to merge again.
    expect(reverted.mergedSets).toEqual(["set-1", "set-2"]);
  });

  it("ignores a set for a row checked by hand but still acknowledges it", async () => {
    const draft = makeDraft();
    const row = draft.lifts[1].rows[0];
    row.done = new Date(Date.now() - 300_000).toISOString();
    row.weight = "40";
    row.reps = "10";
    strap.pending = [{ id: "set-1", draftId: draft.id, rowId: row.id, at: Date.now() - 60_000 }];
    await renderNative({ draft });
    const merged = readTraining().draft!;
    const kept = merged.lifts[1].rows[0];
    expect(kept.done).toBe(row.done);
    expect(kept.autoLogged).toBeUndefined();
    expect(kept.weight).toBe("40");
    expect(merged.mergedSets).toEqual(["set-1"]);
    expect(undoButton()).toBeNull();
  });

  it("merge is idempotent across repeated reads, remounts and undo", async () => {
    const draft = makeDraft();
    const row = draft.lifts[1].rows[0];
    const redeliver = () => {
      strap.pending = [{ id: "set-1", draftId: draft.id, rowId: row.id, at: Date.now() - 60_000 }];
    };
    redeliver();
    await renderNative({ draft });
    const done = readTraining().draft!.lifts[1].rows[0].done;
    expect(done).toBeTruthy();
    expect(readTraining().draft!.mergedSets).toEqual(["set-1"]);
    // Repeated reads of a redelivered set never apply it twice.
    redeliver();
    await act(async () => { strap.emit("setsChanged", {}); });
    await act(async () => { strap.emit("setsChanged", {}); });
    await act(async () => {});
    expect(readTraining().draft!.lifts[1].rows[0].done).toBe(done);
    expect(readTraining().draft!.mergedSets).toEqual(["set-1"]);
    // Undo reverts the row; the stored id still blocks the redelivered set.
    const undo = undoButton();
    expect(undo).toBeTruthy();
    await act(async () => { undo!.click(); });
    expect(readTraining().draft!.lifts[1].rows[0].done).toBeUndefined();
    redeliver();
    await act(async () => { strap.emit("setsChanged", {}); });
    await act(async () => {});
    expect(readTraining().draft!.lifts[1].rows[0].done).toBeUndefined();
    // A remount reads the stored mergedSets and still never re-applies it.
    redeliver();
    await remount();
    expect(readTraining().draft!.lifts[1].rows[0].done).toBeUndefined();
    expect(readTraining().draft!.mergedSets).toEqual(["set-1"]);
  });

  it("expires the number on sample time, contact loss and disconnect", async () => {
    vi.useFakeTimers();
    await renderNative();
    const meter = () => document.querySelector(".tr-live-bpm");
    const display = () => meter()?.textContent;
    const notice = () => document.querySelector(".tr-hr-status")?.textContent;
    const announcement = () => document.querySelector('.tr-header > .sr-only[role="status"]')?.textContent;
    expect(display()).toBe("––");
    expect(notice()).toBe("Waiting for heart rate");
    expect(meter()?.getAttribute("aria-label")).toBe("Waiting for heart rate");
    act(() => strap.emit("heartRate", { t: Date.now(), bpm: 121 }));
    expect(display()).toBe("121");
    expect(meter()?.getAttribute("data-live")).toBe("true");
    expect(meter()?.getAttribute("aria-label")).toBe("121 beats per minute");
    expect(announcement()).toBe("Heart rate live");
    act(() => vi.advanceTimersByTime(15_000));
    expect(display()).toBe("––");
    expect(notice()).toBe("Waiting for heart rate");
    expect(announcement()).toBe("");
    act(() => strap.emit("heartRate", { t: Date.now() - 14_000, bpm: 126 }));
    expect(display()).toBe("126");
    act(() => vi.advanceTimersByTime(1_000));
    expect(display()).toBe("––");
    act(() => strap.emit("heartRate", { t: Date.now(), bpm: 116 }));
    act(() => strap.emit("contactLost", {}));
    expect(display()).toBe("––");
    expect(notice()).toBe("Waiting for heart rate");
    act(() => vi.advanceTimersByTime(1_000));
    act(() => strap.emit("heartRate", { t: Date.now(), bpm: 114 }));
    expect(display()).toBe("114");
    act(() => strap.emit("status", { state: "disconnected" }));
    expect(display()).toBe("––");
    expect(notice()).toBe("Wearable disconnected. Check the fit and reconnect.");
    expect(meter()?.getAttribute("aria-label")).toBe("Wearable disconnected. Check the fit and reconnect.");
    act(() => strap.emit("heartRate", { t: Date.now() + 1, bpm: 110 }));
    expect(display()).toBe("––");
    expect(announcement()).toBe("");
  });

  it("never logs from heartRate events on the native path and announces live without a visible status line", async () => {
    const draft = makeDraft();
    await renderNative({ draft });
    const bubble = document.querySelector<HTMLElement>(".tr-bubble-main");
    expect(bubble).toBeTruthy();
    await act(async () => { bubble!.click(); });
    const header = document.querySelector(".tr-header");
    expect(header?.textContent).toContain("Waiting for heart rate");
    expect(header?.querySelector(".tr-hr-status")?.textContent).toBe("Waiting for heart rate");
    const now = vi.spyOn(Date, "now");
    const samples = mockHeartRate({ start: Date.now(), sets: 1 });
    await act(async () => {
      for (const sample of samples) {
        now.mockReturnValue(sample.t);
        strap.emit("heartRate", sample);
      }
    });
    now.mockRestore();
    expect(header?.querySelector(".tr-live-bpm")?.getAttribute("data-live")).toBe("true");
    expect(header?.querySelector(".tr-live-bpm")?.getAttribute("aria-label")).toMatch(/^\d+ beats per minute$/);
    expect(header?.querySelector('.sr-only[role="status"]')?.textContent).toBe("Heart rate live");
    // Happy-dom has no transitionend, so the old row uses the 400 ms presence fallback.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    // Once it exits, live has no permanent third line.
    expect(header?.querySelector(".tr-hr-status")).toBeNull();
    const merged = readTraining().draft!;
    expect(merged.lifts.flatMap(l => l.rows).some(r => r.done)).toBe(false);
    expect(merged.mergedSets).toBeUndefined();
    expect(undoButton()).toBeNull();
  });

  it("sends null when the draft is discarded, but not while suspended over a stored draft", async () => {
    const draft = makeDraft();
    await renderNative({ draft });
    const nulls = () => strap.setWorkout.mock.calls.filter(([arg]) => arg.workout === null).length;
    expect(strap.setWorkout).toHaveBeenCalled();
    expect(nulls()).toBe(0);
    // Suspended over the stored draft: disarming would erase sets logged while locked.
    await rerender(true);
    expect(nulls()).toBe(0);
    await rerender(false);
    expect(nulls()).toBe(0);
    // Discard: the stored draft is gone, so the detector is disarmed.
    localStorage.removeItem(COACH_STORAGE_KEY);
    await act(async () => { window.dispatchEvent(new Event("mike:training-erased")); });
    await act(async () => {});
    expect(nulls()).toBe(1);
  });

  it("does not revive a rest that started and was ended early while locked", async () => {
    const draft = makeDraft();
    const at = Date.now() - 40_000;
    strap.pending = [{ id: "set-1", draftId: draft.id, rowId: draft.lifts[1].rows[0].id, at }];
    strap.endedRest = at + 90_000;
    await renderNative({ draft });
    expect(readTraining().draft!.lifts[1].rows[0].done).toBe(new Date(at).toISOString());
    expect(readTraining().draft!.timer).toBeUndefined();
  });

  it("disarms a workout native kept across a relaunch when its draft is gone", async () => {
    await renderNative({ draft: null });
    expect(strap.setWorkout.mock.calls).toEqual([[{ workout: null }]]);
  });

  it("keeps the screen awake from workout start until discard", async () => {
    await renderNative({ heartRate: { source: "health" } });
    expect(strap.setKeepAwake).toHaveBeenCalledTimes(1);
    expect(strap.setKeepAwake).toHaveBeenLastCalledWith({ on: true });
    await reseed(training => { delete training.draft; });
    await act(async () => {});
    expect(strap.setKeepAwake).toHaveBeenCalledTimes(2);
    expect(strap.setKeepAwake).toHaveBeenLastCalledWith({ on: false });
  });

  it("stops keeping the screen awake when the source turns off", async () => {
    await renderNative({ heartRate: { source: "health" } });
    expect(strap.setKeepAwake).toHaveBeenLastCalledWith({ on: true });
    await reseed(training => { training.settings.heartRate = undefined; });
    await act(async () => {});
    expect(strap.setKeepAwake).toHaveBeenCalledTimes(2);
    expect(strap.setKeepAwake).toHaveBeenLastCalledWith({ on: false });
    // The draft is still there, but with no source nothing re-arms it.
    await act(async () => { root!.unmount(); });
    root = undefined;
    expect(strap.setKeepAwake).toHaveBeenCalledTimes(2);
  });

  it("stops keeping the screen awake on unmount", async () => {
    await renderNative({ heartRate: { source: "health" } });
    expect(strap.setKeepAwake).toHaveBeenLastCalledWith({ on: true });
    await act(async () => { root!.unmount(); });
    root = undefined;
    expect(strap.setKeepAwake).toHaveBeenCalledTimes(2);
    expect(strap.setKeepAwake).toHaveBeenLastCalledWith({ on: false });
  });
});
