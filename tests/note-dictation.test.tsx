import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as nativeSpeech from "../src/lib/nativeSpeech";
import { SpeechCaptureError } from "../src/lib/nativeSpeech";
import { NoteDictation } from "../src/components/train/NoteDictation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: React.ReactNode) {
  act(() => mounted?.root.unmount());
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function flush(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setup(overrides?: {
  text?: string;
  disabled?: boolean;
}) {
  const onText = vi.fn();
  const onListening = vi.fn();
  const onError = vi.fn();
  const text = overrides?.text ?? "";
  const disabled = overrides?.disabled ?? false;

  function Harness() {
    const [value, setValue] = React.useState(text);
    return createElement(NoteDictation, {
      text: value,
      onText: (v: string) => { setValue(v); onText(v); },
      onListening,
      onError,
      disabled,
    });
  }

  const host = mount(createElement(Harness));
  return { host, onText, onListening, onError };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

describe("NoteDictation", () => {
  it("renders a mic button with Dictate aria-label and note-dictation class", () => {
    const { host } = setup();
    const btn = host.querySelector("button.note-dictation")!;
    expect(btn).not.toBeNull();
    expect(btn.getAttribute("aria-label")).toBe("Dictate");
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.querySelector("svg")).not.toBeNull();
  });

  it("is disabled when the disabled prop is true", () => {
    const { host } = setup({ disabled: true });
    const btn = host.querySelector("button.note-dictation")!;
    expect(btn.hasAttribute("disabled")).toBe(true);
  });

  it("starts dictation on click, flips to Stop dictation with check icon, and notifies listening", async () => {
    const stop = vi.fn().mockResolvedValue("");
    const cancel = vi.fn().mockResolvedValue(undefined);
    const capture = vi.spyOn(nativeSpeech, "startSpeechCapture").mockResolvedValue({
      source: "native",
      stop,
      cancel,
    });

    const { host, onListening } = setup();
    const btn = host.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    expect(capture).toHaveBeenCalledOnce();
    expect(capture.mock.calls[0][0]).toMatchObject({ requireOnDevice: true });
    expect(onListening).toHaveBeenCalledWith(true);
    expect(btn.getAttribute("aria-label")).toBe("Stop dictation");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
  });

  it("appends partial dictation to existing text with a space delimiter", async () => {
    let partialHandler: ((text: string) => void) | undefined;
    const stop = vi.fn().mockResolvedValue("");
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockImplementation(async (handlers) => {
      partialHandler = handlers.onPartial;
      return { source: "native", stop, cancel };
    });

    const { host, onText } = setup({ text: "Breakfast" });
    const btn = host.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    act(() => partialHandler?.("eggs and toast"));
    expect(onText).toHaveBeenCalledWith("Breakfast eggs and toast");
  });

  it("appends dictation without delimiter when note is empty", async () => {
    let partialHandler: ((text: string) => void) | undefined;
    const stop = vi.fn().mockResolvedValue("");
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockImplementation(async (handlers) => {
      partialHandler = handlers.onPartial;
      return { source: "native", stop, cancel };
    });

    const { onText } = setup({ text: "" });
    const btn = document.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    act(() => partialHandler?.("oatmeal"));
    expect(onText).toHaveBeenCalledWith("oatmeal");
  });

  it("caps the combined note at 500 characters", async () => {
    let partialHandler: ((text: string) => void) | undefined;
    const stop = vi.fn().mockResolvedValue("");
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockImplementation(async (handlers) => {
      partialHandler = handlers.onPartial;
      return { source: "native", stop, cancel };
    });

    const longBase = "a".repeat(495);
    const { onText } = setup({ text: longBase });
    const btn = document.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    act(() => partialHandler?.("hello world"));
    const called = onText.mock.calls[0][0] as string;
    expect(called.length).toBeLessThanOrEqual(500);
    expect(called.startsWith(longBase)).toBe(true);
  });

  it("stops dictation on second click, appends final text, and notifies not listening", async () => {
    const stop = vi.fn().mockResolvedValue("grilled chicken");
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockResolvedValue({
      source: "native",
      stop,
      cancel,
    });

    const { host, onText, onListening } = setup({ text: "Lunch" });
    const btn = host.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();
    expect(onListening).toHaveBeenCalledWith(true);

    await act(async () => click(btn));
    await flush();

    expect(stop).toHaveBeenCalledOnce();
    expect(onListening).toHaveBeenCalledWith(false);
    expect(onText).toHaveBeenCalledWith("Lunch grilled chicken");
    expect(btn.getAttribute("aria-label")).toBe("Dictate");
  });

  it("reports permission errors via onError and resets listening state", async () => {
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockRejectedValue(
      new SpeechCaptureError("permission_denied", "Microphone or speech permission is off. Allow it in iOS Settings to talk to Mike, or type what you ate."),
    );

    const { host, onError, onListening } = setup();
    const btn = host.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0][0]).toContain("permission");
    expect(onListening).toHaveBeenCalledWith(false);
    expect(btn.getAttribute("aria-label")).toBe("Dictate");
  });

  it("reports unavailable errors via onError", async () => {
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockRejectedValue(
      new SpeechCaptureError("unavailable", "Dictation unavailable."),
    );

    const { onError, onListening } = setup();
    const btn = document.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    expect(onError).toHaveBeenCalledWith("Dictation unavailable.");
    expect(onListening).toHaveBeenCalledWith(false);
  });

  it("forwards speech capture onError messages and stops listening", async () => {
    let errorHandler: ((message: string) => void) | undefined;
    const stop = vi.fn().mockResolvedValue("");
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockImplementation(async (handlers) => {
      errorHandler = handlers.onError;
      return { source: "native", stop, cancel };
    });

    const { host, onError, onListening } = setup();
    const btn = host.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();
    expect(onListening).toHaveBeenCalledWith(true);

    act(() => errorHandler?.("Mike couldn’t catch that — try again or type it."));

    expect(onError).toHaveBeenCalledWith("Mike couldn’t catch that — try again or type it.");
    expect(onListening).toHaveBeenCalledWith(false);
    expect(btn.getAttribute("aria-label")).toBe("Dictate");
  });

  it("cancels the session on unmount", async () => {
    const stop = vi.fn().mockResolvedValue("");
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockResolvedValue({
      source: "native",
      stop,
      cancel,
    });

    const { host } = setup();
    const btn = host.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    act(() => mounted?.root.unmount());
    mounted = undefined;

    expect(cancel).toHaveBeenCalledOnce();
  });

  it("handles stop clicked while start is still pending (race)", async () => {
    let resolveCapture: ((session: nativeSpeech.SpeechCaptureSession) => void) | undefined;
    const cancel = vi.fn().mockResolvedValue(undefined);
    const stop = vi.fn().mockResolvedValue("");
    vi.spyOn(nativeSpeech, "startSpeechCapture").mockImplementation(
      () => new Promise((resolve) => { resolveCapture = resolve; }),
    );

    const { host, onListening } = setup();
    const btn = host.querySelector("button.note-dictation")!;

    // Click to start (pending), then immediately click to stop before it resolves.
    act(() => click(btn));
    act(() => click(btn));

    // Now resolve the capture; the component should cancel it because stop was requested.
    await act(async () => {
      resolveCapture?.({ source: "native", stop, cancel });
    });
    await flush();

    expect(cancel).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    expect(onListening).toHaveBeenLastCalledWith(false);
  });

  it("does not start dictation when disabled", async () => {
    const capture = vi.spyOn(nativeSpeech, "startSpeechCapture");
    const { host, onListening } = setup({ disabled: true });
    const btn = host.querySelector("button.note-dictation")!;

    await act(async () => click(btn));
    await flush();

    expect(capture).not.toHaveBeenCalled();
    expect(onListening).not.toHaveBeenCalled();
  });
});
