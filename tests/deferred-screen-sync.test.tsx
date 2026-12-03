import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { DeferredScreen, deferredScreen } from "../src/components/DeferredScreen";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("deferredScreen", () => {
  it("renders a screen whose code is already loaded in the same commit (no suspended frame)", async () => {
    const Screen = deferredScreen(async () => () => createElement("p", { "data-testid": "screen" }, "Trends"));
    Screen.preload();
    await act(async () => { await tick(); });
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(DeferredScreen, null, createElement(Screen))));
    // Synchronously after the commit: the screen, not the Suspense fallback.
    expect(host.querySelector('[data-testid="screen"]')?.textContent).toBe("Trends");
    act(() => root.unmount());
  });

  it("still suspends once for a screen that has not loaded yet, then shows it", async () => {
    const Screen = deferredScreen(async () => () => createElement("p", { "data-testid": "late" }, "Mike"));
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(DeferredScreen, null, createElement(Screen))));
    expect(host.querySelector('[data-testid="late"]')).toBeNull();
    await act(async () => { await tick(); await tick(); });
    expect(host.querySelector('[data-testid="late"]')?.textContent).toBe("Mike");
    act(() => root.unmount());
  });
});
