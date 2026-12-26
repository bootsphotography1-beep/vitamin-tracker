import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "../src/components/ui/Button";
import { createHapticTicker, haptic, HAPTIC_TICK_MIN_GAP_MS, installGlobalTapHaptics, markHapticFired, type HapticKind } from "../src/lib/haptics";
import { cue, resetSfxForTests } from "../src/lib/sfx";

type Plugin = {
  impact: ReturnType<typeof vi.fn>;
  selectionStart: ReturnType<typeof vi.fn>;
  selectionChanged: ReturnType<typeof vi.fn>;
  notification: ReturnType<typeof vi.fn>;
};

function stubWindow(opts: { plugin?: Plugin | null; reducedMotion?: boolean; matchMediaThrows?: boolean } = {}) {
  const matchMedia = vi.fn(() => {
    if (opts.matchMediaThrows) throw new Error("matchMedia unavailable");
    return { matches: opts.reducedMotion === true };
  });
  const Plugins: Record<string, unknown> = {};
  if (opts.plugin) Plugins.Haptics = opts.plugin;
  vi.stubGlobal("window", {
    matchMedia,
    Capacitor: { getPlatform: () => "ios", Plugins },
  });
}

function makePlugin(): Plugin {
  return {
    impact: vi.fn(() => Promise.resolve()),
    selectionStart: vi.fn(() => Promise.resolve()),
    selectionChanged: vi.fn(() => Promise.resolve()),
    notification: vi.fn(() => Promise.resolve()),
  };
}

describe("haptic()", () => {
  let plugin: Plugin;

  beforeEach(() => {
    plugin = makePlugin();
    stubWindow({ plugin });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps light to impact LIGHT", () => {
    haptic("light");
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    expect(plugin.impact).toHaveBeenCalledWith({ style: "LIGHT" });
    expect(plugin.selectionChanged).not.toHaveBeenCalled();
    expect(plugin.notification).not.toHaveBeenCalled();
  });

  it("maps medium to impact MEDIUM", () => {
    haptic("medium");
    expect(plugin.impact).toHaveBeenCalledWith({ style: "MEDIUM" });
  });

  it("maps selection to selectionStart then selectionChanged", () => {
    const order: string[] = [];
    plugin.selectionStart.mockImplementation(() => {
      order.push("selectionStart");
      return Promise.resolve();
    });
    plugin.selectionChanged.mockImplementation(() => {
      order.push("selectionChanged");
      return Promise.resolve();
    });
    haptic("selection");
    expect(order).toEqual(["selectionStart", "selectionChanged"]);
    expect(plugin.selectionStart).toHaveBeenCalledTimes(1);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
    expect(plugin.notification).not.toHaveBeenCalled();
  });

  it("maps success to notification SUCCESS", () => {
    haptic("success");
    expect(plugin.notification).toHaveBeenCalledWith({ type: "SUCCESS" });
  });

  it("maps warning to notification WARNING", () => {
    haptic("warning");
    expect(plugin.notification).toHaveBeenCalledWith({ type: "WARNING" });
  });

  it("covers all five kinds exactly once each", () => {
    const kinds: HapticKind[] = ["light", "medium", "selection", "success", "warning"];
    kinds.forEach((k) => haptic(k));
    expect(plugin.impact).toHaveBeenCalledTimes(2);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.notification).toHaveBeenCalledTimes(2);
  });

  it("does nothing when prefers-reduced-motion is set", () => {
    stubWindow({ plugin, reducedMotion: true });
    (["light", "medium", "selection", "success", "warning"] as HapticKind[]).forEach((k) => haptic(k));
    expect(plugin.impact).not.toHaveBeenCalled();
    expect(plugin.selectionChanged).not.toHaveBeenCalled();
    expect(plugin.notification).not.toHaveBeenCalled();
  });

  it("still fires when matchMedia is unavailable", () => {
    stubWindow({ plugin, matchMediaThrows: true });
    expect(() => haptic("light")).not.toThrow();
    expect(plugin.impact).toHaveBeenCalledWith({ style: "LIGHT" });
  });

  it("swallows native rejections and synchronous throws", async () => {
    plugin.impact.mockImplementation(() => Promise.reject(new Error("bridge down")));
    plugin.selectionChanged.mockImplementation(() => {
      throw new Error("sync bridge failure");
    });
    expect(() => haptic("light")).not.toThrow();
    expect(() => haptic("selection")).not.toThrow();
    // Let the rejected promise settle; an unhandled rejection would fail the run.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe("haptic() on web / without the plugin", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is a safe no-op when there is no Capacitor global (plain web)", () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const kinds: HapticKind[] = ["light", "medium", "selection", "success", "warning"];
    expect(() => kinds.forEach((k) => haptic(k))).not.toThrow();
  });

  it("is a safe no-op when Capacitor exists but Haptics is not registered", () => {
    stubWindow({ plugin: null });
    expect(() => haptic("success")).not.toThrow();
  });

  it("is a safe no-op when window is undefined (SSR / node)", () => {
    vi.stubGlobal("window", undefined);
    expect(() => haptic("light")).not.toThrow();
  });
});

