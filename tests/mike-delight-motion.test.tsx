import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MikeElectricAura } from "../src/components/motion/MikeElectricAura";
import { MikeGemsBurst } from "../src/components/motion/MikeGemsBurst";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const unmount: Array<() => void> = [];

function mount(content: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(content));
  unmount.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

afterEach(() => {
  unmount.splice(0).forEach((dispose) => dispose());
  vi.restoreAllMocks();
});

describe("Mike reward motion", () => {
  it("renders the decorative bolts and an orbit only for a lit streak", () => {
    const host = mount(
      <>
        <button type="button">Start<MikeElectricAura variant="button" /></button>
        <MikeElectricAura variant="ring" active={false} />
        <MikeElectricAura variant="ring" active />
      </>,
    );
    expect(host.querySelector(".mike-aura--button")?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelectorAll(".mike-aura-bolt").length).toBeGreaterThanOrEqual(2);
    expect(host.querySelector(".mike-aura-sweep")).not.toBeNull();
    expect(host.querySelectorAll(".mike-aura-ring")).toHaveLength(1);
    expect(host.querySelector(".mike-aura-ring")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("shows all nine crystals and the actual count immediately in reduced motion", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
      media,
      matches: media === "(prefers-reduced-motion: reduce)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList));
    const animate = vi.spyOn(window, "requestAnimationFrame");
    const host = mount(<MikeGemsBurst progress={0.5} count={2} countLabel="meals logged" progressLabel="Meal slots logged" />);
    expect(host.querySelectorAll(".mike-gem-art")).toHaveLength(9);
    expect(host.querySelectorAll(".mike-gem-art polygon")).toHaveLength(36);
    expect(host.querySelectorAll(".mike-gems-node")).toHaveLength(3);
    expect(host.querySelectorAll(".mike-gems-node.is-reached")).toHaveLength(1);
    expect(host.querySelector("[role='progressbar']")?.getAttribute("aria-label")).toBe("Meal slots logged");
    expect(host.querySelector("[role='progressbar']")?.getAttribute("aria-valuenow")).toBe("50");
    expect(host.querySelector(".mike-gems-count-value")?.textContent).toBe("2");
    expect(animate).not.toHaveBeenCalled();
  });

  it("renders a completed milestone track in the compact first-meal reward", () => {
    const host = mount(<MikeGemsBurst variant="compact" progress={1} progressLabel="First meal complete" />);
    expect(host.querySelectorAll(".mike-gems--compact .mike-gem-art")).toHaveLength(9);
    expect(host.querySelectorAll(".mike-gems-node.is-reached")).toHaveLength(3);
    expect(host.querySelector("[role='progressbar']")?.getAttribute("aria-valuenow")).toBe("100");
  });

  it("rolls the visible count to the real value and stops scheduling frames", () => {
    let tick: FrameRequestCallback | undefined;
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      tick = callback;
      return 1;
    });
    const host = mount(<MikeGemsBurst progress={0.75} count={3} countLabel="meals logged" />);
    const counter = host.querySelector(".mike-gems-count-value");
    expect(counter?.textContent).toBe("0");
    act(() => tick?.(0));
    act(() => tick?.(100));
    expect(counter?.textContent).toBe("1");
    act(() => tick?.(700));
    expect(counter?.textContent).toBe("3");
    // The roll takes its full 820 ms, so one more frame is scheduled.
    act(() => tick?.(820));
    expect(counter?.textContent).toBe("3");
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("defines reduced-motion overrides and uses the Mike palette for reward effects", () => {
    const styles = readFileSync(resolve("src/styles/mike-delight-motion.css"), "utf8");
    expect(styles).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*animation:\s*none/);
    expect(styles).not.toMatch(/#(?:7c3aed|8b5cf6|a855f7|c084fc)\b|:\s*(?:purple|violet|indigo|fuchsia)\s*[;}]/i);
    expect(styles).not.toMatch(/transition:\s*(?:all|width|height|margin|box-shadow)\s/i);
    expect(styles).toMatch(/\.mike-aura-host\s*\{[^}]*isolation:\s*isolate/);
    expect(styles).toMatch(/\.mike-aura\s*\{[^}]*z-index:\s*-1/);
    const peakMatch = styles.match(/--mike-aura-sweep-peak:\s*rgb\((\d+)\s+(\d+)\s+(\d+)\s*\/\s*(\d+(?:\.\d+)?)%\)/);
    expect(peakMatch).not.toBeNull();
    if (peakMatch) {
      const [, r, g, b, pct] = peakMatch.map(Number);
      const alpha = pct / 100;
      const blend = (bg: number, fg: number) => bg * (1 - alpha) + fg * alpha;
      const toLinear = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      // Light-mode primary CTA is #ffffff on #0369a1
      const lum =
        0.2126 * toLinear(blend(3, r)) +
        0.7152 * toLinear(blend(105, g)) +
        0.0722 * toLinear(blend(161, b));
      const contrast = 1.05 / (lum + 0.05);
      expect(contrast).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps every reward animation on the slower, calmer timings", () => {
    const styles = readFileSync(resolve("src/styles/mike-delight-motion.css"), "utf8");

    // The electric aura: crackle, sweep and orbit.
    expect(styles).toMatch(/\.mike-aura-bolt\s*\{[^}]*animation:\s*mike-aura-crackle 1\.75s/);
    expect(styles).toMatch(/\.mike-aura-sweep\s*\{[^}]*animation:\s*mike-aura-sweep 1\.95s/);
    expect(styles).toMatch(/\.mike-aura-orbiter\s*\{[^}]*animation:\s*mike-aura-orbit 5\.6s/);

    // The pile, the track and the glint on top of it.
    expect(styles).toMatch(/\.mike-gem\s*\{[^}]*animation:\s*mike-gem-drop 740ms/);
    expect(styles).toMatch(/\.mike-gems-track-fill\s*\{[^}]*animation:\s*mike-gems-fill 940ms/);
    expect(styles).toMatch(/\.mike-gems-track-sheen\s*\{[^}]*animation:\s*mike-gems-sheen 1\.95s/);
    expect(styles).toMatch(/\.mike-gems-glint\s*\{[^}]*animation:\s*mike-gems-glint 3\.6s/);

    // The nine crystals still cascade, on the slower drop.
    const host = mount(<MikeGemsBurst progress={0.5} count={2} countLabel="meals logged" />);
    const delays = Array.from(host.querySelectorAll<HTMLElement>(".mike-gem")).map((gem) =>
      gem.style.getPropertyValue("--mike-gem-delay"),
    );
    expect(delays).toEqual(["0ms", "92ms", "185ms", "277ms", "370ms", "462ms", "555ms", "647ms", "740ms"]);
  });
});
