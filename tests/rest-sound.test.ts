// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as sfx from "../src/lib/sfx";
import { playRestCue, previewRestTone } from "../src/lib/train/restSound";
import { REST_TONES } from "../src/lib/train/restTones";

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
    expect(cue).toHaveBeenCalledWith("restBell", { force: true, sound: false, file: "rest-chime.mp3" });
  });

  it("uses the web ding when there is no native player", () => {
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true);
    expect(cue).toHaveBeenCalledWith("restBell", { force: true, sound: true, file: "rest-chime.mp3" });
  });

  it("stays silent natively when rest timer sound is off", () => {
    const play = installNative();
    vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", false);
    expect(play).not.toHaveBeenCalled();
  });

  it.each(REST_TONES)("ends a rest with $label when it was picked, on iOS and on the web", ({ id, file }) => {
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true, id);
    expect(cue).toHaveBeenLastCalledWith("restBell", { force: true, sound: true, file: `${file}.mp3` });
    const play = installNative();
    playRestCue("bell", true, id);
    expect(play).toHaveBeenCalledWith({ tone: id });
    expect(cue).toHaveBeenLastCalledWith("restBell", { force: true, sound: false, file: `${file}.mp3` });
  });

  it("previews every tap, natively on iOS and with the web player elsewhere", () => {
    const preview = vi.spyOn(sfx, "previewSfx").mockImplementation(() => {});
    previewRestTone("crisp-ping");
    previewRestTone("glass-tone");
    expect(preview.mock.calls).toEqual([["rest-crisp-ping.mp3"], ["rest-glass-tone.mp3"]]);
    const play = installNative();
    previewRestTone("crisp-ping");
    previewRestTone("glass-tone");
    expect(play.mock.calls).toEqual([[{ tone: "crisp-ping" }], [{ tone: "glass-tone" }]]);
    expect(preview).toHaveBeenCalledTimes(2);
  });
});