describe("installGlobalTapHaptics()", () => {
  let plugin: Plugin;
  let uninstall: () => void;
  let clockBase = 1_800_000_000_000;

  /** One tap: pointer-down, then the click that follows it. */
  function tap(target: Element) {
    target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }

  beforeEach(() => {
    vi.useFakeTimers();
    // Each test gets a clock base past any timestamp an earlier test left behind.
    clockBase += 1_000_000;
    vi.setSystemTime(clockBase);
    plugin = makePlugin();
    (window as unknown as { Capacitor?: unknown }).Capacitor = { Plugins: { Haptics: plugin } };
    document.body.innerHTML = "";
    uninstall = installGlobalTapHaptics();
  });

  afterEach(() => {
    uninstall();
    vi.useRealTimers();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    document.body.innerHTML = "";
  });

  it.each([
    ["button", "<button>Go</button>"],
    ["input button", '<input id="t" type="button" value="Go">'],
    ["menu item", '<div role="menuitem">Go</div>'],
    ["role=button element", '<div role="button">Go</div>'],
    ["link", '<a href="#x">Go</a>'],
    ["role=tab", '<div role="tab">Go</div>'],
    ["child inside a button", "<button><span id=\"t\">Go</span></button>"],
  ])("gives one light haptic on a tap of a %s", (_name, html) => {
    document.body.innerHTML = html;
    tap(document.querySelector("#t") ?? document.querySelector("button, [role], a")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    expect(plugin.impact).toHaveBeenCalledWith({ style: "LIGHT" });
  });

  it.each([
    ["plain div", "<div>Go</div>"],
    ["role=link span", '<span role="link">Go</span>'],
    ["text field", '<input type="text">'],
  ])("does not buzz for a tap on a %s", (_name, html) => {
    document.body.innerHTML = html;
    tap(document.querySelector("div, span, input")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("does not double a haptic a component fired in its click handler", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    document.querySelector("#b")!.addEventListener("click", () => haptic("selection"));
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  function pointer(target: Element, type: string, x = 10) {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch", pointerId: 1, isPrimary: true, clientX: x }));
  }

  it("responds during a stationary press and does not repeat on release, click or a delayed sound cue", () => {
    document.body.innerHTML = "<button>Next</button>";
    const button = document.querySelector("button")!;
    button.onclick = () => { haptic("medium"); cue("advance"); };
    pointer(button, "pointerdown");
    vi.advanceTimersByTime(60);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    pointer(button, "pointerup");
    button.click();
    vi.advanceTimersByTime(250);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
  });

  it("waits for a clean tab release and ignores a late scrub across the dock", () => {
    document.body.innerHTML = '<nav data-haptic="release"><button>Today</button></nav>';
    const button = document.querySelector("button")!;
    pointer(button, "pointerdown");
    vi.advanceTimersByTime(150);
    pointer(button, "pointermove", 60);
    pointer(button, "pointerup", 60);
    vi.advanceTimersByTime(50);
    expect(plugin.impact).not.toHaveBeenCalled();
    pointer(button, "pointerdown");
    vi.advanceTimersByTime(150);
    expect(plugin.impact).not.toHaveBeenCalled();
    pointer(button, "pointerup");
    button.click();
    vi.advanceTimersByTime(1);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
  });

  it("does not repeat a quick press when a component responds one frame later", () => {
    document.body.innerHTML = "<button>Go</button>";
    const button = document.querySelector("button")!;
    button.onclick = () => { setTimeout(() => haptic("medium"), 16); };
    pointer(button, "pointerdown");
    pointer(button, "pointerup");
    button.click();
    vi.advanceTimersByTime(60);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
  });

  it("stays silent on Capacitor web even when a Haptics proxy is registered", () => {
    Object.assign(window, { Capacitor: { getPlatform: () => "web", Plugins: { Haptics: plugin } } });
    document.body.innerHTML = "<button>Go</button>";
    const button = document.querySelector("button")!;
    pointer(button, "pointerdown");
    vi.advanceTimersByTime(100);
    button.click();
    vi.advanceTimersByTime(50);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("gives a release-only switch one selection, and preserves a bespoke pointer-down impact", () => {
    document.body.innerHTML = '<button role="switch">Switch</button>';
    const button = document.querySelector("button")!;
    pointer(button, "pointerdown");
    pointer(button, "pointerup");
    vi.advanceTimersByTime(10);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    button.addEventListener("pointerdown", () => haptic("medium"));
    pointer(button, "pointerdown");
    vi.advanceTimersByTime(80);
    pointer(button, "pointerup");
    button.click();
    vi.advanceTimersByTime(50);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    expect(plugin.impact).toHaveBeenCalledWith({ style: "MEDIUM" });
  });

  it.each(["pointermove", "pointercancel", "scroll"])("cancels a press on %s, including a stray click", type => {
    document.body.innerHTML = "<button>Go</button>";
    const button = document.querySelector("button")!;
    pointer(button, "pointerdown");
    pointer(button, type, 40);
    vi.advanceTimersByTime(100);
    pointer(button, "pointerup", 40);
    button.click();
    vi.advanceTimersByTime(60);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it.each([
    '<button disabled><span>Go</span></button>',
    '<button aria-disabled="true"><span>Go</span></button>',
    '<div inert><button><span>Go</span></button></div>',
    '<div role="button"><input type="text"></div>',
    '<div role="switch" aria-disabled="true"><span>Off</span></div>',
  ])("ignores disabled and editing targets in %s", html => {
    document.body.innerHTML = html;
    const target = document.querySelector("span,input")!;
    pointer(target, "pointerdown");
    vi.advanceTimersByTime(60);
    pointer(target, "pointerup");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    vi.advanceTimersByTime(60);
    expect(plugin.impact).not.toHaveBeenCalled();
    expect(plugin.selectionChanged).not.toHaveBeenCalled();
  });

  it("counts a component haptic fired on pointer-down as part of the same tap", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    document.querySelector("#b")!.addEventListener("pointerdown", () => haptic("medium"));
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    expect(plugin.impact).toHaveBeenCalledWith({ style: "MEDIUM" });
  });

  it("stays silent when a sound cue's haptic lands just after the click", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    document.querySelector("#b")!.addEventListener("click", () => {
      setTimeout(() => haptic("selection"), 15);
    });
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("does not let an earlier tap's haptic claim the next, unrelated tap", () => {
    document.body.innerHTML = '<button id="a">A</button><button id="b">B</button>';
    document.querySelector("#a")!.addEventListener("click", () => haptic("selection"));
    tap(document.querySelector("#a")!);
    vi.advanceTimersByTime(100);
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
  });

  it("gives each of two quick plain taps its own buzz (the global buzz does not claim the next tap)", () => {
    document.body.innerHTML = '<button id="a">A</button><button id="b">B</button>';
    tap(document.querySelector("#a")!);
    vi.advanceTimersByTime(20);
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).toHaveBeenCalledTimes(2);
    expect(plugin.impact).toHaveBeenNthCalledWith(1, { style: "LIGHT" });
    expect(plugin.impact).toHaveBeenNthCalledWith(2, { style: "LIGHT" });
  });

  it("treats a keyboard click within 80 ms of a haptic as the same tap", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    haptic("selection");
    vi.advanceTimersByTime(20);
    document.querySelector("#b")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    vi.advanceTimersByTime(40);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("still buzzes a keyboard click once the earlier haptic is stale", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    haptic("selection");
    vi.advanceTimersByTime(200);
    document.querySelector("#b")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    vi.advanceTimersByTime(40);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
  });

  it("honours data-haptic=\"off\" on the control and on an ancestor", () => {
    document.body.innerHTML =
      '<button id="own" data-haptic="off">Own</button>' +
      '<div data-haptic="off"><button id="inner">Inner</button></div>';
    tap(document.querySelector("#own")!);
    vi.advanceTimersByTime(40);
    tap(document.querySelector("#inner")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("honours data-haptic=\"off\" on the element the person actually tapped, inside the control", () => {
    document.body.innerHTML = '<button id="b"><span id="t" data-haptic="off">Go</span></button>';
    tap(document.querySelector("#t")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("a Button with hapticKind={false} renders data-haptic=\"off\", and its tap stays silent", () => {
    const quiet = renderToStaticMarkup(createElement(Button, { hapticKind: false }, "Quiet"));
    expect(quiet).toContain('data-haptic="off"');
    document.body.innerHTML = quiet;
    tap(document.querySelector("button")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("a Button without an explicit hapticKind keeps the global tap buzz (no opt-out attribute)", () => {
    const secondary = renderToStaticMarkup(createElement(Button, { variant: "secondary" }, "Plain"));
    expect(secondary).not.toContain("data-haptic");
    document.body.innerHTML = secondary;
    tap(document.querySelector("button")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
  });

  it("a haptic marked at tap time suppresses the global buzz even when it lands later", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    document.querySelector("#b")!.addEventListener("click", () => {
      markHapticFired();
      setTimeout(() => haptic("selection"), 100);
    });
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("a sound cue whose haptic is delayed gives exactly one haptic on its tap", () => {
    // `advance` fires its light haptic 120 ms after the cue; the global buzz checks at 40 ms.
    resetSfxForTests();
    document.body.innerHTML = '<button id="b">Next</button>';
    document.querySelector("#b")!.addEventListener("click", () => cue("advance"));
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    expect(plugin.impact).toHaveBeenCalledWith({ style: "LIGHT" });
  });

  it("stays silent under prefers-reduced-motion", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    const spy = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    try {
      tap(document.querySelector("#b")!);
      vi.advanceTimersByTime(40);
      expect(plugin.impact).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    ["MikeSelect option (button role=option)", '<button id="t" type="button" role="option">Daily</button>'],
    ["MikeMultiSelect option (button role=option)", '<button id="t" type="button" role="option" aria-selected="true">Fiber</button>'],
    ["role=option div", '<div id="t" role="option">Daily</div>'],
    ["role=menuitemradio", '<div id="t" role="menuitemradio">Grams</div>'],
    ["role=radio segment", '<div id="t" role="radio">Week</div>'],
    ["role=switch", '<button id="t" role="switch">Remind</button>'],
    ["native checkbox", '<input id="t" type="checkbox">'],
    ["native radio", '<input id="t" type="radio" name="g">'],
  ])("gives one selection tick (and no light buzz) on a tap of a %s", (_name, html) => {
    document.body.innerHTML = html;
    tap(document.querySelector("#t")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("gives one selection tick when the tap lands on a child inside an option", () => {
    document.body.innerHTML = '<button role="option"><span><b id="t">Daily</b></span></button>';
    tap(document.querySelector("#t")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("gives one selection tick for a label tap that forwards a second click to its checkbox", () => {
    document.body.innerHTML = '<label id="l">Remind me <input id="c" type="checkbox"></label>';
    // One tap on the label: the label's click, and the click the browser forwards to the input it labels.
    const input = document.querySelector("#c")!;
    const forwarded = vi.fn();
    input.addEventListener("click", forwarded);
    tap(document.querySelector("#l")!);
    vi.advanceTimersByTime(40);
    expect(forwarded).toHaveBeenCalledTimes(1);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("does not double a selection a choice's own click handler already fired", () => {
    document.body.innerHTML = '<button id="b" role="option">Daily</button>';
    document.querySelector("#b")!.addEventListener("click", () => haptic("selection"));
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("stays silent on a choice marked data-haptic=\"off\"", () => {
    document.body.innerHTML = '<div data-haptic="off"><button id="t" role="option">Quiet</button></div>';
    tap(document.querySelector("#t")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).not.toHaveBeenCalled();
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("gives a native <select> change one selection tick", () => {
    document.body.innerHTML = '<select id="s"><option>Daily</option><option>Weekly</option></select>';
    const select = document.querySelector("#s")!;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("gives no haptic for opening a native <select> (the click), only for its change", () => {
    document.body.innerHTML = '<select id="s"><option>Daily</option></select>';
    tap(document.querySelector("#s")!);
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).not.toHaveBeenCalled();
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("a native <select> change with a component haptic in its change handler gives one tick", () => {
    document.body.innerHTML = '<select id="s"><option>Daily</option><option>Weekly</option></select>';
    document.querySelector("#s")!.addEventListener("change", () => haptic("selection"));
    document.querySelector("#s")!.dispatchEvent(new Event("change", { bubbles: true }));
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("stays silent on a native <select> change inside data-haptic=\"off\"", () => {
    document.body.innerHTML = '<div data-haptic="off"><select id="s"><option>Daily</option></select></div>';
    document.querySelector("#s")!.dispatchEvent(new Event("change", { bubbles: true }));
    vi.advanceTimersByTime(40);
    expect(plugin.selectionChanged).not.toHaveBeenCalled();
  });

  it("is idempotent and stops after uninstall", () => {
    document.body.innerHTML = '<button id="b">Go</button>';
    const again = installGlobalTapHaptics();
    expect(again).toBe(uninstall);
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    uninstall();
    tap(document.querySelector("#b")!);
    vi.advanceTimersByTime(40);
    expect(plugin.impact).toHaveBeenCalledTimes(1);
    // Re-install so the afterEach uninstall has a live target.
    uninstall = installGlobalTapHaptics();
  });
});

describe("createHapticTicker()", () => {
  let plugin: Plugin;
  let clockBase = 1_900_000_000_000;

  beforeEach(() => {
    vi.useFakeTimers();
    clockBase += 1_000_000;
    vi.setSystemTime(clockBase);
    plugin = makePlugin();
    stubWindow({ plugin });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fires the first tick at once, as a selection tick by default", () => {
    const ticker = createHapticTicker();
    expect(ticker.tick()).toBe(true);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("rate-limits ticks to one per gap, then fires again", () => {
    const ticker = createHapticTicker();
    expect(ticker.tick()).toBe(true);
    // Inside the gap: nothing, however many moves the gesture reports.
    vi.advanceTimersByTime(HAPTIC_TICK_MIN_GAP_MS - 1);
    expect(ticker.tick()).toBe(false);
    expect(ticker.tick()).toBe(false);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    // At the gap: the next move ticks.
    vi.advanceTimersByTime(1);
    expect(ticker.tick()).toBe(true);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(2);
  });

  it("takes a custom kind and gap", () => {
    const ticker = createHapticTicker(100);
    expect(ticker.tick("light")).toBe(true);
    expect(plugin.impact).toHaveBeenCalledWith({ style: "LIGHT" });
    vi.advanceTimersByTime(99);
    expect(ticker.tick("light")).toBe(false);
    vi.advanceTimersByTime(1);
    expect(ticker.tick("light")).toBe(true);
    expect(plugin.impact).toHaveBeenCalledTimes(2);
  });

  it("reset() lets the next gesture's first move tick at once", () => {
    const ticker = createHapticTicker();
    expect(ticker.tick()).toBe(true);
    ticker.reset();
    expect(ticker.tick()).toBe(true);
    expect(plugin.selectionChanged).toHaveBeenCalledTimes(2);
  });

  it("fires nothing under prefers-reduced-motion", () => {
    vi.unstubAllGlobals();
    stubWindow({ plugin, reducedMotion: true });
    const ticker = createHapticTicker();
    expect(ticker.tick()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(ticker.tick()).toBe(false);
    expect(plugin.selectionChanged).not.toHaveBeenCalled();
    expect(plugin.impact).not.toHaveBeenCalled();
  });

  it("is a safe no-op without the plugin", () => {
    vi.unstubAllGlobals();
    stubWindow({ plugin: null });
    const ticker = createHapticTicker();
    expect(() => ticker.tick()).not.toThrow();
  });
});
