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

export interface NativeFoodVisionPermissions {
  camera: CameraPermissionState;
  cameraHardwareAvailable: boolean;
  visionOnDeviceAvailable: boolean;
}

export interface VisionSubjectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeFoodVisionAnalyzedResult {
  status: "analyzed";
  source: "camera" | "library";
  model: string;
  previewDataUrl?: string;
  subjectCutoutDataUrl?: string;
  backdropColor?: string;
  subjectBounds?: VisionSubjectBounds;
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

export interface NativeFoodVisionPlugin {
  checkPermissions(): Promise<NativeFoodVisionPermissions>;
  requestCameraPermission(): Promise<NativeFoodVisionPermissions>;
  captureAndEstimate(options: { source: "camera" | "library" }): Promise<NativeFoodVisionCaptureResult>;
  analyzeImage(options: { base64: string }): Promise<NativeFoodVisionCaptureResult>;
  openAppSettings(): Promise<{ opened: boolean }>;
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
