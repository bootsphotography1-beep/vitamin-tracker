import { describe, expect, it } from "vitest";
import { DROPDOWN_SPRING, SELECTION_SPRING, springCss } from "../src/lib/spring";

function values(easing: string): number[] {
  const inner = easing.slice("linear(".length, -1);
  return inner.split(",").map((p) => parseFloat(p.trim().split(" ")[0]));
}

describe("springCss", () => {
  it("emits a CSS linear() easing that starts at 0 and settles at exactly 1", () => {
    const { easing } = springCss(0.35, 0.85);
    expect(easing.startsWith("linear(")).toBe(true);
    expect(easing.endsWith(")")).toBe(true);
    const v = values(easing);
    expect(v[0]).toBe(0);
    expect(v[v.length - 1]).toBe(1);
    expect(easing.trim().endsWith("100.00%)")).toBe(true);
  });

  it.each([
    ["dropdown", DROPDOWN_SPRING],
    ["selection", SELECTION_SPRING],
  ])("the %s preset (damping < 1) overshoots 1 slightly", (_name, { response, dampingFraction }) => {
    const peak = Math.max(...values(springCss(response, dampingFraction).easing));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThan(1.25);
  });

  it("an overdamped-ish spring (damping 1) does not overshoot noticeably", () => {
    const peak = Math.max(...values(springCss(0.35, 1).easing));
    expect(peak).toBeLessThan(1.01);
  });

  it("reports a sane duration, longer for a slower response", () => {
    const fast = springCss(0.3, 0.8).durationMs;
    const slow = springCss(0.6, 0.8).durationMs;
    expect(fast).toBeGreaterThan(100);
    expect(fast).toBeLessThan(3000);
    expect(slow).toBeGreaterThan(fast);
  });

  it("caches by response and damping", () => {
    expect(springCss(0.35, 0.85)).toBe(springCss(0.35, 0.85));
    expect(springCss(0.35, 0.85)).not.toBe(springCss(0.3, 0.8));
  });
});
