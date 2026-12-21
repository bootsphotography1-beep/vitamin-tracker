import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// --- fake ZXing (the runtime fallback) -------------------------------------

const zxing = vi.hoisted(() => {
  const decode = vi.fn();
  const possibleFormats = vi.fn();
  const readers: Array<{ decode: typeof decode }> = [];

  class BrowserMultiFormatReader {
    decode = decode;
    private _formats: unknown[] = [];
    set possibleFormats(value: unknown[]) {
      this._formats = value;
      possibleFormats(value);
    }
    get possibleFormats(): unknown[] {
      return this._formats;
    }
    constructor() {
      readers.push(this);
    }
  }

  // Numeric enum with the reverse mapping ZXing ships, so the format-name
  // lookup in the implementation can be exercised.
  const BarcodeFormat: Record<string | number, string | number> = {
    EAN_8: 6,
    EAN_13: 7,
    UPC_A: 14,
    UPC_E: 15,
    6: "EAN_8",
    7: "EAN_13",
    14: "UPC_A",
    15: "UPC_E",
  };

  return { decode, possibleFormats, readers, BrowserMultiFormatReader, BarcodeFormat };
});

vi.mock("@zxing/browser", () => ({
  BrowserMultiFormatReader: zxing.BrowserMultiFormatReader,
  BarcodeFormat: zxing.BarcodeFormat,
}));

import {
  BarcodeCaptureError,
  startBarcodeCapture,
  type CapturedBarcode,
} from "../src/lib/barcodeCapture";

// --- fake native BarcodeDetector -------------------------------------------

interface FakeDetection {
  rawValue: string;
  format?: string;
}

let detectionQueue: FakeDetection[][];
let detectorInstances: Array<{
  detect: ReturnType<typeof vi.fn>;
  options?: { formats?: string[] };
}>;

class FakeBarcodeDetector {
  static getSupportedFormats = vi.fn(async () => ["ean_13", "ean_8", "upc_a", "upc_e"]);
  detect = vi.fn(async () => (detectionQueue.length ? detectionQueue.shift()! : []));
  options?: { formats?: string[] };

  constructor(options?: { formats?: string[] }) {
    this.options = options;
    detectorInstances.push(this as unknown as (typeof detectorInstances)[number]);
  }
}

// --- fake browser environment ----------------------------------------------

let getUserMedia: ReturnType<typeof vi.fn>;
let trackStop: ReturnType<typeof vi.fn>;
let videoPlay: ReturnType<typeof vi.fn>;
let stream: MediaStream;
let video: HTMLVideoElement;
let scheduledFrames: Map<number, () => void>;
let cancelledFrames: number[];

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function pumpFrame(): void {
  const pending = [...scheduledFrames.entries()];
  scheduledFrames.clear();
  for (const [, callback] of pending) callback();
}

async function ready(
  onCode: (code: CapturedBarcode) => void = vi.fn(),
  signal: AbortSignal = new AbortController().signal,
): Promise<void> {
  await expect(startBarcodeCapture(video, onCode, signal)).resolves.toBeUndefined();
}

beforeEach(() => {
  vi.clearAllMocks();
  detectionQueue = [];
  detectorInstances = [];
  scheduledFrames = new Map();
  cancelledFrames = [];
  zxing.decode.mockReset();
  zxing.possibleFormats.mockClear();
  zxing.readers.length = 0;
  FakeBarcodeDetector.getSupportedFormats.mockResolvedValue(["ean_13", "ean_8", "upc_a", "upc_e"]);

  trackStop = vi.fn();
  const track = { kind: "video", stop: trackStop } as unknown as MediaStreamTrack;
  stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;

  getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("BarcodeDetector", FakeBarcodeDetector);

  let nextFrameId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++nextFrameId;
    scheduledFrames.set(id, () => callback(0));
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    scheduledFrames.delete(id);
    cancelledFrames.push(id);
  });

  videoPlay = vi.fn().mockResolvedValue(undefined);
  video = {
    srcObject: null,
    muted: false,
    playsInline: false,
    play: videoPlay,
  } as unknown as HTMLVideoElement;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// --- camera lifecycle -------------------------------------------------------

it("does not ask for a camera at import time", () => {
  expect(getUserMedia).not.toHaveBeenCalled();
});

