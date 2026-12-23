import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useMotionSetAssist } from "../src/lib/train/motion/useMotionSetAssist";

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  delete (window as { Capacitor?: unknown }).Capacitor;
});

function render(active: boolean) {
  const result = {} as { current: ReturnType<typeof useMotionSetAssist> };
  function Probe({ on }: { on: boolean }) {
    result.current = useMotionSetAssist(on);
    return null;
  }
  const rerender = (on: boolean) => act(() => root!.render(<Probe on={on} />));
  root = createRoot(document.createElement("div"));
  rerender(active);
  return { result, rerender };
}

function native() {
  let receive: (value: unknown) => void = () => {};
  const remove = vi.fn();
  const plugin = {
    startSetAssist: vi.fn(() => Promise.resolve()),
    stopSetAssist: vi.fn(() => Promise.resolve()),
    addListener: vi.fn((_: string, fn: (value: unknown) => void) => { receive = fn; return { remove }; }),
  };
  (window as { Capacitor?: unknown }).Capacitor = { getPlatform: () => "ios", Plugins: { MikeMotion: plugin } };
  return { plugin, remove, emit: (value: unknown) => act(() => receive(value)) };
}
const event = (kind: string, reps: number, at = Date.now()) => ({ kind, reps, at, confidence: 0.8, source: "apple-watch" });

describe("useMotionSetAssist", () => {
  it("does nothing without the native plugin", () => {
    const { result } = render(true);
    expect(result.current).toMatchObject({ available: false, suggestion: undefined, liveReps: undefined });
  });

  it("offers a finished set once and stops sampling when inactive", async () => {
    const { plugin, remove, emit } = native();
    const { result, rerender } = render(true);
    expect(plugin.startSetAssist).toHaveBeenCalledOnce();
    emit(event("rep", 4));
    expect(result.current.liveReps).toBe(4);
    const end = event("set-end", 8);
    emit(end);
    expect(result.current.suggestion).toMatchObject({ reps: 8, confidence: 0.8 });
    act(() => result.current.dismiss());
    emit(end);
    expect(result.current.suggestion).toBeUndefined();
    rerender(false);
    await act(async () => {});
    expect(plugin.stopSetAssist).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
  });

  it("drops malformed and stale events", () => {
    const { emit } = native();
    const { result } = render(true);
    emit(null);
    emit(event("set-end", 2.5));
    emit({ ...event("set-end", 8), source: "toString" });
    emit(event("set-end", 8, Date.now() - 60_000));
    expect(result.current.suggestion).toBeUndefined();
  });

  it("stays off until activated", () => {
    const { plugin } = native();
    render(false);
    expect(plugin.startSetAssist).not.toHaveBeenCalled();
  });
});
