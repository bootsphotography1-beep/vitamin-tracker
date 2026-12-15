/** Unified speech-to-text capture across native iOS (`MikeSpeech` Capacitor
 *  plugin) and browser Web Speech API (`SpeechRecognition`). Degrades cleanly
 *  to text/keyboard dictation when neither is available. */

export interface NativeSpeechPlugin {
  availability?(options?: { locale?: string }): Promise<{
    available?: boolean;
    onDeviceSupported?: boolean;
    speechStatus?: string;
    micStatus?: string;
  }>;
  requestPermission?(): Promise<{
    granted?: boolean;
    speechStatus?: string;
    micStatus?: string;
  }>;
  startListening?(options?: { locale?: string; preferOnDevice?: boolean; requireOnDevice?: boolean }): Promise<{
    started?: boolean;
    onDevice?: boolean;
  }>;
  stopListening?(): Promise<{ text?: string }>;
  cancelListening?(): Promise<{ cancelled?: boolean }>;
  addListener?(
    event: string,
    handler: (data: { text?: string; isFinal?: boolean; code?: string; message?: string }) => void,
  ): Promise<{ remove: () => Promise<void> | void }> | { remove: () => Promise<void> | void };
}

interface WebSpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal?: boolean;
    0?: { transcript?: string };
  }>;
}

interface WebSpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: WebSpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type WebSpeechCtor = new () => WebSpeechRecognitionLike;

export class SpeechCaptureError extends Error {
  readonly code: "unavailable" | "permission_denied" | "failed";
  constructor(code: "unavailable" | "permission_denied" | "failed", message: string) {
    super(message);
    this.name = "SpeechCaptureError";
    this.code = code;
  }
}

export interface SpeechCaptureSession {
  source: "native" | "web";
  stop: () => Promise<string>;
  cancel: () => Promise<void>;
}

export interface SpeechCaptureHandlers {
  requireOnDevice?: boolean;
  locale?: string;
  onPartial?: (text: string) => void;
  onFinal?: (text: string) => void;
  onError?: (message: string) => void;
}

function capacitorSpeechPlugin(): NativeSpeechPlugin | null {
  if (typeof window === "undefined") return null;
  const plugins = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor?.Plugins;
  const plugin = plugins?.MikeSpeech as NativeSpeechPlugin | undefined;
  return plugin && typeof plugin.startListening === "function" ? plugin : null;
}

function webSpeechConstructor(): WebSpeechCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: WebSpeechCtor;
    webkitSpeechRecognition?: WebSpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export async function speechAvailability(locale?: string): Promise<{
  available: boolean;
  source: "native" | "web" | "none";
  onDeviceSupported: boolean;
}> {
  const native = capacitorSpeechPlugin();
  if (native?.availability) {
    try {
      const info = await native.availability(locale ? { locale } : undefined);
      return {
        available: info?.available !== false,
        source: "native",
        onDeviceSupported: Boolean(info?.onDeviceSupported),
      };
    } catch {
      return { available: true, source: "native", onDeviceSupported: false };
    }
  }
  const web = webSpeechConstructor();
  if (web) return { available: true, source: "web", onDeviceSupported: false };
  return { available: false, source: "none", onDeviceSupported: false };
}

export function hasAnySpeechSupport(): boolean {
  return capacitorSpeechPlugin() !== null || webSpeechConstructor() !== null;
}

