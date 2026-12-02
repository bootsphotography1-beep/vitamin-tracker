import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { haptic, type HapticKind } from "../src/lib/haptics";

type Plugin = {
  impact: ReturnType<typeof vi.fn>;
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

  it("maps selection to selectionChanged", () => {
    haptic("selection");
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