it("prefers the rear camera and resolves once the camera is live", async () => {
  await ready();

  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(getUserMedia).toHaveBeenCalledWith({
    audio: false,
    video: { facingMode: { ideal: "environment" } },
  });
  expect(videoPlay).toHaveBeenCalledTimes(1);
  expect(video.muted).toBe(true);
  expect(video.playsInline).toBe(true);
  expect(video.srcObject).toBe(stream);
  expect(trackStop).not.toHaveBeenCalled();
});

it("delivers one code and releases the camera and decoder on success", async () => {
  detectionQueue.push([{ rawValue: "0001234567890", format: "ean_13" }]);
  const onCode = vi.fn();
  await ready(onCode);

  pumpFrame();
  await flush();

  expect(onCode).toHaveBeenCalledTimes(1);
  expect(onCode).toHaveBeenCalledWith({ digits: "0001234567890", format: "ean13" });
  expect(trackStop).toHaveBeenCalledTimes(1);
  expect(video.srcObject).toBeNull();
  expect(scheduledFrames.size).toBe(0);
  expect(detectorInstances).toHaveLength(1);
  expect(detectorInstances[0].detect).toHaveBeenCalledTimes(1);
});

it("delivers at most one scan even with multiple detections and later frames", async () => {
  detectionQueue.push([
    { rawValue: "12345678", format: "ean_8" },
    { rawValue: "76543210", format: "upc_e" },
  ]);
  const onCode = vi.fn();
  await ready(onCode);

  pumpFrame();
  await flush();
  expect(onCode).toHaveBeenCalledTimes(1);
  expect(onCode).toHaveBeenCalledWith({ digits: "12345678", format: "ean8" });

  // Further decoder notifications must not reach the consumer or restart the loop.
  detectionQueue.push([{ rawValue: "036000291452", format: "upc_a" }]);
  detectionQueue.push([{ rawValue: "4006381333931", format: "ean_13" }]);
  pumpFrame();
  await flush();
  pumpFrame();
  await flush();

  expect(onCode).toHaveBeenCalledTimes(1);
  expect(detectorInstances[0].detect).toHaveBeenCalledTimes(1);
  expect(trackStop).toHaveBeenCalledTimes(1);
});

// --- format mapping ---------------------------------------------------------

describe("native format map", () => {
  it("requests ITF on mobile and ignores non-GTIN lengths", async () => {
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios" });
    FakeBarcodeDetector.getSupportedFormats.mockResolvedValue(["ean_13", "itf"]);
    detectionQueue.push([
      { rawValue: "12345678", format: "itf" },
      { rawValue: "00628110454447", format: "itf" },
    ]);
    const onCode = vi.fn();
    await ready(onCode);
    pumpFrame();
    await flush();
    expect(onCode).toHaveBeenCalledWith({ digits: "00628110454447", format: "gtin14" });
  });
  it.each([
    ["ean_8", "12345678", "ean8"],
    ["upc_e", "12345678", "upc_e"],
    ["upc_a", "036000291452", "upc12"],
    ["ean_13", "4006381333931", "ean13"],
  ] as const)("maps %s to %s", async (nativeFormat, digits, expected) => {
    detectionQueue.push([{ rawValue: digits, format: nativeFormat }]);
    const onCode = vi.fn();
    await ready(onCode);
    pumpFrame();
    await flush();
    expect(onCode).toHaveBeenCalledWith({ digits, format: expected });
  });

  it("keeps an unlabelled 8-digit code explicit by leaving format undefined", async () => {
    detectionQueue.push([{ rawValue: "00123456" }]);
    const onCode = vi.fn();
    await ready(onCode);
    pumpFrame();
    await flush();
    expect(onCode).toHaveBeenCalledWith({ digits: "00123456" });
  });

  it("still preserves digits when the declared format contradicts the length", async () => {
    detectionQueue.push([{ rawValue: "00123456", format: "ean_13" }]);
    const onCode = vi.fn();
    await ready(onCode);
    pumpFrame();
    await flush();
    expect(onCode).toHaveBeenCalledWith({ digits: "00123456" });
  });

  it("skips non-digit symbologies", async () => {
    detectionQueue.push([{ rawValue: "ABC-123", format: "code_128" }]);
    const onCode = vi.fn();
    await ready(onCode);
    pumpFrame();
    await flush();
    expect(onCode).not.toHaveBeenCalled();
    expect(trackStop).not.toHaveBeenCalled();
  });
});

