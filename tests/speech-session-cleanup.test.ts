import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SpeechCaptureError,
  startSpeechCapture,
} from "../src/lib/nativeSpeech";

/* Session-cleanup contract for unified speech capture. The native plugin is a
 * singleton shared by every session, so a session that ends — or fails to
 * start — must not leave listeners or native calls behind that could touch a
 * later session. The web path must likewise go silent once a session is
 * stopped or cancelled, however late the engine's events arrive. */

type NativeEventData = { text?: string; isFinal?: boolean; code?: string; message?: string };
type NativeHandler = (data: NativeEventData) => void;

interface RegisteredListener {
  event: string;
  handler: NativeHandler;
  removed: boolean;
  remove: ReturnType<typeof vi.fn>;
}

interface NativeOverrides {
  availability?: () => Promise<{
    available?: boolean;
    onDeviceSupported?: boolean;
    speechStatus?: string;
    micStatus?: string;
  }>;
  requestPermission?: () => Promise<{ granted?: boolean; speechStatus?: string; micStatus?: string }>;
  startListening?: () => Promise<{ started?: boolean; onDevice?: boolean }>;
  stopListening?: () => Promise<{ text?: string }>;
  cancelListening?: () => Promise<{ cancelled?: boolean }>;
  addListener?: (event: string, handler: NativeHandler) => { remove: () => void } | Promise<{ remove: () => void }>;
}

