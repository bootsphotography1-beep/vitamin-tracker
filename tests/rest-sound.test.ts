// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as sfx from "../src/lib/sfx";
import { playRestCue, previewRestTone, restVolume } from "../src/lib/train/restSound";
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
  it("leaves a hidden iOS deadline to the notification without a web fallback", () => {
    const play = installNative();
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    try {
      playRestCue("bell", true, "warm-gong", 100, Date.now());
      expect(play).not.toHaveBeenCalled();
      expect(cue).toHaveBeenCalledWith("restBell", expect.objectContaining({ sound: false }));
    } finally {
      Reflect.deleteProperty(document, "hidden");
    }
  });

  it("rings the ding through the native player on iOS, keeping only the web haptics", () => {
    const play = installNative();
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true);
    expect(play).toHaveBeenCalledTimes(1);
    expect(cue).toHaveBeenCalledWith("restBell", { force: true, sound: false, gain: 1, file: "rest-chime.mp3" });
  });

  it("falls back to the selected web file once on a native rejection without repeating haptics", async () => {
    const play = installNative();
    play.mockRejectedValueOnce(new Error("CHIME_FAILED"));
    const fallback = vi.spyOn(sfx, "previewSfx").mockImplementation(() => {});
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true, "crisp-ping", 50, Date.now());
    await Promise.resolve();
    expect(fallback.mock.calls).toEqual([["rest-crisp-ping.mp3", 0.25]]);
    expect(cue).toHaveBeenCalledTimes(1);
  });

  it("falls back synchronously if the native method is missing or throws", () => {
    const play = installNative();
    play.mockImplementationOnce(() => { throw new Error("bridge unavailable"); });
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true, "glass-tone", 100, Date.now());
    expect(cue).toHaveBeenCalledWith("restBell", expect.objectContaining({ sound: true, file: "rest-glass-tone.mp3" }));
  });

  it("uses the web ding when there is no native player", () => {
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    playRestCue("bell", true);
    expect(cue).toHaveBeenCalledWith("restBell", { force: true, sound: true, gain: 1, file: "rest-chime.mp3" });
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
    expect(cue).toHaveBeenLastCalledWith("restBell", { force: true, sound: true, gain: 1, file: `${file}.mp3` });
    const play = installNative();
    playRestCue("bell", true, id);
    expect(play).toHaveBeenCalledWith({ tone: id, volume: 1 });
    expect(cue).toHaveBeenLastCalledWith("restBell", { force: true, sound: false, gain: 1, file: `${file}.mp3` });
  });

  it("previews every tap, natively on iOS and with the web player elsewhere", () => {
    const preview = vi.spyOn(sfx, "previewSfx").mockImplementation(() => {});
    previewRestTone("crisp-ping");
    previewRestTone("glass-tone");
    expect(preview.mock.calls).toEqual([["rest-crisp-ping.mp3", 1], ["rest-glass-tone.mp3", 1]]);
    const play = installNative();
    previewRestTone("crisp-ping");
    previewRestTone("glass-tone");
    expect(play.mock.calls).toEqual([[{ tone: "crisp-ping", volume: 1 }], [{ tone: "glass-tone", volume: 1 }]]);
    expect(preview).toHaveBeenCalledTimes(2);
  });
});

describe("rest timer volume", () => {
  it("is full unless a sensible one was saved", () => {
    expect([undefined, NaN, "50" as never, 140, -5, 0, 35].map(restVolume)).toEqual([100, 100, 100, 100, 0, 0, 35]);
  });

  it("sets the chime, the ticks and the previews, on iOS and on the web", () => {
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    const preview = vi.spyOn(sfx, "previewSfx").mockImplementation(() => {});
    playRestCue("tick", true, "warm-gong", 50);
    expect(cue).toHaveBeenLastCalledWith("restTick", { force: true, sound: true, gain: 0.25 });
    playRestCue("bell", true, "warm-gong", 50);
    expect(cue).toHaveBeenLastCalledWith("restBell", { force: true, sound: true, gain: 0.25, file: "rest-warm-gong.mp3" });
    previewRestTone("warm-gong", 50);
    expect(preview).toHaveBeenLastCalledWith("rest-warm-gong.mp3", 0.25);
    const play = installNative();
    playRestCue("bell", true, "warm-gong", 50);
    previewRestTone("warm-gong", 50);
    expect(play.mock.calls).toEqual([[{ tone: "warm-gong", volume: 0.25 }], [{ tone: "warm-gong", volume: 0.25 }]]);
  });

  it("at zero plays nothing, so music isn't lowered, and keeps the haptics", () => {
    const play = installNative();
    const cue = vi.spyOn(sfx, "cue").mockImplementation(() => {});
    const preview = vi.spyOn(sfx, "previewSfx").mockImplementation(() => {});
    playRestCue("bell", true, "warm-gong", 0);
    previewRestTone("warm-gong", 0);
    expect(play).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(cue.mock.calls).toEqual([["restBell", { force: true, sound: false, gain: 0, file: "rest-warm-gong.mp3" }]]);
  });
});
