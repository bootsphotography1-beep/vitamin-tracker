// Headless web barcode camera capture.
//
// One entry point: `startBarcodeCapture(video, onCode, signal)`.
// The module has NO import-time side effects: nothing asks for a camera until a
// caller (i.e. the user tapping Scan) invokes the entry point.
//
// Design notes for the primary agent:
// - All decoding happens locally in the browser. No frame is uploaded, logged,
//   persisted or sent to a service. Only the resulting digit string is handed
//   to `onCode`.
// - The platform's `BarcodeDetector` is preferred where it exists. Safari and
//   other browsers without it use the pinned `@zxing/browser` fallback. Both
//   are hidden behind the internal `FrameDecoder` interface, so a later native
//   iOS bridge can be added as another `FrameDecoder` inside `createDecoder`
//   without changing this public contract or any UI file.
// - 8-digit codes are NEVER guessed: the detector's declared format decides
//   between UPC-E and EAN-8. When the format is unknown, `digits` is preserved
//   and `format` is left undefined (see backend/food-data/gtin.ts rule 4).

import { normalizeBarcodeDigits } from "../../backend/food-data/gtin";
import { webRoutingAvailable } from "./webRoutes";
import type { BarcodeFormat } from "../../backend/food-data/gtin";
import { scanMark } from "./scanPerf";

export type { BarcodeFormat };

export interface CapturedBarcode {
  /** Verbatim digits (leading zeros preserved); whitespace/dashes stripped only. */
  digits: string;
  /** Declared by the decoder. Absent when an 8-digit code cannot be disambiguated. */
  format?: BarcodeFormat;
}

export type BarcodeCaptureErrorReason =
  | "unavailable"
  | "denied"
  | "unsupported_platform"
  | "camera_start_failure"
  | "aborted";

/** Stable, programmatically checkable failure for every non-success outcome. */
export class BarcodeCaptureError extends Error {
  readonly reason: BarcodeCaptureErrorReason;

  constructor(reason: BarcodeCaptureErrorReason, message?: string, cause?: unknown) {
    super(message ?? `Barcode capture failed: ${reason}`, cause === undefined ? undefined : { cause });
    this.name = "BarcodeCaptureError";
    this.reason = reason;
  }
}

// --- decoder abstraction ---------------------------------------------------

interface DetectedBarcodeLike {
  rawValue: string;
  format?: string;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcodeLike[]>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

interface FrameDecoder {
  decode(video: HTMLVideoElement): Promise<CapturedBarcode | null>;
  stop(): void;
}

// Structural types keep ZXing out of the initial bundle: it is imported lazily
// only when the browser has no usable native BarcodeDetector.
interface ZxingResultLike {
  getText(): string;
  getBarcodeFormat(): number;
}

interface ZxingReaderLike {
  decode(video: HTMLVideoElement): ZxingResultLike;
  possibleFormats: number[];
}

/** Formats worth asking a native BarcodeDetector for, in priority order. */
const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;

const NATIVE_FORMAT_MAP: Record<string, BarcodeFormat> = {
  itf: "gtin14",
  ean_8: "ean8",
  ean_13: "ean13",
  upc_a: "upc12",
  upc_e: "upc_e",
};

const ZXING_FORMAT_MAP: Record<string, BarcodeFormat> = {
  ITF: "gtin14",
  EAN_8: "ean8",
  EAN_13: "ean13",
  UPC_A: "upc12",
  UPC_E: "upc_e",
};

function formatAllowsLength(format: BarcodeFormat, length: number): boolean {
  switch (format) {
    case "ean8":
    case "upc_e":
      return length === 8;
    case "upc12":
      return length === 12;
    case "ean13":
      return length === 13;
    case "gtin14":
      return length === 14;
  }
}

function toCaptured(rawValue: unknown, mapped?: BarcodeFormat): CapturedBarcode | null {
  const normalized = normalizeBarcodeDigits(rawValue);
  if (!normalized.ok) return null;
  // ITF also encodes arbitrary non-product identifiers. Accept only ITF-14 here.
  if (mapped === "gtin14" && normalized.digits.length !== 14) return null;
  const format = mapped && formatAllowsLength(mapped, normalized.digits.length) ? mapped : undefined;
  return format ? { digits: normalized.digits, format } : { digits: normalized.digits };
}

class NativeFrameDecoder implements FrameDecoder {
  private stopped = false;

  constructor(private readonly detector: BarcodeDetectorLike) {}

  async decode(video: HTMLVideoElement): Promise<CapturedBarcode | null> {
    if (this.stopped) return null;
    const detections = await this.detector.detect(video);
    if (!Array.isArray(detections)) return null;
    for (const detection of detections) {
      const declared = typeof detection?.format === "string"
        ? NATIVE_FORMAT_MAP[detection.format.toLowerCase()]
        : undefined;
      const captured = toCaptured(detection?.rawValue, declared);
      if (captured) return captured;
    }
    return null;
  }

