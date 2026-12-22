/* OrbitRing and macroArcs: the flat rings on the food search rows, the food detail and its targets.
 * Expectations are written from the product rules, not from what the code happens to return:
 *
 *  F. macroArcs: always 3 arcs keyed protein, carbs, fat; shares follow 4/4/9 kcal per gram; arcs never
 *     overlap and never exceed the circle; a single macro has no gap; nulls and zeros give length 0 and
 *     no NaN.
 *  G. OrbitRing: aria-hidden, one circle per arc, clamps lengths over 1 and NaN, hides zero-length arcs
 *     (opacity 0), renders its centre content.
 */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { macroArcs, OrbitRing, type OrbitArc, type OrbitTrack } from "../src/components/orbit/OrbitRing";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function render(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.host.remove();
  mounted = undefined;
});

function renderRing(arcs: OrbitArc[], children?: ReactNode, track = false): HTMLElement {
  const rings: OrbitTrack[] = [{ width: 8, track, arcs }];
  return render(createElement(OrbitRing, { size: 100, rings }, children));
}

const arcCircles = (host: HTMLElement) => Array.from(host.querySelectorAll<SVGCircleElement>("circle.orb-arc"));

describe("macroArcs (rule F)", () => {
  it("always returns three arcs keyed protein, carbs, fat", () => {
    expect(macroArcs(10, 20, 5).map((arc) => arc.key)).toEqual(["protein", "carbs", "fat"]);
    expect(macroArcs(null, null, null).map((arc) => arc.key)).toEqual(["protein", "carbs", "fat"]);
    expect(macroArcs(undefined, 0, undefined).map((arc) => arc.key)).toEqual(["protein", "carbs", "fat"]);
  });

  it("shares follow 4/4/9 kcal per gram", () => {
    // 10 g protein, 20 g carbs, 5 g fat -> 40, 80 and 45 kcal of 165 total. Gap 0 so lengths are the shares.
    const [protein, carbs, fat] = macroArcs(10, 20, 5, 0);
    expect(protein.length).toBeCloseTo(40 / 165, 10);
    expect(carbs.length).toBeCloseTo(80 / 165, 10);
    expect(fat.length).toBeCloseTo(45 / 165, 10);
    expect(protein.from).toBeCloseTo(0, 10);
    expect(carbs.from).toBeCloseTo(40 / 165, 10);
    expect(fat.from).toBeCloseTo(120 / 165, 10);
  });

  it("arcs never overlap and never exceed the circle", () => {
    const all = [macroArcs(10, 20, 5), macroArcs(33, 33, 33), macroArcs(0.5, 100, 0.25), macroArcs(0.001, 100, 100)];
    for (const arcs of all) {
      let end = 0;
      for (const arc of arcs) {
        expect(arc.from).toBeGreaterThanOrEqual(0);
        expect(arc.from).toBeGreaterThanOrEqual(end - 1e-9);
        expect(arc.from + arc.length).toBeLessThanOrEqual(1 + 1e-9);
        end = Math.max(end, arc.from + arc.length);
      }
    }
  });

  it("a single macro fills the circle with no gap", () => {
    const [protein, carbs, fat] = macroArcs(10, null, null);
    expect(protein).toMatchObject({ key: "protein", from: 0, length: 1 });
    expect(carbs.length).toBe(0);
    expect(fat.length).toBe(0);
    const fatOnly = macroArcs(null, 0, 5);
    expect(fatOnly[2]).toMatchObject({ key: "fat", from: 0, length: 1 });
  });

  it("nulls and zeros give length 0 and never NaN", () => {
    for (const arcs of [macroArcs(null, undefined, 0), macroArcs(0, 0, 0), macroArcs(null, null, null)]) {
      expect(arcs).toHaveLength(3);
      for (const arc of arcs) {
        expect(arc.length).toBe(0);
        expect(Number.isFinite(arc.from)).toBe(true);
        expect(Number.isFinite(arc.length)).toBe(true);
      }
    }
  });
});

describe("OrbitRing (rule G)", () => {
  it("is aria-hidden and draws one circle per arc, plus the quiet track circle", () => {
    const host = renderRing(
      [
        { key: "protein", from: 0, length: 0.5, color: "var(--orb-protein)" },
        { key: "carbs", from: 0.5, length: 0.25, color: "var(--orb-carbs)" },
      ],
      undefined,
      true,
    );
    expect(host.querySelector(".orb-ring")?.getAttribute("aria-hidden")).toBe("true");
    expect(arcCircles(host)).toHaveLength(2);
    expect(host.querySelectorAll("circle")).toHaveLength(3);
  });

  it("renders its centre content", () => {
    const host = renderRing([{ key: "protein", from: 0, length: 1, color: "red" }], "190 kcal");
    expect(host.querySelector(".orb-centre")?.textContent).toBe("190 kcal");
  });

  it("clamps arc lengths over 1 and NaN", () => {
    const host = renderRing([
      { key: "over", from: 0, length: 1.5, color: "red" },
      { key: "nan", from: 0, length: Number.NaN, color: "green" },
      { key: "negative", from: 0, length: -0.25, color: "blue" },
    ]);
    const [over, nan, negative] = arcCircles(host);
    expect(over.style.strokeDasharray).toBe("100.00 200");
    expect(nan.style.strokeDasharray).toBe("0.00 200");
    expect(negative.style.strokeDasharray).toBe("0.00 200");
  });

  it("hides zero-length arcs (opacity 0) and shows positive ones", () => {
    const host = renderRing([
      { key: "zero", from: 0, length: 0, color: "red" },
      { key: "tiny", from: 0, length: 0.0001, color: "green" },
      { key: "half", from: 0, length: 0.5, color: "blue" },
    ]);
    const [zero, tiny, half] = arcCircles(host);
    expect(zero.style.opacity).toBe("0");
    expect(tiny.style.opacity).toBe("0");
    expect(half.style.opacity).toBe("1");
  });
});