// --- abort and cleanup ------------------------------------------------------

it("rejects an already-aborted signal without prompting for the camera", async () => {
  const controller = new AbortController();
  controller.abort();

  await expect(startBarcodeCapture(video, vi.fn(), controller.signal)).rejects.toMatchObject({
    name: "BarcodeCaptureError",
    reason: "aborted",
  });
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(trackStop).not.toHaveBeenCalled();
});

it("asks for the camera while the decoder is still loading, not after", async () => {
  let releaseFormats!: (formats: string[]) => void;
  FakeBarcodeDetector.getSupportedFormats.mockReturnValue(
    new Promise<string[]>((resolve) => { releaseFormats = resolve; }),
  );

  const promise = startBarcodeCapture(video, vi.fn(), new AbortController().signal);
  await flush();
  // The decoder is not ready, yet the camera has already been requested.
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(detectorInstances).toHaveLength(0);
  expect(videoPlay).not.toHaveBeenCalled();

  releaseFormats(["ean_13", "ean_8", "upc_a", "upc_e"]);
  await expect(promise).resolves.toBeUndefined();
  expect(videoPlay).toHaveBeenCalledTimes(1);
  expect(video.srcObject).toBe(stream);
});

it("stops a camera stream that arrives after an abort during decoder loading", async () => {
  let releaseFormats!: (formats: string[]) => void;
  FakeBarcodeDetector.getSupportedFormats.mockReturnValue(
    new Promise<string[]>((resolve) => { releaseFormats = resolve; }),
  );
  const controller = new AbortController();
  const promise = startBarcodeCapture(video, vi.fn(), controller.signal);
  await flush();
  controller.abort();
  await expect(promise).rejects.toMatchObject({ reason: "aborted" });

  releaseFormats(["ean_13"]);
  await flush();
  // The stream was granted in the meantime; it must be released, never shown.
  expect(trackStop).toHaveBeenCalledTimes(1);
  expect(videoPlay).not.toHaveBeenCalled();
  expect(video.srcObject).toBeNull();
});

it("rejects on abort before permission settles and stops the late stream", async () => {
  const lateStop = vi.fn();
  const lateTrack = { kind: "video", stop: lateStop } as unknown as MediaStreamTrack;
  const lateStream = {
    getTracks: () => [lateTrack],
    getVideoTracks: () => [lateTrack],
  } as unknown as MediaStream;
  let approve!: (value: MediaStream) => void;
  getUserMedia.mockReturnValue(new Promise<MediaStream>((resolve) => { approve = resolve; }));

  const controller = new AbortController();
  const onCode = vi.fn();
  const promise = startBarcodeCapture(video, onCode, controller.signal);
  await flush();
  expect(getUserMedia).toHaveBeenCalledTimes(1);

  controller.abort();
  await expect(promise).rejects.toMatchObject({ name: "BarcodeCaptureError", reason: "aborted" });

  approve(lateStream);
  await flush();

  expect(lateStop).toHaveBeenCalledTimes(1);
  expect(video.srcObject).toBeNull();
  expect(onCode).not.toHaveBeenCalled();
  expect(detectorInstances).toHaveLength(1);
  expect(detectorInstances[0].detect).not.toHaveBeenCalled();
  expect(scheduledFrames.size).toBe(0);
});

it("stops tracks, cancels the pending frame and stops decoding when aborted mid-scan", async () => {
  const controller = new AbortController();
  const onCode = vi.fn();
  await ready(onCode, controller.signal);

  const detect = detectorInstances[0].detect;
  pumpFrame();
  await flush();
  expect(detect).toHaveBeenCalledTimes(1);
  expect(scheduledFrames.size).toBe(1);

  controller.abort();
  await flush();

  expect(trackStop).toHaveBeenCalledTimes(1);
  expect(video.srcObject).toBeNull();
  expect(scheduledFrames.size).toBe(0);
  expect(cancelledFrames).toHaveLength(1);
  expect(onCode).not.toHaveBeenCalled();

  pumpFrame();
  await flush();
  expect(detect).toHaveBeenCalledTimes(1);
});

// --- predictable failures ---------------------------------------------------

