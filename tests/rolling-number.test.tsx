import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatRolling, RollingNumber } from "../src/components/RollingNumber";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => void) | undefined;
let reduced = false;

function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return { host, rerender: (next: React.ReactNode) => act(() => root.render(next)) };
}

beforeEach(() => {
  reduced = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  }));
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});

const digits = (host: HTMLElement) =>
  Array.from(host.querySelectorAll<HTMLElement>(".bm-roll-col")).map((col) => col.style.getPropertyValue("--bm-d"));

describe("RollingNumber", () => {
  it("formats numbers with thousands separators", () => {
    expect(formatRolling(1240)).toBe("1,240");
    expect(formatRolling(810.4)).toBe("810");
    expect(formatRolling(0)).toBe("0");
  });

  it("renders the final value as its only text (digit columns carry no text)", () => {
    const { host } = mount(<RollingNumber value={1240} data-testid="n" />);
    const root = host.querySelector('[data-testid="n"]') as HTMLElement;
    expect(root.textContent).toBe("1,240");
    expect(root.querySelector(".ms-sr-only")?.textContent).toBe("1,240");
    expect(root.querySelectorAll(".bm-roll-col")).toHaveLength(4);
    expect(root.querySelectorAll(".bm-roll-sep")).toHaveLength(1);
  });

  it("hides the digit columns from screen readers", () => {
    const { host } = mount(<RollingNumber value="63" />);
    const cols = host.querySelector(".bm-roll-cols") as HTMLElement;
    expect(cols.getAttribute("aria-hidden")).toBe("true");
    expect(cols.textContent).toBe("");
  });

  it("passes a pre-formatted string and the em dash through untouched", () => {
    const { host } = mount(<RollingNumber value="—" />);
    expect(host.textContent).toBe("—");
    expect(host.querySelectorAll(".bm-roll-col")).toHaveLength(0);
    const { host: nullHost } = mount(<RollingNumber value={null} />);
    expect(nullHost.textContent).toBe("—");
  });

  it("starts each digit column at 0, then rolls to its digit with a per-column stagger index", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
    try {
      const { host } = mount(<RollingNumber value="1,240" />);
      expect(host.querySelector(".bm-roll")?.getAttribute("data-settled")).toBe("false");
      expect(digits(host)).toEqual(["0", "0", "0", "0"]);
      act(() => { vi.advanceTimersByTime(100); });
      expect(host.querySelector(".bm-roll")?.getAttribute("data-settled")).toBe("true");
      expect(digits(host)).toEqual(["1", "2", "4", "0"]);
      const stagger = Array.from(host.querySelectorAll<HTMLElement>(".bm-roll-col")).map((col) => col.style.getPropertyValue("--bm-n"));
      // Indexed from the right: the ones digit is column 0.
      expect(stagger).toEqual(["4", "2", "1", "0"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves the existing columns to the new digits when the value changes", () => {
    reduced = true;
    const { host, rerender } = mount(<RollingNumber value="810" />);
    expect(digits(host)).toEqual(["8", "1", "0"]);
    rerender(<RollingNumber value="120" />);
    expect(digits(host)).toEqual(["1", "2", "0"]);
    expect(host.textContent).toBe("120");
  });

  it("under Reduce Motion shows the final digits on the very first render", () => {
    reduced = true;
    const { host } = mount(<RollingNumber value="2,050" />);
    expect(host.querySelector(".bm-roll")?.getAttribute("data-settled")).toBe("true");
    expect(digits(host)).toEqual(["2", "0", "5", "0"]);
  });
});
