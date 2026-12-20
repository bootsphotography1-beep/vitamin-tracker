/**
 * Mike — TypeScript bridge to the iOS app-local `MikeFoodVision` Capacitor
 * plugin (`native/ios/App/App/MikeFoodVisionPlugin.swift`).
 *
 * Mirrors `src/lib/nativeBarcode.ts` and `src/lib/appleHealth.ts`: zero extra
 * npm packages; reads `window.Capacitor.Plugins.MikeFoodVision` on iOS and
 * returns `undefined` cleanly on web.
 */
import type { AnchorId } from "./foodEstimator";

export type CameraPermissionState = "prompt" | "granted" | "denied" | "restricted" | "unavailable";

export interface VisionVisualCues {
  meanLuminance: number;
  centerLuminance: number;
  edgeLuminance: number;
  warmBrownRatio: number;
  paleCrumbRatio: number;
  greenRatio: number;
  crustContrast: number;
}

export interface VisionClassificationLabel {
  identifier: string;
  confidence: number;
}

export type VisionSegmentationMethod =
  | "foreground_mask"
  | "attention_saliency"
  | "default_frame";

export interface NativeFoodVisionAnalyzedResult {
  status: "analyzed";
  source: "camera" | "library";
  model: string;
  previewDataUrl?: string;
  /** JPEG at most `uploadMaxDimension` px, only when that option was passed (cloud photo log). */
  uploadDataUrl?: string;
  /** True when the camera cropped the shot to its square plate frame (see src/lib/plateFrame.ts). */
  framed?: boolean;
  labels: VisionClassificationLabel[];
  subjectAreaRatio: number;
  suggestedAnchorId: AnchorId;
  suggestedFineTunePercent: number;
  segmentationMethod: VisionSegmentationMethod;
  visualCues?: VisionVisualCues;
}

export type NativeFoodVisionCaptureResult =
  | NativeFoodVisionAnalyzedResult
  | { status: "cancelled" }
  | { status: "permission_denied"; permission?: CameraPermissionState; message?: string }
  | { status: "camera_unavailable"; permission?: CameraPermissionState; message?: string }
  | { status: "error"; message?: string };

/** One step of the package camera: the instruction at the top and the shape of the frame. */
export interface PackageCaptureStep {
  title: string;
  hint?: string;
  /** "label": a tall frame for the nutrition facts panel. "package": a wider frame for the front of the box. */
  shape: "label" | "package";
}

/** A package photo: a small preview for the screen and an upload copy (JPEG data URLs, no metadata). */
export interface PackagePhoto {
  previewDataUrl: string;
  uploadDataUrl: string;
}

export type NativePackageCaptureResult =
  | { status: "captured"; photos: PackagePhoto[] }
  /** The person tapped Type it in: the photos taken so far (maybe none). */
  | { status: "manual"; photos: PackagePhoto[] }
  | { status: "cancelled" }
  | { status: "permission_denied"; message?: string }
  | { status: "camera_unavailable"; message?: string }
  | { status: "error"; message?: string };

export interface NativeFoodVisionPlugin {
  captureAndEstimate(options: { source: "camera" | "library"; uploadMaxDimension?: number }): Promise<NativeFoodVisionCaptureResult>;
  /** One camera session for every step (label, then front of the package). Absent on builds before it shipped. */
  capturePackage?(options: { steps: PackageCaptureStep[]; uploadMaxDimension?: number; manualLabel?: string }): Promise<NativePackageCaptureResult>;
}

type NativeWindow = Window & {
  Capacitor?: {
    getPlatform?: () => string;
    Plugins?: { MikeFoodVision?: NativeFoodVisionPlugin };
  };
};

export function nativeFoodVisionPlugin(): NativeFoodVisionPlugin | undefined {
  if (typeof window === "undefined") return undefined;
  const capacitor = (window as NativeWindow).Capacitor;
  return capacitor?.getPlatform?.() === "ios" ? capacitor.Plugins?.MikeFoodVision : undefined;
}