  stop(): void {
    this.stopped = true;
  }
}

class ZxingFrameDecoder implements FrameDecoder {
  private stopped = false;

  constructor(
    private readonly reader: ZxingReaderLike,
    private readonly formatNames: Record<number, string | undefined>,
  ) {}

  async decode(video: HTMLVideoElement): Promise<CapturedBarcode | null> {
    if (this.stopped) return null;
    // ZXing throws when a frame has no code; that is a normal "no result", not
    // a capture failure. The caller swallows per-frame errors for this reason.
    const result = this.reader.decode(video);
    if (!result) return null;
    const name = this.formatNames[result.getBarcodeFormat()];
    return toCaptured(result.getText(), name ? ZXING_FORMAT_MAP[name] : undefined);
  }

  stop(): void {
    this.stopped = true;
  }
}

async function createZxingDecoder(): Promise<FrameDecoder> {
  const { BarcodeFormat, BrowserMultiFormatReader } = await import("@zxing/browser");
  const reader = new BrowserMultiFormatReader();
  reader.possibleFormats = [
    BarcodeFormat.EAN_8,
    BarcodeFormat.EAN_13,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    ...(!webRoutingAvailable() ? [BarcodeFormat.ITF] : []),
  ];
  return new ZxingFrameDecoder(reader, BarcodeFormat as unknown as Record<number, string | undefined>);
}

async function createDecoder(): Promise<FrameDecoder> {
  const ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (typeof ctor === "function") {
    let supported: string[] | undefined;
    if (typeof ctor.getSupportedFormats === "function") {
      try {
        supported = await ctor.getSupportedFormats();
      } catch {
        supported = undefined;
      }
    }
    const requested: string[] = [...NATIVE_FORMATS];
    if (!webRoutingAvailable()) requested.push("itf");
    const formats = supported ? requested.filter((format) => supported?.includes(format)) : requested;
    if (formats.length > 0) {
      try {
        return new NativeFrameDecoder(new ctor({ formats }));
      } catch {
        try {
          return new NativeFrameDecoder(new ctor());
        } catch {
          // Fall through to the runtime decoder below.
        }
      }
    }
  }

  return createZxingDecoder();
}

// --- frame scheduling (injectable via globals for deterministic tests) -----

type FrameHandle = number;

function requestFrame(callback: () => void): FrameHandle {
  const raf = (globalThis as { requestAnimationFrame?: (cb: FrameRequestCallback) => number })
    .requestAnimationFrame;
  if (typeof raf === "function") return raf(() => callback());
  return globalThis.setTimeout(callback, 16) as unknown as FrameHandle;
}

function cancelFrame(handle: FrameHandle): void {
  const caf = (globalThis as { cancelAnimationFrame?: (handle: number) => void }).cancelAnimationFrame;
  if (typeof caf === "function") caf(handle);
  else globalThis.clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Best-effort cleanup.
    }
  }
}

function classifyMediaError(error: unknown): BarcodeCaptureErrorReason {
  const name = error instanceof Error ? error.name : (error as { name?: string } | null)?.name;
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "denied";
    default:
      return "camera_start_failure";
  }
}

// --- public entry point ----------------------------------------------------

/**
 * Ask for the camera, show it in `video`, and decode AT MOST ONE barcode.
 *
 * Resolves once the camera is live and decoding has started; it does not wait
 * for a scan. A scan is delivered exactly once through `onCode`. Aborting
 * (before or after setup), a scan, or any failure stops all tracks and the
 * decoder. The returned promise rejects with `BarcodeCaptureError` on failure
 * or abort, with a stable `reason` discriminator.
 */
