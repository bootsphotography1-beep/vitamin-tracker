/**
 * The square plate frame for photo logging. Only what sits inside the frame
 * is sent to Mike's photo check, so other plates, drinks and table clutter
 * stay out of the estimate.
 *
 * The iPhone camera draws the same frame in its viewfinder and crops the shot
 * to it (`MikeFoodVisionPlugin.swift`, `MikePlateCamera.frameFraction`). A
 * photo from the library arrives whole: the person frames it here, and
 * `cropToFrame` cuts that square before the upload is resized.
 *
 * Geometry: the frame is a centred square whose side is FRAME_FRACTION of the
 * stage. At zoom 1 the photo covers the stage, so the frame spans
 * FRAME_FRACTION of the photo's short edge. Zooming out to FRAME_FRACTION lets
 * the frame take the whole short edge. The view is kept in photo terms
 * (zoom + frame centre as a fraction of the photo), so it doesn't depend on
 * how big the stage is drawn.
 */
import { UPLOAD_LONG_EDGE } from "./llmGateway";

/** Frame side as a share of the stage (and of the camera preview's width). */
export const FRAME_FRACTION = 0.88;
export const MAX_ZOOM = 4;
/** Long edge requested from the iPhone for a photo that still needs framing. */
export const FRAME_SOURCE_EDGE = 1024;

export interface FrameView {
  zoom: number;
  /** Frame centre, 0..1 across the photo's width. */
  cx: number;
  /** Frame centre, 0..1 down the photo's height. */
  cy: number;
}

export interface Size { width: number; height: number }

/** A square in photo pixels. */
export interface CropRect { x: number; y: number; side: number }

export const DEFAULT_VIEW: FrameView = { zoom: 1, cx: 0.5, cy: 0.5 };

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Frame side in photo pixels for a zoom. */
function frameSide(zoom: number, size: Size): number {
  return (FRAME_FRACTION * Math.min(size.width, size.height)) / zoom;
}

/** Keep the zoom in range and the frame inside the photo. */
export function clampView(view: FrameView, size: Size): FrameView {
  if (!(size.width > 0 && size.height > 0)) return DEFAULT_VIEW;
  const zoom = clamp(Number.isFinite(view.zoom) ? view.zoom : 1, FRAME_FRACTION, MAX_ZOOM);
  const half = frameSide(zoom, size) / 2;
  const cx = clamp((Number.isFinite(view.cx) ? view.cx : 0.5) * size.width, half, size.width - half) / size.width;
  const cy = clamp((Number.isFinite(view.cy) ? view.cy : 0.5) * size.height, half, size.height - half) / size.height;
  return { zoom, cx, cy };
}

/** The square, in photo pixels, that the frame covers. Always inside the photo. */
export function cropRect(view: FrameView, size: Size): CropRect {
  const fitted = clampView(view, size);
  const side = Math.min(frameSide(fitted.zoom, size), size.width, size.height);
  const x = clamp(fitted.cx * size.width - side / 2, 0, size.width - side);
  const y = clamp(fitted.cy * size.height - side / 2, 0, size.height - side);
  return { x: Math.round(x), y: Math.round(y), side: Math.max(1, Math.floor(Math.min(side, size.width - Math.round(x), size.height - Math.round(y)))) };
}

/** Stage pixels per photo pixel. */
export function stageScale(view: FrameView, size: Size, stage: number): number {
  return (view.zoom * stage) / Math.min(size.width, size.height);
}

/** Where the photo sits on a square stage of `stage` px: its top-left corner and scale. */
export function photoPlacement(view: FrameView, size: Size, stage: number): { left: number; top: number; scale: number } {
  const fitted = clampView(view, size);
  const scale = stageScale(fitted, size, stage);
  return { left: stage / 2 - fitted.cx * size.width * scale, top: stage / 2 - fitted.cy * size.height * scale, scale };
}

/** Drag by (dx, dy) stage pixels: the photo follows the finger, so the frame moves the other way. */
export function panView(view: FrameView, dx: number, dy: number, size: Size, stage: number): FrameView {
  const scale = stageScale(view, size, stage);
  if (!(scale > 0)) return view;
  return clampView({ ...view, cx: view.cx - dx / (scale * size.width), cy: view.cy - dy / (scale * size.height) }, size);
}

/** Zoom by `factor`, keeping the photo point under (px, py) stage pixels still. Defaults to the stage centre. */
export function zoomView(view: FrameView, factor: number, size: Size, stage: number, px = stage / 2, py = stage / 2): FrameView {
  const before = stageScale(view, size, stage);
  const zoom = clamp(view.zoom * factor, FRAME_FRACTION, MAX_ZOOM);
  const after = stageScale({ ...view, zoom }, size, stage);
  if (!(before > 0 && after > 0)) return view;
  // The photo point under the pointer, in photo pixels, before and after.
  const offsetX = (px - stage / 2) / before - (px - stage / 2) / after;
  const offsetY = (py - stage / 2) / before - (py - stage / 2) / after;
  return clampView({ zoom, cx: view.cx + offsetX / size.width, cy: view.cy + offsetY / size.height }, size);
}

/** True when the view is the untouched default (the frame centred at zoom 1). */
export function isDefaultView(view: FrameView): boolean {
  return Math.abs(view.zoom - 1) < 1e-3 && Math.abs(view.cx - 0.5) < 1e-3 && Math.abs(view.cy - 0.5) < 1e-3;
}

function dataUrlBlob(dataUrl: string): Blob {
  const match = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) throw new Error("Not an image data URL");
  const binary = atob(match[2].replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1] });
}

/**
 * Cut the framed square out of a photo and re-encode it at most `maxEdge` px
 * a side (WebP when the WebView has it, JPEG otherwise). The canvas writes
 * fresh pixels, so no EXIF or location data survives. Throws when the photo
 * can't be decoded or drawn: the caller must not fall back to the whole frame.
 */
export async function cropToFrame(source: string, view: FrameView, maxEdge = UPLOAD_LONG_EDGE): Promise<{ dataUrl: string; size: number }> {
  if (typeof createImageBitmap !== "function") throw new Error("Image decoding unavailable");
  const bitmap = await createImageBitmap(dataUrlBlob(source));
  try {
    const rect = cropRect(view, { width: bitmap.width, height: bitmap.height });
    const size = Math.max(1, Math.round(Math.min(rect.side, maxEdge)));
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, rect.x, rect.y, rect.side, rect.side, 0, 0, size, size);
    const webp = canvas.toDataURL("image/webp", 0.82);
    return { dataUrl: webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.82), size };
  } finally {
    bitmap.close?.();
  }
}