it.each([
  ["NotAllowedError", "denied"],
  ["PermissionDeniedError", "denied"],
  ["SecurityError", "denied"],
  ["NotFoundError", "camera_start_failure"],
  ["NotReadableError", "camera_start_failure"],
  ["OverconstrainedError", "camera_start_failure"],
] as const)("maps getUserMedia %s to %s", async (name, reason) => {
  getUserMedia.mockRejectedValue(Object.assign(new Error("camera error"), { name }));
  await expect(startBarcodeCapture(video, vi.fn(), new AbortController().signal)).rejects.toMatchObject({
    name: "BarcodeCaptureError",
    reason,
  });
  expect(video.srcObject).toBeNull();
  expect(trackStop).not.toHaveBeenCalled();
});

it("rejects unsupported_platform when getUserMedia is unavailable", async () => {
  vi.stubGlobal("navigator", {});
  await expect(startBarcodeCapture(video, vi.fn(), new AbortController().signal)).rejects.toMatchObject({
    name: "BarcodeCaptureError",
    reason: "unsupported_platform",
  });
  expect(getUserMedia).not.toHaveBeenCalled();
});

it("rejects camera_start_failure and stops tracks when the stream cannot be played", async () => {
  videoPlay.mockRejectedValue(new Error("autoplay blocked"));
  await expect(startBarcodeCapture(video, vi.fn(), new AbortController().signal)).rejects.toMatchObject({
    name: "BarcodeCaptureError",
    reason: "camera_start_failure",
  });
  expect(trackStop).toHaveBeenCalledTimes(1);
  expect(video.srcObject).toBeNull();
});

it("rejects unavailable when the camera returns no video track", async () => {
  getUserMedia.mockResolvedValue({
    getTracks: () => [],
    getVideoTracks: () => [],
  } as unknown as MediaStream);
  await expect(startBarcodeCapture(video, vi.fn(), new AbortController().signal)).rejects.toMatchObject({
    name: "BarcodeCaptureError",
    reason: "unavailable",
  });
  expect(videoPlay).not.toHaveBeenCalled();
});

it("exposes the reason as a typed BarcodeCaptureError", async () => {
  getUserMedia.mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
  await expect(startBarcodeCapture(video, vi.fn(), new AbortController().signal)).rejects.toBeInstanceOf(
    BarcodeCaptureError,
  );
});

// --- ZXing runtime fallback -------------------------------------------------

describe("ZXing fallback", () => {
  beforeEach(() => {
    vi.stubGlobal("BarcodeDetector", undefined);
  });

  it("decodes locally with ZXing when BarcodeDetector is absent", async () => {
    zxing.decode.mockImplementation(() => ({
      getText: () => "00123456",
      getBarcodeFormat: () => 15, // UPC_E
    }));
    const onCode = vi.fn();
    await ready(onCode);

    expect(zxing.readers).toHaveLength(1);
    expect(zxing.possibleFormats).toHaveBeenCalledTimes(1);
    pumpFrame();
    await flush();

    expect(onCode).toHaveBeenCalledWith({ digits: "00123456", format: "upc_e" });
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(zxing.decode).toHaveBeenCalledTimes(1);
  });

  it.each([
    [6, "ean8", "12345678"],
    [7, "ean13", "4006381333931"],
    [14, "upc12", "036000291452"],
    [15, "upc_e", "12345678"],
  ] as const)("maps ZXing format %i to %s", async (zxingFormat, expected, digits) => {
    zxing.decode.mockImplementation(() => ({
      getText: () => digits,
      getBarcodeFormat: () => zxingFormat,
    }));
    const onCode = vi.fn();
    await ready(onCode);
    pumpFrame();
    await flush();
    expect(onCode).toHaveBeenCalledWith({ digits, format: expected });
  });

  it("keeps scanning when ZXing reports no code in a frame", async () => {
    zxing.decode
      .mockImplementationOnce(() => { throw new Error("NotFoundException"); })
      .mockImplementationOnce(() => ({
        getText: () => "036000291452",
        getBarcodeFormat: () => 14,
      }));
    const onCode = vi.fn();
    await ready(onCode);

    pumpFrame();
    await flush();
    expect(onCode).not.toHaveBeenCalled();
    expect(scheduledFrames.size).toBe(1);

    pumpFrame();
    await flush();
    expect(onCode).toHaveBeenCalledTimes(1);
    expect(onCode).toHaveBeenCalledWith({ digits: "036000291452", format: "upc12" });
  });
});