function installNativePlugin(overrides: NativeOverrides = {}) {
  const listeners: RegisteredListener[] = [];
  const record = (event: string, handler: NativeHandler) => {
    const entry: RegisteredListener = {
      event,
      handler,
      removed: false,
      remove: vi.fn(() => {
        entry.removed = true;
      }),
    };
    listeners.push(entry);
    return { remove: entry.remove };
  };
  const plugin = {
    availability:
      overrides.availability ??
      (async () => ({
        available: true,
        onDeviceSupported: true,
        speechStatus: "authorized",
        micStatus: "granted",
      })),
    requestPermission: overrides.requestPermission ?? (async () => ({ granted: true })),
    startListening: overrides.startListening ?? (async () => ({ started: true, onDevice: true })),
    stopListening: overrides.stopListening ?? (async () => ({ text: "" })),
    cancelListening: overrides.cancelListening ?? (async () => ({ cancelled: true })),
    addListener: overrides.addListener ?? record,
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = { Plugins: { MikeSpeech: plugin } };
  const emit = (event: string, data: NativeEventData) => {
    for (const entry of listeners) {
      if (entry.event === event && !entry.removed) entry.handler(data);
    }
  };
  return { plugin, listeners, emit };
}

interface FakeResultEvent {
  results: ArrayLike<{ isFinal?: boolean; 0?: { transcript?: string } }>;
}

class FakeRecognition {
  static instances: FakeRecognition[] = [];

  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((event: FakeResultEvent) => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(() => {});
  stop = vi.fn(() => {});
  abort = vi.fn(() => {});

  constructor() {
    FakeRecognition.instances.push(this);
  }
}

function installWebSpeech() {
  const w = window as unknown as {
    Capacitor?: unknown;
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  delete w.Capacitor;
  delete w.webkitSpeechRecognition;
  FakeRecognition.instances = [];
  w.SpeechRecognition = FakeRecognition;
}

function resultEvent(parts: Array<{ transcript: string; isFinal?: boolean }>): FakeResultEvent {
  return {
    results: parts.map((part) => ({ isFinal: part.isFinal, 0: { transcript: part.transcript } })),
  };
}

/** Let every pending microtask run (a macrotask boundary). */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  const w = window as unknown as {
    Capacitor?: unknown;
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  delete w.Capacitor;
  delete w.SpeechRecognition;
  delete w.webkitSpeechRecognition;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("native session cleanup", () => {
  it("rolls back the first listener when the second registration fails", async () => {
    const firstRemove = vi.fn();
    let calls = 0;
    installNativePlugin({
      addListener: (event, handler) => {
        calls += 1;
        if (calls === 2) throw new Error("bridge down");
        return { remove: firstRemove };
      },
    });

    const promise = startSpeechCapture({ onPartial: vi.fn() });
    await expect(promise).rejects.toBeInstanceOf(SpeechCaptureError);
    await expect(promise).rejects.toMatchObject({ code: "failed", message: "bridge down" });
    expect(firstRemove).toHaveBeenCalledTimes(1);
  });

  it("removes both listeners when startListening fails", async () => {
    const { listeners } = installNativePlugin({
      startListening: async () => {
        throw new Error("no mic");
      },
    });

    await expect(startSpeechCapture({})).rejects.toMatchObject({ code: "failed", message: "no mic" });
    expect(listeners).toHaveLength(2);
    for (const entry of listeners) {
      expect(entry.remove).toHaveBeenCalledTimes(1);
      expect(entry.removed).toBe(true);
    }
  });

  it("gates stale callbacks after a final transcript and drops its listeners", async () => {
    const onPartial = vi.fn();
    const onFinal = vi.fn();
    const onError = vi.fn();
    const { listeners, emit } = installNativePlugin();
    const session = await startSpeechCapture({ onPartial, onFinal, onError });

    emit("transcript", { text: "hello", isFinal: true });
    expect(onPartial).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledWith("hello");
    for (const entry of listeners) {
      expect(entry.removed).toBe(true);
    }

    // Simulate the plugin still dispatching the next session's events to the
    // stale handler references.
    const staleTranscript = listeners.find((entry) => entry.event === "transcript")!.handler;
    const staleError = listeners.find((entry) => entry.event === "speechError")!.handler;
    staleTranscript({ text: "next session", isFinal: false });
    staleTranscript({ text: "next session final", isFinal: true });
    staleError({ message: "late error" });
    expect(onPartial).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();

    await session.cancel();
  });

  it("gates stale callbacks after an error event", async () => {
    const onPartial = vi.fn();
    const onError = vi.fn();
    const { listeners, emit } = installNativePlugin();
    const session = await startSpeechCapture({ onPartial, onError });

    emit("speechError", { message: "boom" });
    expect(onError).toHaveBeenCalledWith("boom");
    expect(onError).toHaveBeenCalledTimes(1);

    const staleTranscript = listeners.find((entry) => entry.event === "transcript")!.handler;
    const staleError = listeners.find((entry) => entry.event === "speechError")!.handler;
    staleTranscript({ text: "late", isFinal: false });
    staleError({ message: "later boom" });
    expect(onPartial).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);

    await session.cancel();
  });

  it("keeps a stale session's stop/cancel from tearing down a newer session", async () => {
    const stopListening = vi.fn(async () => ({ text: "" }));
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const { emit } = installNativePlugin({ stopListening, cancelListening });
    const onPartialA = vi.fn();
    const onPartialB = vi.fn();

    const sessionA = await startSpeechCapture({ onPartial: onPartialA });
    emit("transcript", { text: "alpha", isFinal: false });
    const sessionB = await startSpeechCapture({ onPartial: onPartialB });

    // A is stale now that B holds the native capture.
    await sessionA.cancel();
    expect(cancelListening).not.toHaveBeenCalled();
    await expect(sessionA.stop()).resolves.toBe("alpha");
    expect(stopListening).not.toHaveBeenCalled();

    emit("transcript", { text: "bravo", isFinal: false });
    expect(onPartialB).toHaveBeenCalledWith("bravo");
    expect(onPartialA).toHaveBeenCalledTimes(1);

    // B is current: its cancel drives the shared native capture...
    await sessionB.cancel();
    expect(cancelListening).toHaveBeenCalledTimes(1);
    // ...and once B is settled its stop is local-only.
    await expect(sessionB.stop()).resolves.toBe("bravo");
    expect(stopListening).not.toHaveBeenCalled();
  });

  it("cleans up idempotently across repeated stop and cancel", async () => {
    const stopListening = vi.fn(async () => ({ text: "done" }));
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const { listeners } = installNativePlugin({ stopListening, cancelListening });
    const session = await startSpeechCapture({});

    await expect(session.stop()).resolves.toBe("done");
    await session.cancel();
    await expect(session.stop()).resolves.toBe("done");
    await session.cancel();

    expect(stopListening).toHaveBeenCalledTimes(1);
    expect(cancelListening).not.toHaveBeenCalled();
    for (const entry of listeners) {
      expect(entry.remove).toHaveBeenCalledTimes(1);
    }
  });

  it("still returns the final transcript from stop", async () => {
    const onFinal = vi.fn();
    const { emit } = installNativePlugin({ stopListening: async () => ({ text: "" }) });
    const session = await startSpeechCapture({ onFinal });

    emit("transcript", { text: "hel", isFinal: false });
    emit("transcript", { text: "hello", isFinal: true });
    expect(onFinal).toHaveBeenCalledWith("hello");
    // The native stop returns no text, so the latest transcript is used.
    await expect(session.stop()).resolves.toBe("hello");
  });

  it("still prefers the text returned by the native stop", async () => {
    const { emit } = installNativePlugin({ stopListening: async () => ({ text: " hello world " }) });
    const session = await startSpeechCapture({});
    emit("transcript", { text: "hello", isFinal: false });
    await expect(session.stop()).resolves.toBe("hello world");
  });

  it("does not let a delayed permission result start a superseded request last", async () => {
    let resolvePermission!: (value: { granted: boolean }) => void;
    const permissionGap = new Promise<{ granted: boolean }>((resolve) => {
      resolvePermission = resolve;
    });
    let permissionCalls = 0;
    const requestPermission = vi.fn(() => {
      permissionCalls += 1;
      // The first prompt stays open; later ones resolve immediately.
      return permissionCalls === 1 ? permissionGap : Promise.resolve({ granted: true });
    });
    const startListening = vi.fn(async () => ({ started: true, onDevice: true }));
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const { listeners, emit } = installNativePlugin({
      availability: async () => ({
        available: true,
        onDeviceSupported: true,
        speechStatus: "not-determined",
        micStatus: "not-determined",
      }),
      requestPermission,
      startListening,
      cancelListening,
    });
    const onPartialA = vi.fn();
    const onPartialB = vi.fn();

    const promiseA = startSpeechCapture({ onPartial: onPartialA });
    await flush(); // A is now parked on the still-open permission prompt.
    expect(requestPermission).toHaveBeenCalledTimes(1);

    // B starts while A's permission result is pending and finishes first.
    const sessionB = await startSpeechCapture({ onPartial: onPartialB });
    expect(startListening).toHaveBeenCalledTimes(1);

    // A's delayed permission arrives last; it must not start the old request
    // or reclaim the shared capture from B.
    resolvePermission({ granted: true });
    await expect(promiseA).rejects.toMatchObject({ code: "failed" });
    expect(startListening).toHaveBeenCalledTimes(1);
    expect(listeners).toHaveLength(2); // only B's transcript + speechError

    emit("transcript", { text: "bravo", isFinal: false });
    expect(onPartialB).toHaveBeenCalledWith("bravo");
    expect(onPartialA).not.toHaveBeenCalled();

    await sessionB.cancel();
    expect(cancelListening).toHaveBeenCalledTimes(1);
  });

  it("gates a superseded session's listeners when captures overlap", async () => {
    const stopListening = vi.fn(async () => ({ text: "" }));
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const { emit } = installNativePlugin({ stopListening, cancelListening });
    const onPartialA = vi.fn();
    const onFinalA = vi.fn();
    const onErrorA = vi.fn();
    const onPartialB = vi.fn();
    const onFinalB = vi.fn();

    const sessionA = await startSpeechCapture({ onPartial: onPartialA, onFinal: onFinalA, onError: onErrorA });
    emit("transcript", { text: "alpha", isFinal: false });
    expect(onPartialA).toHaveBeenCalledWith("alpha");

    // B takes the shared capture while A never stops, so the takeover drops
    // A's listeners explicitly instead of leaving them on the shared plugin.
    const sessionB = await startSpeechCapture({ onPartial: onPartialB, onFinal: onFinalB });
    emit("transcript", { text: "bravo", isFinal: false });
    emit("transcript", { text: "bravo final", isFinal: true });
    emit("speechError", { message: "late error" });

    expect(onPartialB).toHaveBeenCalledWith("bravo");
    expect(onFinalB).toHaveBeenCalledWith("bravo final");
    // None of B's dictation may leak into A's handlers.
    expect(onPartialA).toHaveBeenCalledTimes(1);
    expect(onFinalA).not.toHaveBeenCalled();
    expect(onErrorA).not.toHaveBeenCalled();

    // A settles locally without touching the shared capture.
    await expect(sessionA.stop()).resolves.toBe("alpha");
    expect(stopListening).not.toHaveBeenCalled();
    await sessionB.cancel();
    expect(cancelListening).toHaveBeenCalledTimes(1);
  });

  it("treats an empty final as terminal and keeps the last valid transcript", async () => {
    const onPartial = vi.fn();
    const onFinal = vi.fn();
    const { listeners, emit } = installNativePlugin({ stopListening: async () => ({ text: "" }) });
    const session = await startSpeechCapture({ onPartial, onFinal });

    emit("transcript", { text: "hello", isFinal: false });
    // Swift tears down recognition and can deliver an empty final event.
    emit("transcript", { text: "", isFinal: true });

    for (const entry of listeners) {
      expect(entry.removed).toBe(true);
    }
    expect(onFinal).not.toHaveBeenCalled();

    // Stale references stay gated even if the plugin still dispatches to them.
    const staleTranscript = listeners.find((entry) => entry.event === "transcript")!.handler;
    staleTranscript({ text: "next session", isFinal: true });
    expect(onPartial).toHaveBeenCalledTimes(2);
    expect(onFinal).not.toHaveBeenCalled();

    // The empty final must not clobber the last valid transcript.
    await expect(session.stop()).resolves.toBe("hello");
  });

  it("treats a final event without any text as terminal too", async () => {
    const onFinal = vi.fn();
    const { listeners, emit } = installNativePlugin({ stopListening: async () => ({ text: "" }) });
    const session = await startSpeechCapture({ onFinal });

    emit("transcript", { text: "hello", isFinal: false });
    emit("transcript", { isFinal: true });

    for (const entry of listeners) {
      expect(entry.removed).toBe(true);
    }
    expect(onFinal).not.toHaveBeenCalled();
    await expect(session.stop()).resolves.toBe("hello");
  });

  it("returns one consistent text for concurrent stop calls", async () => {
    let resolveStop!: (value: { text?: string }) => void;
    const stopListening = vi.fn(
      () =>
        new Promise<{ text?: string }>((resolve) => {
          resolveStop = resolve;
        }),
    );
    const { emit } = installNativePlugin({ stopListening });
    const session = await startSpeechCapture({});
    emit("transcript", { text: "hel", isFinal: false });

    const first = session.stop();
    const second = session.stop();
    expect(second).toBe(first);
    expect(stopListening).toHaveBeenCalledTimes(1);

    resolveStop({ text: "hello world" });
    await expect(first).resolves.toBe("hello world");
    await expect(second).resolves.toBe("hello world");
    expect(stopListening).toHaveBeenCalledTimes(1);
  });

  it("settles stop even when a listener removal throws synchronously", async () => {
    const stopListening = vi.fn(async () => ({ text: "done" }));
    const { listeners } = installNativePlugin({ stopListening });
    const session = await startSpeechCapture({});
    listeners[0].remove.mockImplementation(() => {
      throw new Error("bridge gone");
    });

    await expect(session.stop()).resolves.toBe("done");
    // The throwing removal must not skip the remaining ones.
    expect(listeners[1].remove).toHaveBeenCalledTimes(1);
  });

  it("forwards requireOnDevice to the native start options", async () => {
    const startListening = vi.fn(async () => ({ started: true, onDevice: true }));
    installNativePlugin({ startListening });
    const session = await startSpeechCapture({ requireOnDevice: true });
    expect(startListening).toHaveBeenCalledWith(
      expect.objectContaining({ preferOnDevice: true, requireOnDevice: true }),
    );
    await session.cancel();
  });

  it("still refuses requireOnDevice when only web speech exists", async () => {
    installWebSpeech();
    await expect(startSpeechCapture({ requireOnDevice: true })).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("still refuses requireOnDevice when the device cannot do on-device recognition", async () => {
    installNativePlugin({
      availability: async () => ({
        available: true,
        onDeviceSupported: false,
        speechStatus: "authorized",
        micStatus: "granted",
      }),
    });
    await expect(startSpeechCapture({ requireOnDevice: true })).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("releases a superseded session's live mic when the replacement fails to start", async () => {
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const stopListening = vi.fn(async () => ({ text: "" }));
    let startCalls = 0;
    const startListening = vi.fn(async () => {
      startCalls += 1;
      if (startCalls === 2) throw new Error("no mic");
      return { started: true, onDevice: true };
    });
    const { listeners, emit } = installNativePlugin({ startListening, stopListening, cancelListening });
    const onPartialA = vi.fn();
    const sessionA = await startSpeechCapture({ onPartial: onPartialA });
    emit("transcript", { text: "alpha", isFinal: false });

    // B claims the shared capture, then its startListening rejects before
    // Swift tears A's capture down. A is already gated, so the mic would
    // strand unless the failed replacement releases it.
    await expect(startSpeechCapture({})).rejects.toMatchObject({ code: "failed", message: "no mic" });
    expect(cancelListening).toHaveBeenCalledTimes(1);
    expect(stopListening).not.toHaveBeenCalled();
    // A's abandoned listeners were dropped at the takeover, B's partial ones
    // in the rollback.
    for (const entry of listeners) {
      expect(entry.removed).toBe(true);
    }

    // A stays stale: its stop/cancel settle locally and issue no further
    // native calls against the released mic.
    await sessionA.cancel();
    await expect(sessionA.stop()).resolves.toBe("alpha");
    expect(cancelListening).toHaveBeenCalledTimes(1);
    expect(stopListening).not.toHaveBeenCalled();
    expect(onPartialA).toHaveBeenCalledTimes(1);
  });

  it("releases the previous mic when the replacement fails during listener registration", async () => {
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const stopListening = vi.fn(async () => ({ text: "" }));
    const removes: Array<ReturnType<typeof vi.fn>> = [];
    let registerCalls = 0;
    installNativePlugin({
      cancelListening,
      stopListening,
      addListener: () => {
        registerCalls += 1;
        if (registerCalls === 4) throw new Error("bridge down");
        const remove = vi.fn();
        removes.push(remove);
        return { remove };
      },
    });
    const sessionA = await startSpeechCapture({}); // registrations 1-2

    // B's transcript listener registers (3), then its speechError
    // registration (4) fails mid-start.
    await expect(startSpeechCapture({})).rejects.toMatchObject({ code: "failed", message: "bridge down" });
    expect(cancelListening).toHaveBeenCalledTimes(1);
    // A's listeners dropped at the takeover, B's partial listener rolled back.
    for (const remove of removes) {
      expect(remove).toHaveBeenCalledTimes(1);
    }

    await sessionA.cancel();
    await sessionA.stop();
    expect(cancelListening).toHaveBeenCalledTimes(1);
    expect(stopListening).not.toHaveBeenCalled();
  });

  it("never stops a newer successful capture when an older replacement fails late", async () => {
    let resolvePermission!: (value: { granted: boolean }) => void;
    const permissionGap = new Promise<{ granted: boolean }>((resolve) => {
      resolvePermission = resolve;
    });
    let permissionCalls = 0;
    const requestPermission = vi.fn(() => {
      permissionCalls += 1;
      // A and C resolve immediately; B's prompt stays open.
      return permissionCalls === 2 ? permissionGap : Promise.resolve({ granted: true });
    });
    const startListening = vi.fn(async () => ({ started: true, onDevice: true }));
    const stopListening = vi.fn(async () => ({ text: "" }));
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const { emit } = installNativePlugin({
      availability: async () => ({
        available: true,
        onDeviceSupported: true,
        speechStatus: "not-determined",
        micStatus: "not-determined",
      }),
      requestPermission,
      startListening,
      stopListening,
      cancelListening,
    });
    const onPartialA = vi.fn();
    const onPartialC = vi.fn();

    const sessionA = await startSpeechCapture({ onPartial: onPartialA });
    const promiseB = startSpeechCapture({ onPartial: vi.fn() });
    await flush(); // B is parked on its still-open permission prompt.
    const sessionC = await startSpeechCapture({ onPartial: onPartialC });
    expect(startListening).toHaveBeenCalledTimes(2); // A and C only

    // B's delayed permission arrives after C already holds the capture.
    resolvePermission({ granted: true });
    await expect(promiseB).rejects.toMatchObject({ code: "failed" });
    // B's failure must not tear down C's live capture.
    expect(cancelListening).not.toHaveBeenCalled();
    expect(stopListening).not.toHaveBeenCalled();

    emit("transcript", { text: "charlie", isFinal: false });
    expect(onPartialC).toHaveBeenCalledWith("charlie");
    expect(onPartialA).not.toHaveBeenCalled();

    await sessionC.cancel();
    expect(cancelListening).toHaveBeenCalledTimes(1);
    await sessionA.cancel();
    expect(cancelListening).toHaveBeenCalledTimes(1);
  });

  it("releases the stranded mic exactly once when replacements overlap and fail", async () => {
    let resolvePermission!: (value: { granted: boolean }) => void;
    const permissionGap = new Promise<{ granted: boolean }>((resolve) => {
      resolvePermission = resolve;
    });
    let permissionCalls = 0;
    const requestPermission = vi.fn(() => {
      permissionCalls += 1;
      return permissionCalls === 2 ? permissionGap : Promise.resolve({ granted: true });
    });
    let startCalls = 0;
    const startListening = vi.fn(async () => {
      startCalls += 1;
      if (startCalls === 2) throw new Error("no mic");
      return { started: true, onDevice: true };
    });
    const stopListening = vi.fn(async () => ({ text: "" }));
    const cancelListening = vi.fn(async () => ({ cancelled: true }));
    const { listeners } = installNativePlugin({
      availability: async () => ({
        available: true,
        onDeviceSupported: true,
        speechStatus: "not-determined",
        micStatus: "not-determined",
      }),
      requestPermission,
      startListening,
      stopListening,
      cancelListening,
    });

    const sessionA = await startSpeechCapture({}); // permission 1, start 1
    const promiseB = startSpeechCapture({}); // permission 2 — parked
    await flush();
    // C takes over from the parked B and fails at startListening; as the
    // current claim it releases A's still-live mic.
    await expect(startSpeechCapture({})).rejects.toMatchObject({ code: "failed", message: "no mic" });
    expect(cancelListening).toHaveBeenCalledTimes(1);

    // B's late failure holds no claim and releases nothing further.
    resolvePermission({ granted: true });
    await expect(promiseB).rejects.toMatchObject({ code: "failed" });
    expect(cancelListening).toHaveBeenCalledTimes(1);
    expect(stopListening).not.toHaveBeenCalled();
    for (const entry of listeners) {
      expect(entry.removed).toBe(true);
    }

    await sessionA.cancel();
    await sessionA.stop();
    expect(cancelListening).toHaveBeenCalledTimes(1);
    expect(stopListening).not.toHaveBeenCalled();
  });

  it("does not feed the previous session's audio to a replacement during listener registration", async () => {
    const registered: Array<{ event: string; handler: NativeHandler; removed: boolean }> = [];
    let registerCalls = 0;
    let releaseRegistration!: () => void;
    const registrationGap = new Promise<void>((resolve) => {
      releaseRegistration = resolve;
    });
    installNativePlugin({
      addListener: (event, handler) => {
        registerCalls += 1;
        const entry = { event, handler, removed: false };
        registered.push(entry);
        const remove = () => {
          entry.removed = true;
        };
        // A registers calls 1-2; B's speechError registration (call 4) parks.
        if (registerCalls === 4) return registrationGap.then(() => ({ remove }));
        return { remove };
      },
    });
    const emitTo = (event: string, data: NativeEventData) => {
      for (const entry of registered) {
        if (entry.event === event && !entry.removed) entry.handler(data);
      }
    };
    const onPartialA = vi.fn();
    const onPartialB = vi.fn();

    const sessionA = await startSpeechCapture({ onPartial: onPartialA });
    emitTo("transcript", { text: "alpha", isFinal: false });
    expect(onPartialA).toHaveBeenCalledWith("alpha");
    const staleATranscript = registered[0].handler;

    // B claims the capture; its transcript listener registers while the
    // speechError registration is still in flight.
    const promiseB = startSpeechCapture({ onPartial: onPartialB });
    await flush();
    expect(registerCalls).toBe(4);

    // A's capture is still live until B's startListening tears it down, so
    // its audio arrives inside B's registration window. Neither A's stale
    // handler nor B's not-yet-listening handler may act on it.
    emitTo("transcript", { text: "alpha old", isFinal: false });
    staleATranscript({ text: "alpha older", isFinal: false });
    expect(onPartialA).toHaveBeenCalledTimes(1);
    expect(onPartialB).not.toHaveBeenCalled();

    releaseRegistration();
    const sessionB = await promiseB;
    emitTo("transcript", { text: "bravo", isFinal: false });
    expect(onPartialB).toHaveBeenCalledWith("bravo");

    await sessionB.cancel();
    await sessionA.cancel();
  });

  it("delivers partial and final transcripts dispatched synchronously inside startListening", async () => {
    const onPartial = vi.fn();
    const onFinal = vi.fn();
    const stopListening = vi.fn(async () => ({ text: "" }));
    let emit!: (event: string, data: NativeEventData) => void;
    // The real dictation mock emits both transcripts synchronously inside
    // startListening, before its promise resolves.
    const startListening = vi.fn(async () => {
      emit("transcript", { text: "50", isFinal: false });
      emit("transcript", { text: "50 g oats", isFinal: true });
      return { started: true, onDevice: true };
    });
    const installed = installNativePlugin({ startListening, stopListening });
    emit = installed.emit;
    const { listeners } = installed;

    const session = await startSpeechCapture({ onPartial, onFinal });

    // Both transcripts arrived before startListening resolved, yet each is
    // delivered exactly once.
    expect(onPartial).toHaveBeenCalledTimes(2);
    expect(onPartial).toHaveBeenNthCalledWith(1, "50");
    expect(onPartial).toHaveBeenNthCalledWith(2, "50 g oats");
    expect(onFinal).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledWith("50 g oats");

    // The synchronous final already tore the listeners down.
    for (const entry of listeners) {
      expect(entry.removed).toBe(true);
      expect(entry.remove).toHaveBeenCalledTimes(1);
    }

    // Stop still settles, falling back to the last transcript when the
    // native stop returns no text, without double-removing the listeners.
    await expect(session.stop()).resolves.toBe("50 g oats");
    expect(stopListening).toHaveBeenCalledTimes(1);
    for (const entry of listeners) {
      expect(entry.remove).toHaveBeenCalledTimes(1);
    }
  });
});

describe("web session cleanup", () => {
  it("does not forward late events after cancel", async () => {
    installWebSpeech();
    const onPartial = vi.fn();
    const onFinal = vi.fn();
    const onError = vi.fn();
    const session = await startSpeechCapture({ onPartial, onFinal, onError });
    const recognition = FakeRecognition.instances[0];

    recognition.onresult!(resultEvent([{ transcript: "hello", isFinal: true }]));
    expect(onPartial).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledWith("hello");

    const lateResult = recognition.onresult!;
    const lateError = recognition.onerror!;
    const lateEnd = recognition.onend!;
    await session.cancel();
    expect(recognition.abort).toHaveBeenCalledTimes(1);

    lateResult(resultEvent([{ transcript: "late final", isFinal: true }]));
    lateError({ error: "network" });
    lateEnd();
    expect(onPartial).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(recognition.onresult).toBeNull();
    expect(recognition.onerror).toBeNull();
    expect(recognition.onend).toBeNull();
    await expect(session.stop()).resolves.toBe("");
  });

  it("settles on the stop timeout and ignores late events", async () => {
    vi.useFakeTimers();
    installWebSpeech();
    const onPartial = vi.fn();
    const onFinal = vi.fn();
    const session = await startSpeechCapture({ onPartial, onFinal });
    const recognition = FakeRecognition.instances[0];

    recognition.onresult!(resultEvent([{ transcript: "hel" }]));
    const lateResult = recognition.onresult!;
    const lateEnd = recognition.onend!;

    const pending = session.stop();
    expect(recognition.stop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1200);
    await expect(pending).resolves.toBe("hel");

    lateResult(resultEvent([{ transcript: "hello", isFinal: true }]));
    lateEnd();
    expect(onPartial).toHaveBeenCalledTimes(1);
    expect(onFinal).not.toHaveBeenCalled();
    expect(recognition.onresult).toBeNull();
    expect(recognition.onend).toBeNull();

    // A repeated stop returns the same settled value without re-driving the engine.
    await expect(session.stop()).resolves.toBe("hel");
    expect(recognition.stop).toHaveBeenCalledTimes(1);
  });

  it("resolves stop with the latest text when the engine ends", async () => {
    installWebSpeech();
    const onFinal = vi.fn();
    const session = await startSpeechCapture({ onFinal });
    const recognition = FakeRecognition.instances[0];

    recognition.onresult!(resultEvent([{ transcript: "hello" }]));
    const lateResult = recognition.onresult!;
    const pending = session.stop();
    recognition.onend!();
    await expect(pending).resolves.toBe("hello");

    lateResult(resultEvent([{ transcript: "late", isFinal: true }]));
    expect(onFinal).not.toHaveBeenCalled();
  });

  it("settles when the engine ends on its own, so a later stop resolves immediately", async () => {
    installWebSpeech();
    const session = await startSpeechCapture({});
    const recognition = FakeRecognition.instances[0];

    recognition.onresult!(resultEvent([{ transcript: "hello" }]));
    recognition.onend!();
    await expect(session.stop()).resolves.toBe("hello");
    expect(recognition.stop).not.toHaveBeenCalled();
  });
});