export function startBarcodeCapture(
  video: HTMLVideoElement,
  onCode: (code: CapturedBarcode) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolveSetup, rejectSetup) => {
    const abortedError = () => new BarcodeCaptureError("aborted", "Barcode capture was aborted");

    if (signal.aborted) {
      rejectSetup(abortedError());
      return;
    }

    let stream: MediaStream | null = null;
    let decoder: FrameDecoder | null = null;
    let frame: FrameHandle | null = null;
    let terminated = false;
    let delivered = false;
    let decodePending = false;

    const cleanup = () => {
      if (terminated) return;
      terminated = true;
      signal.removeEventListener("abort", onAbort);
      if (frame !== null) {
        cancelFrame(frame);
        frame = null;
      }
      const activeDecoder = decoder;
      decoder = null;
      try {
        activeDecoder?.stop();
      } catch {
        // Best-effort cleanup.
      }
      const activeStream = stream;
      stream = null;
      if (activeStream) stopTracks(activeStream);
      try {
        if (video.srcObject) video.srcObject = null;
      } catch {
        // Best-effort cleanup.
      }
    };

    const onAbort = () => {
      cleanup();
      rejectSetup(abortedError());
    };
    signal.addEventListener("abort", onAbort, { once: true });

    const fail = (reason: BarcodeCaptureErrorReason, message: string, cause?: unknown) => {
      if (terminated) return;
      cleanup();
      rejectSetup(new BarcodeCaptureError(reason, message, cause));
    };

    const deliver = (code: CapturedBarcode) => {
      if (terminated || delivered) return;
      delivered = true;
      scanMark("camera:web-detected");
      cleanup();
      try {
        onCode(code);
      } catch {
        // A consumer exception must not turn into an unhandled rejection.
      }
    };

    const pump = async () => {
      frame = null;
      if (terminated || decodePending) return;
      const activeDecoder = decoder;
      if (!activeDecoder) return;
      // A torch switch can pause the element on some WebViews: wake it rather than decode a still frame.
      keepPlaying(video);
      decodePending = true;
      try {
        const code = await activeDecoder.decode(video);
        if (code) deliver(code);
      } catch {
        // A frame without a readable code (ZXing NotFoundException, video not
        // ready yet, etc.) is expected; keep trying on the next frame.
      } finally {
        decodePending = false;
      }
      if (!terminated) frame = requestFrame(pump);
    };

    const setup = async () => {
      const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
      if (!media || typeof media.getUserMedia !== "function") {
        fail(
          "unsupported_platform",
          "Camera capture needs navigator.mediaDevices.getUserMedia (a secure browser context).",
        );
        return;
      }

      scanMark("camera:web-setup-start");
      // The decoder (a lazy ZXing chunk on Safari) and the camera are independent:
      // start both now so the camera spins up while the decoder loads, instead of
      // asking for the camera only after the decoder is ready.
      const decoderReady = createDecoder();
      const streamReady = media.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
      // Whichever one is not awaited yet must not become an unhandled rejection.
      decoderReady.catch(() => undefined);
      streamReady.catch(() => undefined);
      // getUserMedia cannot be cancelled: a stream that arrives after we gave up
      // is stopped as soon as it lands.
      const dropLateStream = () => { void streamReady.then(stopTracks, () => undefined); };

      try {
        decoder = await decoderReady;
      } catch (error) {
        dropLateStream();
        fail("unavailable", "No barcode decoder is available in this browser.", error);
        return;
      }
      if (terminated) {
        dropLateStream();
        return;
      }
      scanMark("camera:web-decoder-ready");

      let acquired: MediaStream;
      try {
        acquired = await streamReady;
      } catch (error) {
        fail(classifyMediaError(error), "The camera could not be started.", error);
        return;
      }
      if (terminated) {
        // Aborted while permission was pending: getUserMedia cannot be
        // cancelled, so stop the stream as soon as it arrives.
        stopTracks(acquired);
        return;
      }
      if (acquired.getVideoTracks().length === 0) {
        stopTracks(acquired);
        fail("unavailable", "The camera returned no video track.");
        return;
      }
      stream = acquired;
      scanMark("camera:web-stream-acquired");

      try {
        video.muted = true;
        video.playsInline = true;
        video.srcObject = acquired;
        await video.play();
      } catch (error) {
        fail("camera_start_failure", "The camera stream could not be played.", error);
        return;
      }
      if (terminated) return;
      scanMark("camera:web-playing");

      frame = requestFrame(pump);
      resolveSetup();
    };

    void setup();
  });
}

/** The live camera track behind a web scanner preview, when it can switch a torch on (Chrome on Android; not
 *  Safari). Null otherwise, so the torch button only shows where it works. */
export function torchTrackOf(video: HTMLVideoElement | null): MediaStreamTrack | null {
  const stream = video?.srcObject as MediaStream | null | undefined;
  if (!stream || typeof stream.getVideoTracks !== "function") return null;
  const track = stream.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== "function") return null;
  try {
    const capabilities = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
    return capabilities.torch ? track : null;
  } catch {
    return null;
  }
}

/** A preview element some WebViews pause while its track reconfigures (a torch switch). Playing it again keeps the
 *  picture live; decoding a paused element would read the same frozen frame forever. */
function keepPlaying(video: HTMLVideoElement | null | undefined): void {
  if (!video || !video.paused || video.ended) return;
  try {
    void video.play()?.catch(() => undefined);
  } catch {
    // Best effort: the next frame tries again.
  }
}

/** Switch the web preview's torch. Resolves false when the camera refused. Pass the preview so a WebView that paused
 *  it during the switch starts it again (Fin 2026-12-20: flashlight froze the scanner). Call through
 *  `createTorchToggle` (src/lib/torchToggle.ts) so switches never overlap. */
export async function setTorch(track: MediaStreamTrack, on: boolean, video?: HTMLVideoElement | null): Promise<boolean> {
  try {
    await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
  } catch {
    return false;
  }
  keepPlaying(video);
  return true;
}
