import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../src/App";
import { AuthProvider } from "../src/state/AuthContext";
import { STORAGE_KEY } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* Scroll chrome B, "Clean header" (src/styles/v7/scroll-chrome.css): the page mask is solid at the top and fades
 * only at the bottom, the rest and scrolled clip-path polygons carry the same number of points so one shape moves
 * into the other on the S-curve, reduced motion switches the transition off, and the dock and + button are solid.
 * Plus the App behaviour that drives it: data-scrolled-under on the page scroller. */

const css = readFileSync(resolve(process.cwd(), "src/styles/v7/scroll-chrome.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function polygonPoints(name: string): string[] {
  const re = new RegExp("--" + name + ":\\s*polygon\\(([\\s\\S]*?)\\);");
  const m = re.exec(css);
  expect(m, `--${name} polygon exists`).not.toBeNull();
  return m![1].split(",").map((p) => p.trim());
}

describe("scroll-chrome.css", () => {
  it("the top of --page-mask is solid: the first stop is opaque #000 and only the last stop is transparent", () => {
    const mask = /--page-mask:\s*([^;]+);/.exec(css)?.[1] ?? "";
    expect(mask).toMatch(/^linear-gradient\(to bottom, #000 calc\(100% - var\(--page-fade-from\)\)/);
    expect(mask).not.toMatch(/rgba\(0,\s*0,\s*0,\s*0\)/);
    expect(mask.match(/transparent/g) ?? []).toHaveLength(1);
    expect(mask).toMatch(/transparent calc\(100% - var\(--page-fade-to\)\)\)$/);
  });

  it("nothing of the page shows under the dock: it is fully faded out by the dock's own middle", () => {
    const px = (name: string) => Number(new RegExp(`--${name}: calc\\((\\d+)px \\+ var\\(--safe-bottom, 0px\\)\\)`).exec(css)?.[1]);
    // The dock stands from 15 to 81 px above the safe area.
    expect(px("page-fade-to")).toBeGreaterThanOrEqual(48);
    expect(px("page-fade-to")).toBeLessThan(81);
    expect(px("page-fade-from")).toBeGreaterThan(81);
    // The last row still scrolls clear of the fade.
    const room = Number(/\.page-content \{ padding-bottom: calc\((\d+)px/.exec(css)?.[1]);
    expect(room).toBeGreaterThan(px("page-fade-from"));
  });

  it("--page-edge and --page-edge-rest exist with the SAME number of points", () => {
    const rest = polygonPoints("page-edge-rest");
    const edge = polygonPoints("page-edge");
    expect(rest.length).toBeGreaterThan(0);
    expect(edge.length).toBe(rest.length);
  });

  it("the clip-path transition runs on cubic-bezier(0.65, 0, 0.35, 1)", () => {
    const block = /\n\.mike-refresh-surface > \.scroll-viewport\s*\{([^}]*)\}/.exec(css)![1];
    expect(block).toMatch(/transition:[^;]*clip-path[^;]*cubic-bezier\(0\.65,\s*0,\s*0\.35,\s*1\)/);
  });

  it("reduced motion switches the transition off", () => {
    expect(css).toMatch(
      /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.mike-refresh-surface > \.scroll-viewport,[^{}]*\{\s*transition:\s*none;?\s*\}/,
    );
  });

  it("the dock and the + button are solid with backdrop-filter none", () => {
    expect(css).toMatch(
      /nav\.bottom-nav\.ms-dock\s*\{[^}]*background-color:\s*var\(--dock-solid[^}]*(?<!-webkit-)backdrop-filter:\s*none/,
    );
    expect(css).toMatch(
      /\.ms-add-button\s*\{[^}]*background-color:\s*var\(--mike-cta\)[^}]*(?<!-webkit-)backdrop-filter:\s*none/,
    );
  });
});

describe("the dock on pages without a tab", () => {
  it("slides away on the S-curve and takes no touches", () => {
    const rule = /\[data-dock-hidden="true"\] \.mike-dock-spring-wrap\s*\{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/visibility:\s*hidden/);
    expect(rule).toMatch(/pointer-events:\s*none/);
    expect(rule).toMatch(/transform 360ms cubic-bezier\(0\.65, 0, 0\.35, 1\)/);
  });
});

describe("App: data-scrolled-under on the page scroller", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    window.localStorage.clear();
  });

  it(".mike-refresh-surface > .scroll-viewport gets data-scrolled-under once scrollTop passes 6, and loses it back at 0", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      }),
    );
    window.localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    // The online food search is not under test: keep it offline and quiet.
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(createElement(AuthProvider, null, createElement(App)));
      });
      const scroller = document.querySelector<HTMLElement>(".mike-refresh-surface > .scroll-viewport")!;
      expect(scroller).not.toBeNull();
      expect(scroller.dataset.scrolledUnder).toBe("false");
      const scrollTo = (top: number) => {
        scroller.scrollTop = top;
        act(() => {
          scroller.dispatchEvent(new Event("scroll"));
        });
      };
      scrollTo(6);
      expect(scroller.dataset.scrolledUnder).toBe("false");
      scrollTo(7);
      expect(scroller.dataset.scrolledUnder).toBe("true");
      scrollTo(0);
      expect(scroller.dataset.scrolledUnder).toBe("false");
    } finally {
      act(() => root.unmount());
      host.remove();
      matchMedia.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
