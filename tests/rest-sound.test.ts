// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as sfx from "../src/lib/sfx";
import { playRestCue } from "../src/lib/train/restSound";

function installNative() {
  const playRestChime = vi.fn(() => Promise.resolve());
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    Plugins: { MikeWorkout: { playRestChime } },
  };
  return playRestChime;
}

afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
});

describe("rest timer sound routing", () => {
  it("rings the ding through the native player on iOS, keeping only the web haptics", () => {
    const play = installNative();
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true);
    expect(play).toHaveBeenCalledTimes(1);
    expect(cue).toHaveBeenCalledWith("restBell", { force: true, sound: false });
  });

  it("uses the web ding when there is no native player", () => {
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true);
    expect(cue).toHaveBeenCalledWith("restBell", { force: true, sound: true });
  });

  it("stays silent natively when rest timer sound is off", () => {
    const play = installNative();
    vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", false);
    expect(play).not.toHaveBeenCalled();
  });
});