export async function startSpeechCapture(handlers: SpeechCaptureHandlers): Promise<SpeechCaptureSession> {
  const native = capacitorSpeechPlugin();
  if (handlers.requireOnDevice && (!native?.startListening || !native.stopListening)) throw new SpeechCaptureError("unavailable", "On-device dictation unavailable.");
  if (native && native.startListening && native.stopListening) {
    const avail = native.availability ? await native.availability(handlers.locale ? { locale: handlers.locale } : undefined) : null;
    if ((handlers.requireOnDevice && !avail?.onDeviceSupported) || (avail && avail.available === false)) {
      throw new SpeechCaptureError(
        "unavailable",
        "Speech recognition isn’t ready right now — you can still type or use your keyboard mic.",
      );
    }
    const needsAuth =
      !avail ||
      avail.speechStatus !== "authorized" ||
      avail.micStatus !== "granted";
    if (needsAuth && native.requestPermission) {
      const perm = await native.requestPermission();
      if (!perm?.granted) {
        throw new SpeechCaptureError(
          "permission_denied",
          "Microphone or speech permission is off. Allow it in iOS Settings to talk to Mike, or type what you ate.",
        );
      }
    }

    let latestText = "";
    const removals: Array<() => Promise<void> | void> = [];
    const register = async (
      event: string,
      cb: (data: { text?: string; isFinal?: boolean; code?: string; message?: string }) => void,
    ) => {
      if (!native.addListener) return;
      const handle = await native.addListener(event, cb);
      if (handle?.remove) removals.push(() => handle.remove());
    };

    const cleanup = async () => {
      const copy = removals.splice(0, removals.length);
      await Promise.allSettled(copy.map((fn) => Promise.resolve(fn())));
    };

    await register("transcript", (data) => {
      if (typeof data?.text === "string") {
        const text = data.text.trim();
        if (text) latestText = text;
        handlers.onPartial?.(text || latestText);
        if (data.isFinal === true && text) handlers.onFinal?.(text);
      }
    });
    await register("speechError", (data) => {
      handlers.onError?.(data?.message || "Mike couldn’t catch that — try again or type it.");
    });

    try {
      await native.startListening({ locale: handlers.locale, preferOnDevice: true, ...(handlers.requireOnDevice ? { requireOnDevice: true } : {}) });
    } catch (error) {
      await cleanup();
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Couldn’t start microphone capture.";
      throw new SpeechCaptureError("failed", message);
    }

    return {
      source: "native",
      stop: async () => {
        try {
          const res = await native.stopListening?.();
          const finalText = typeof res?.text === "string" && res.text.trim() ? res.text.trim() : latestText.trim();
          return finalText;
        } finally {
          await cleanup();
        }
      },
      cancel: async () => {
        try {
          await native.cancelListening?.();
        } finally {
          await cleanup();
        }
      },
    };
  }

  const WebCtor = webSpeechConstructor();
  if (!WebCtor) {
    throw new SpeechCaptureError(
      "unavailable",
      "Voice dictation isn’t supported in this browser — type what you ate or use keyboard dictation.",
    );
  }

  const recognition = new WebCtor();
  recognition.lang = handlers.locale || (typeof navigator !== "undefined" ? navigator.language : "en-US");
  recognition.continuous = true;
  recognition.interimResults = true;

  let latestText = "";
  let settled = false;
  let cancelled = false;
  let resolveStop: ((value: string) => void) | null = null;

  recognition.onresult = (event) => {
    let combined = "";
    for (let i = 0; i < event.results.length; i += 1) {
      const piece = event.results[i]?.[0]?.transcript ?? "";
      combined += piece;
    }
    const text = combined.trim();
    if (text) latestText = text;
    if (!cancelled) handlers.onPartial?.(latestText);
    if (event.results[event.results.length - 1]?.isFinal && text) handlers.onFinal?.(text);
  };

  recognition.onerror = (event) => {
    if (cancelled) return;
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      handlers.onError?.("Microphone permission was denied.");
    } else if (event.error && event.error !== "aborted" && event.error !== "no-speech") {
      handlers.onError?.("Couldn’t capture voice right now — try typing instead.");
    }
  };

  recognition.onend = () => {
    settled = true;
    resolveStop?.(cancelled ? "" : latestText);
    resolveStop = null;
  };

  try {
    recognition.start();
  } catch {
    throw new SpeechCaptureError("failed", "Could not start speech recognition.");
  }

  return {
    source: "web",
    stop: () =>
      new Promise<string>((resolve) => {
        if (settled) {
          resolve(latestText);
          return;
        }
        const timer = setTimeout(() => {
          resolve(latestText);
          resolveStop = null;
        }, 1200);
        resolveStop = (text) => {
          clearTimeout(timer);
          resolve(text);
        };
        try {
          recognition.stop();
        } catch {
          clearTimeout(timer);
          resolve(latestText);
        }
      }),
    cancel: async () => {
      cancelled = true;
      latestText = "";
      try {
        recognition.abort();
      } catch {
        // ignore
      }
      resolveStop?.("");
      resolveStop = null;
    },
  };
}
