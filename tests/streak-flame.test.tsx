import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildFlameKeyframes,
  FLAME_FLICKER_CYCLES_MS,
  FLAME_POP_MS,
  FLAME_REDUCED_FADE_MS,
  FLAME_START_DELAY_MS,
  StreakFlame,
} from "../src/components/StreakFlame";
import { StreakCommitmentModal } from "../src/components/StreakCommitmentModal";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Call { target: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> }
let calls: Call[] = [];
let root: Root | undefined;
let host: HTMLElement | undefined;

function setReduced(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

function mount(node: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

beforeEach(() => {
  calls = [];
  Element.prototype.animate = function animate(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const cancel = vi.fn();
    calls.push({ target: this, keyframes, options, cancel });
    return { cancel } as unknown as Animation;
  } as unknown as typeof Element.prototype.animate;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = undefined;
  delete (Element.prototype as { animate?: unknown }).animate;
});

describe("streak flame", () => {
  it("renders the flame and glow and animates only transform and opacity", () => {
    setReduced(false);
    mount(<StreakFlame />);
    expect(document.querySelector('[data-testid="streak-flame"]')?.getAttribute("data-motion")).toBe("full");
    expect(document.querySelector(".mike-streak-commit-flame")).not.toBeNull();
    expect(document.querySelector(".mike-streak-commit-glow")).not.toBeNull();
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      for (const key of call.keyframes) {
        expect(Object.keys(key).filter((k) => !["offset", "easing", "transform", "opacity"].includes(k))).toEqual([]);
      }
      expect(call.options.delay).toBe(FLAME_START_DELAY_MS);
    }
  });

  it("pops with a spring overshoot, then flickers three irregular cycles and rests", () => {
    const { flame, glow, durationMs } = buildFlameKeyframes();
    const scales = flame.map((k) => Number(/scale\(([\d.]+)/.exec(String(k.transform))![1]));
    expect(scales[0]).toBeCloseTo(0.4, 2);
    const peak = Math.max(...scales.slice(0, 27));
    expect(peak).toBeGreaterThan(1.08);
    expect(peak).toBeLessThan(1.16);
    expect(durationMs).toBe(FLAME_POP_MS + FLAME_FLICKER_CYCLES_MS.reduce((a, b) => a + b, 0));
    expect(FLAME_FLICKER_CYCLES_MS).toEqual([850, 1000, 850]);
    // Three flicker peaks, ending at rest (scale 1, glow 0.25).
    expect(flame.filter((k) => String(k.transform).startsWith("scale(0.97, 1.06)"))).toHaveLength(3);
    expect(flame[flame.length - 1].transform).toBe("scale(1, 1) rotate(0deg)");
    expect(glow[glow.length - 1].opacity).toBe(0.25);
    expect(Math.max(...glow.map((k) => Number(k.opacity)))).toBeCloseTo(0.6, 5);
  });

  it("reduced motion: a 200 ms opacity fade only, no scale, rotate or flicker", () => {
    setReduced(true);
    mount(<StreakFlame />);
    expect(document.querySelector('[data-testid="streak-flame"]')?.getAttribute("data-motion")).toBe("reduced");
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.options.duration).toBe(FLAME_REDUCED_FADE_MS);
      expect(call.keyframes).toHaveLength(2);
      for (const key of call.keyframes) expect(Object.keys(key)).toEqual(["opacity"]);
    }
  });

  it("cancels its animations when the sheet closes", () => {
    setReduced(false);
    mount(<StreakCommitmentModal open days={1} meals={1} strip={[]} onClose={() => undefined} />);
    expect(document.querySelector('[data-testid="streak-flame"]')).not.toBeNull();
    const started = [...calls];
    expect(started).toHaveLength(2);
    act(() => root!.render(<StreakCommitmentModal open={false} days={1} strip={[]} onClose={() => undefined} />));
    for (const call of started) expect(call.cancel).toHaveBeenCalled();
    expect(document.querySelector('[data-testid="streak-flame"]')).toBeNull();
  });
});
