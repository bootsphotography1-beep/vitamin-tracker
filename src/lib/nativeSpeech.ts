import { t } from "../i18n";
import { takeVoiceSlot, VOICE_LIMIT_MESSAGE } from "./voiceQuota";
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

/** Claim on the shared native capture. The native plugin is a singleton
 *  shared by every session, so each session claims it synchronously — before
 *  the first await — and every callback, permission result, start step and
 *  stop/cancel checks it, so a superseded session cannot touch a newer
 *  session's capture. The claim also carries the holding session's listener
 *  cleanup, so a takeover drops the superseded session's listeners
 *  explicitly instead of leaving them abandoned on the shared plugin. */
interface NativeSessionClaim {
  cleanupListeners: () => Promise<void>;
}

let activeNativeClaim: NativeSessionClaim | null = null;

export async function startSpeechCapture(handlers: SpeechCaptureHandlers): Promise<SpeechCaptureSession> {
  if (!takeVoiceSlot("capture")) throw new SpeechCaptureError("failed", VOICE_LIMIT_MESSAGE);
  const native = capacitorSpeechPlugin();
  if (handlers.requireOnDevice && (!native?.startListening || !native.stopListening)) throw new SpeechCaptureError("unavailable", t("Dictation unavailable."));
  if (native && native.startListening && native.stopListening) {
    let latestText = "";
    let terminal = false;
    /** True from the moment this session dispatches startListening; until
     *  then (availability, permission, listener registration) any plugin
     *  event can still be the superseded session's audio. */
    let listening = false;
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
      await Promise.allSettled(
        copy.map((fn) => {
          try {
            return Promise.resolve(fn());
          } catch {
            // A remove() that throws synchronously must not skip the remaining
            // removals or reject the whole cleanup.
            return Promise.resolve();
          }
        }),
      );
    };

    // Claim the shared capture synchronously, before the first await, so a
    // slower older start can never reclaim it once a newer session has begun.
    const claim: NativeSessionClaim = { cleanupListeners: cleanup };
    const supersededClaim = activeNativeClaim;
    activeNativeClaim = claim;
    // Drop the superseded session's listeners explicitly so an abandoned
    // session cannot keep receiving the shared plugin's events.
    if (supersededClaim) void supersededClaim.cleanupListeners();

    const isCurrent = () => activeNativeClaim === claim;
    /** Drop this session's claim on the shared capture if it still holds it. */
    const releaseClaim = () => {
      if (isCurrent()) activeNativeClaim = null;
    };
    /** A newer session took the shared capture while this one was starting. */
    const ensureCurrent = () => {
      if (!isCurrent()) {
        throw new SpeechCaptureError("failed", t("Another recording took over the microphone — try again."));
      }
    };

    try {
      const avail = native.availability ? await native.availability(handlers.locale ? { locale: handlers.locale } : undefined) : null;
      ensureCurrent();
      if ((handlers.requireOnDevice && !avail?.onDeviceSupported) || (avail && avail.available === false)) {
        throw new SpeechCaptureError(
          "unavailable",
          t("Speech recognition isn’t ready right now — you can still type or use your keyboard mic."),
        );
      }
      const needsAuth =
        !avail ||
        avail.speechStatus !== "authorized" ||
        avail.micStatus !== "granted";
      if (needsAuth && native.requestPermission) {
        const perm = await native.requestPermission();
        ensureCurrent();
        if (!perm?.granted) {
          throw new SpeechCaptureError(
            "permission_denied",
            t("Microphone or speech permission is off. Allow it in iOS Settings to talk to Mike, or type what you ate."),
          );
        }
      }

      await register("transcript", (data) => {
        if (terminal || !isCurrent() || !listening) return;
        const text = typeof data?.text === "string" ? data.text.trim() : null;
        if (text !== null) {
          if (text) latestText = text;
          handlers.onPartial?.(text || latestText);
        }
        if (data?.isFinal === true) {
          // Any final event — even an empty one — ends the native recognition:
          // Swift has already torn it down, so gate the callbacks and drop the
          // listeners so a later session's events cannot reach these handlers.
          // The last valid transcript stays in latestText for stop() to return.
          terminal = true;
          if (text) handlers.onFinal?.(text);
          void cleanup();
        }
      });
      ensureCurrent();
      await register("speechError", (data) => {
        if (terminal || !isCurrent() || !listening) return;
        terminal = true;
        handlers.onError?.(data?.message || t("Mike couldn’t catch that — try again or type it."));
        void cleanup();
      });
      ensureCurrent();
      // Open the gate at dispatch, not after the await: the plugin can emit
      // transcripts synchronously inside startListening, and those events
      // already belong to this session — its listeners are registered and it
      // holds the claim. Everything before this point (registration included)
      // stays gated, since those events can still be the superseded session's
      // audio. No await sits between the gate and the call, so no newer
      // session can claim in between.
      listening = true;
      await native.startListening({ locale: handlers.locale, preferOnDevice: true, ...(handlers.requireOnDevice ? { requireOnDevice: true } : {}) });
      ensureCurrent();
    } catch (error) {
      // Roll back the claim and any listener that registered before the failure
      // so a partially started session cannot leak stale callbacks into the
      // next session.
      const heldClaim = isCurrent();
      releaseClaim();
      // This session held the shared capture but never started it, so the
      // superseded session's mic may still be live with no session able to
      // reach it — release it rather than strand it. Dispatch before any
      // await so a newer session cannot claim and start in between; when a
      // newer claim exists, a newer session owns the mic — never touch it.
      let micRelease: Promise<unknown> | null = null;
      if (heldClaim) {
        try {
          micRelease = native.cancelListening ? native.cancelListening() : native.stopListening?.() ?? null;
        } catch {
          micRelease = null;
        }
      }
      await cleanup();
      if (micRelease) {
        try {
          await micRelease;
        } catch {
          // Best-effort release; the original failure still propagates.
        }
      }
      if (error instanceof SpeechCaptureError) throw error;
      const message =
        error instanceof Error && error.message
          ? error.message
          : t("Couldn’t start microphone capture.");
      throw new SpeechCaptureError("failed", message);
    }

    // Memoized so concurrent stop calls share one native stop and one result.
    let stopPromise: Promise<string> | null = null;

    return {
      source: "native",
      stop: () => {
        if (!stopPromise) {
          stopPromise = (async () => {
            // Only the latest session may drive the shared native capture; a
            // stale session settles locally so it cannot cut off a newer one.
            const current = isCurrent();
            if (current) releaseClaim();
            try {
              if (!current) return latestText.trim();
              const res = await native.stopListening?.();
              return typeof res?.text === "string" && res.text.trim() ? res.text.trim() : latestText.trim();
            } finally {
              await cleanup();
            }
          })();
        }
        return stopPromise;
      },
      cancel: async () => {
        const current = isCurrent();
        if (current) releaseClaim();
        try {
          if (current) await native.cancelListening?.();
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
      t("Voice dictation isn’t supported in this browser — type what you ate or use keyboard dictation."),
    );
  }

  const recognition = new WebCtor();
  recognition.lang = handlers.locale || (typeof navigator !== "undefined" ? navigator.language : "en-US");
  recognition.continuous = true;
  recognition.interimResults = true;

  let latestText = "";
  let settled = false;
  let cancelled = false;
  let done = false;
  let stopPromise: Promise<string> | null = null;
  let pendingStop: { resolve: (text: string) => void; timer: ReturnType<typeof setTimeout> } | null = null;

  const detachHandlers = () => {
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  };

  /** Terminal transition: forward no further events and settle any pending stop. */
  const finalize = (text: string) => {
    if (settled) return;
    settled = true;
    done = true;
    detachHandlers();
    const pending = pendingStop;
    pendingStop = null;
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve(text);
    }
  };

  recognition.onresult = (event) => {
    if (done || cancelled) return;
    let combined = "";
    for (let i = 0; i < event.results.length; i += 1) {
      const piece = event.results[i]?.[0]?.transcript ?? "";
      combined += piece;
    }
    const text = combined.trim();
    if (text) latestText = text;
    handlers.onPartial?.(latestText);
    if (event.results[event.results.length - 1]?.isFinal && text) handlers.onFinal?.(text);
  };

  recognition.onerror = (event) => {
    if (done || cancelled) return;
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      handlers.onError?.(t("Microphone permission was denied."));
    } else if (event.error && event.error !== "aborted" && event.error !== "no-speech") {
      handlers.onError?.(t("Couldn’t capture voice right now — try typing instead."));
    }
  };

  recognition.onend = () => {
    if (done) return;
    finalize(cancelled ? "" : latestText);
  };

  try {
    recognition.start();
  } catch {
    throw new SpeechCaptureError("failed", t("Could not start speech recognition."));
  }

  return {
    source: "web",
    stop: () => {
      if (stopPromise) return stopPromise;
      stopPromise = new Promise<string>((resolve) => {
        if (settled) {
          resolve(latestText);
          return;
        }
        // If the engine never confirms, settle with what we have and drop the
        // handlers so late results cannot reach the caller.
        const timer = setTimeout(() => finalize(latestText), 1200);
        pendingStop = { resolve, timer };
        try {
          recognition.stop();
        } catch {
          finalize(latestText);
        }
      });
      return stopPromise;
    },
    cancel: async () => {
      if (done) return;
      cancelled = true;
      latestText = "";
      finalize("");
      try {
        recognition.abort();
      } catch {
        // ignore
      }
    },
  };
}
