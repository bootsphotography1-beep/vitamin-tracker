/**
 * Regression, Fin 2026-12-20: turning the barcode scanner's flashlight on froze the camera. The native root cause is
 * in MikeBarcodePlugin.swift (see tests/barcode-scanner-flow.test.tsx); these cover the web scanner's half of the same
 * contract: one torch call at a time, the newest tap wins, a refused switch puts the button back, a closed preview
 * forgets the state, and a torch switch never stops the preview or the decoding loop.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTorchToggle } from "../src/lib/torchToggle";
import { setTorch, startBarcodeCapture } from "../src/lib/barcodeCapture";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe("createTorchToggle", () => {
  it("shows the requested state at once and applies it once", async () => {
    const apply = vi.fn(async () => true);
    const states: boolean[] = [];
    const torch = createTorchToggle(apply, (on) => states.push(on));
    torch.toggle();
    expect(torch.on).toBe(true);
    expect(states).toEqual([true]);
    await flush();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(true);
    expect(torch.on).toBe(true);
  });

  it("never runs two hardware calls at once: taps during a call collapse into the newest state", async () => {
    const calls: Array<{ on: boolean; done: ReturnType<typeof deferred<boolean>> }> = [];
    const apply = vi.fn((on: boolean) => { const done = deferred<boolean>(); calls.push({ on, done }); return done.promise; });
    const torch = createTorchToggle(apply, () => undefined);
    torch.toggle(); // on
    torch.toggle(); // off
    torch.toggle(); // on
    expect(apply).toHaveBeenCalledTimes(1);
    expect(torch.on).toBe(true);
    calls[0].done.resolve(true);
    await flush();
    // The hardware already sits at the newest request (on): nothing else to send.
    expect(apply).toHaveBeenCalledTimes(1);
    torch.toggle(); // off
    torch.toggle(); // on
    torch.toggle(); // off
    expect(apply).toHaveBeenCalledTimes(2);
    expect(calls[1].on).toBe(false);
    calls[1].done.resolve(true);
    await flush();
    expect(apply).toHaveBeenCalledTimes(2);
    expect(torch.on).toBe(false);
  });

  it("follows up with the newest request when it differs from what the hardware reached", async () => {
    const calls: Array<ReturnType<typeof deferred<boolean>>> = [];
    const apply = vi.fn(() => { const done = deferred<boolean>(); calls.push(done); return done.promise; });
    const torch = createTorchToggle(apply, () => undefined);
    torch.toggle(); // on, in flight
    torch.toggle(); // off, queued
    calls[0].resolve(true);
    await flush();
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith(false);
    calls[1].resolve(true);
    await flush();
    expect(torch.on).toBe(false);
  });

  it("puts the button back when the camera refuses", async () => {
    const states: boolean[] = [];
    const torch = createTorchToggle(async () => false, (on) => states.push(on));
    torch.toggle();
    await flush();
    expect(torch.on).toBe(false);
    expect(states).toEqual([true, false]);
  });

  it("treats a thrown switch as refused", async () => {
    const torch = createTorchToggle(async () => { throw new Error("OverconstrainedError"); }, () => undefined);
    torch.toggle();
    await flush();
    expect(torch.on).toBe(false);
  });

  it("forgets everything when the preview closes, and ignores a result that lands afterwards", async () => {
    const done = deferred<boolean>();
    const states: boolean[] = [];
    const apply = vi.fn(() => done.promise);
    const torch = createTorchToggle(apply, (on) => states.push(on));
    torch.toggle();
    torch.reset();
    expect(torch.on).toBe(false);
    done.resolve(false);
    await flush();
    expect(torch.on).toBe(false);
    // The late refusal did not re-render anything after reset.
    expect(states).toEqual([true, false]);
    // A new preview starts clean.
    torch.toggle();
    expect(apply).toHaveBeenCalledTimes(2);
  });
});

describe("web torch never freezes the preview", () => {
  let scheduled: Map<number, () => void>;
  beforeEach(() => {
    scheduled = new Map();
    let next = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = ++next; scheduled.set(id, () => cb(0)); return id; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { scheduled.delete(id); });
  });
  afterEach(() => vi.unstubAllGlobals());
  const pump = () => { const pending = [...scheduled.values()]; scheduled.clear(); pending.forEach((run) => run()); };

  it("setTorch resumes a preview the constraint change paused", async () => {
    const applyConstraints = vi.fn(async () => undefined);
    const play = vi.fn(async () => undefined);
    const video = { paused: true, ended: false, play } as unknown as HTMLVideoElement;
    await expect(setTorch({ applyConstraints } as unknown as MediaStreamTrack, true, video)).resolves.toBe(true);
    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("setTorch reports a refused constraint without touching the preview", async () => {
    const play = vi.fn(async () => undefined);
    const video = { paused: false, ended: false, play } as unknown as HTMLVideoElement;
    const track = { applyConstraints: vi.fn(async () => { throw new Error("OverconstrainedError"); }) } as unknown as MediaStreamTrack;
    await expect(setTorch(track, true, video)).resolves.toBe(false);
    expect(play).not.toHaveBeenCalled();
  });

  it("keeps decoding after a torch switch and wakes a paused preview from the frame loop", async () => {
    const detections: Array<Array<{ rawValue: string; format: string }>> = [[], [], [{ rawValue: "0001234567890", format: "ean_13" }]];
    class Detector {
      static getSupportedFormats = async () => ["ean_13"];
      detect = vi.fn(async () => detections.shift() ?? []);
    }
    vi.stubGlobal("BarcodeDetector", Detector);
    const track = { kind: "video", stop: vi.fn(), applyConstraints: vi.fn(async () => undefined) } as unknown as MediaStreamTrack;
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });
    const play = vi.fn(async () => undefined);
    const video = { srcObject: null, muted: false, playsInline: false, paused: false, ended: false, play } as unknown as HTMLVideoElement & { paused: boolean };
    const onCode = vi.fn();
    await startBarcodeCapture(video, onCode, new AbortController().signal);
    expect(play).toHaveBeenCalledTimes(1);

    pump(); await flush(); // first frame: nothing
    // The flashlight goes on, and this WebView pauses the element while the track reconfigures.
    await setTorch(track, true);
    (video as { paused: boolean }).paused = true;
    pump(); await flush(); // the loop notices and resumes the preview instead of decoding a frozen frame forever
    expect(play).toHaveBeenCalledTimes(2);
    (video as { paused: boolean }).paused = false;
    pump(); await flush();
    expect(onCode).toHaveBeenCalledWith({ digits: "0001234567890", format: "ean13" });
  });
});
