import { t } from "../i18n";
import { takeVoiceSlot, VOICE_LIMIT_MESSAGE } from "./voiceQuota";
/**
 * Mike's LLM gateway client (services/llm-gateway): one Cloudflare Worker for
 * /photo-log, /label-scan, /type-log and /coach. Provider keys live only in the Worker; the
 * app sends the signed-in person's Supabase token and nothing else secret.
 *
 * Nothing leaves the iPhone unless all of these hold:
 *   - VITE_LLM_GATEWAY_URL is set (https only),
 *   - the person is signed in with a real account,
 *   - they allowed cloud AI (src/lib/aiConsent.ts asks first).
 * The Worker strips photo metadata again and never logs photos or food text.
 */
import { getAiConsent, getPhotoConsent, requestAiConsent, type AiRequestScope } from "./aiConsent";
import { coachChatEnabled, gatewayTextEnabled } from "./mikeFeatures";
import { getAccessCredentials, readRefreshableSession } from "./supabaseAuth";
import { sanitizeCaption } from "../../services/llm-gateway/src/shared/vision";
import { parseCoachEvent, type CoachEvent, type CoachSnapshot } from "../../services/llm-gateway/src/shared/coach";
import type { HiddenKey } from "../../services/llm-gateway/src/shared/hidden";
import { preferredLabelRegion } from "./labelRegion";
import { webRoutingAvailable } from "./webRoutes";
import type { LabelScanReply } from "../../services/llm-gateway/src/shared/labelScan";

export type { CoachEvent, CoachSnapshot } from "../../services/llm-gateway/src/shared/coach";
export type { LabelScanReply } from "../../services/llm-gateway/src/shared/labelScan";

/* ------------------------------- Responses ------------------------------- */

export interface GatewayMacros { kcal: number; protein_g: number; carbs_g: number; fat_g: number }

export interface GatewayFood {
  source: "usda" | "openfoodfacts";
  /** "usda-<fdcId>" or "off-<barcode>". */
  id: string;
  fdcId?: number;
  barcode?: string;
  description: string;
  dataType?: string;
  brand?: string;
  per100g: GatewayMacros;
}

export interface PhotoItem {
  name: string;
  preparation: string;
  /** Pieces in the photo; 0 or missing when the food isn't counted in pieces. */
  count?: number;
  /** False for food beside the main plate (another dish, a drink on the table). */
  main?: boolean;
  estimated_grams: number;
  portion_hint: string;
  portion_uncertain?: boolean;
  confidence: number;
  usda_query: string;
  food: GatewayFood | null;
  macros: GatewayMacros | null;
  fromCaption?: boolean;
}

export interface PhotoAddition {
  key: HiddenKey;
  label: string;
  grams: number;
  portion: string;
  usdaQuery: string;
  food: GatewayFood | null;
  macros: GatewayMacros | null;
  /** Hidden-ingredient prompts carry a sentence-case question. */
  reason?: string;
}

export interface PhotoLogReply {
  items: PhotoItem[];
  captionItems: PhotoAddition[];
  hidden: PhotoAddition[];
  totals: GatewayMacros;
  model: string;
  escalated: boolean;
  latencyMs: number;
}

export interface TypeLogReply {
  foods: Array<{ name: string; estimated_grams: number; usda_query: string; packaged: boolean; food: GatewayFood | null }>;
  exercises: Array<{ name: string; sets: number; reps: number; weight_kg: number }>;
  model: string;
}

export class GatewayError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "GatewayError";
  }
}

/* ------------------------------- Routing -------------------------------- */

/** The configured gateway origin, or null. Only https (plus localhost in dev). */
export function gatewayUrl(): string | null {
  const raw = (import.meta.env.VITE_LLM_GATEWAY_URL as string | undefined)?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = import.meta.env.DEV && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    if (url.protocol !== "https:" && !local) return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Synchronous availability check for UI: configured, signed in with a real
 *  account, and cloud AI not turned off. Requests check their own scope before sending.
 *  Typed logs and labels use the gateway only while `gatewayTextEnabled()`. */
export function gatewayAvailable(): boolean {
  return gatewayTextEnabled() && getAiConsent() !== "declined" && reachable();
}

/** The same check for meal photos, which have their own consent. */
export function photoGatewayAvailable(): boolean {
  return getPhotoConsent() !== "declined" && reachable();
}

function reachable(): boolean {
  if (!gatewayUrl()) return false;
  const session = readRefreshableSession();
  return !!session && !session.accessToken.startsWith("local-");
}

interface Route { url: string; token: string }

/** The route for a request, after consent. Null means stay on the iPhone. */
async function gatewayRoute(scope: AiRequestScope): Promise<Route | null> {
  const url = gatewayUrl();
  if (!url || getAiConsent() === "declined") return null;
  if (scope === "ask" ? !coachChatEnabled() : scope !== "mealPhoto" && !gatewayTextEnabled()) return null;
  const credentials = await getAccessCredentials().catch(() => null);
  if (!credentials || credentials.accessToken.startsWith("local-")) return null;
  if (!(await requestAiConsent(scope))) return null;
  return { url, token: credentials.accessToken };
}

async function post(route: Route, path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(route.url + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${route.token}` },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new GatewayError(t("You’re offline. Check your connection and try again."), 0, "network");
  }
  if (response.ok) return response;
  let message = t("Something went wrong. Try again.");
  let code = "error";
  try {
    const data = (await response.json()) as { error?: { code?: string; message?: string } };
    if (typeof data.error?.message === "string" && data.error.message.length < 160) message = data.error.message;
    if (typeof data.error?.code === "string") code = data.error.code;
  } catch {
    // Keep the generic message.
  }
  throw new GatewayError(message, response.status, code);
}

/* -------------------------------- Photos -------------------------------- */

/** Long edge for plate photos. About 768 px keeps Gemini at its lowest image
 *  token tier at medium resolution while portions stay readable. */
export const UPLOAD_LONG_EDGE = 768;

/** Re-encode an image at most `maxEdge` px on its long edge, as WebP when the
 *  WebView supports it and JPEG otherwise. Re-encoding through a canvas also
 *  drops EXIF and location metadata before anything is sent. */
export async function resizeForUpload(source: string | Blob | HTMLCanvasElement, maxEdge = UPLOAD_LONG_EDGE, byteLimit = Infinity): Promise<string> {
  const bitmap = source instanceof HTMLCanvasElement ? source
    : await createImageBitmap(typeof source === "string" ? dataUrlBlob(source) : source);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(bitmap, 0, 0, width, height);
    // Dense labels need detail, but a noisy capture can exceed the server's byte cap.
    for (const quality of [maxEdge > 1024 ? 0.9 : 0.82, 0.76, 0.6, 0.42]) {
      const webp = canvas.toDataURL("image/webp", quality);
      const url = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", quality);
      if (url.startsWith("data:image/") && url.length - url.indexOf(",") - 1 <= Math.floor(byteLimit / 3) * 4) return url;
    }
    throw new Error("Image too large");
  } finally {
    if ("close" in bitmap) bitmap.close?.();
  }
}

/** Decode a base64 image data URL without a network-style fetch. */
function dataUrlBlob(dataUrl: string): Blob {
  const match = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) throw new Error("Not an image data URL");
  const binary = atob(match[2].replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1] });
}

export interface PhotoLogRequest {
  /** A data URL (already resized for upload). */
  image: string;
  caption?: string;
  mealSlot?: string;
  signal?: AbortSignal;
}

/** Null when the gateway is off or the person kept AI on the iPhone. */
export async function photoLog(request: PhotoLogRequest): Promise<PhotoLogReply | null> {
  const route = await gatewayRoute("mealPhoto");
  if (!route) return null;
  const caption = sanitizeCaption(request.caption ?? "");
  const response = await post(route, "/photo-log", {
    image: { data: request.image },
    ...(caption ? { caption } : {}),
    ...(request.mealSlot ? { mealSlot: request.mealSlot } : {}),
  }, request.signal);
  return (await response.json()) as PhotoLogReply;
}

/* ------------------------------ Label scan ------------------------------ */

export interface LabelScanClientRequest {
  /** Only the package camera can authorize this upload without a saved grant. */
  confirmedScan?: boolean;
  /** The nutrition facts panel, as an image data URL already resized for upload. */
  label: string;
  /** The front of the package (name, brand, category), same format. */
  front?: string;
  /** The scanned barcode, only echoed back. */
  barcode?: string;
  signal?: AbortSignal;
}

/** Read a packaged food's label. Null when the gateway is off or the person kept AI on the iPhone. */
export async function labelScan(request: LabelScanClientRequest): Promise<LabelScanReply | null> {
  const route = await gatewayRoute(request.confirmedScan ? "confirmedScan" : "foodLog");
  if (!route) return null;
  const barcode = request.barcode?.replace(/\D/g, "").slice(0, 14);
  const response = await post(route, "/label-scan", {
    label: { data: request.label },
    ...(!webRoutingAvailable() ? { region: preferredLabelRegion() } : {}),
    ...(request.front ? { front: { data: request.front } } : {}),
    ...(barcode ? { barcode } : {}),
  }, request.signal);
  return (await response.json()) as LabelScanReply;
}

/* ------------------------------ Type to log ----------------------------- */

export async function typeLog(text: string, signal?: AbortSignal): Promise<TypeLogReply | null> {
  const route = await gatewayRoute("foodLog");
  if (!route) return null;
  if (!takeVoiceSlot("cloud")) throw new GatewayError(VOICE_LIMIT_MESSAGE, 429, "user_cap");
  const response = await post(route, "/type-log", { text: text.slice(0, 300) }, signal);
  return (await response.json()) as TypeLogReply;
}

/* --------------------------------- Coach -------------------------------- */

/** Read an SSE body into Coach events. Tolerates `\r\n`, lone `\r`, and chunks
 *  split at any byte — including inside a `\r\n` pair or a multi-byte character. */
export async function* readCoachStream(body: ReadableStream<Uint8Array>): AsyncGenerator<CoachEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      // Normalize line endings across chunk boundaries. A trailing `\r` is held
      // back until the next read so a `\r\n` split between chunks still
      // collapses to a single `\n` rather than leaving a stray `\r` that hides
      // the blank-line event separator.
      let end = buffer.length;
      if (!done && buffer.endsWith("\r")) end -= 1;
      buffer = buffer.slice(0, end).replace(/\r\n/g, "\n").replace(/\r/g, "\n") + buffer.slice(end);

      let split = buffer.indexOf("\n\n");
      while (split >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const data = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
        const event = data ? parseCoachEvent(data) : null;
        if (event) yield event;
        split = buffer.indexOf("\n\n");
      }
      if (done) {
        completed = true;
        // Flush a final event that arrived without a trailing blank line.
        const data = buffer.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
        const event = data ? parseCoachEvent(data) : null;
        if (event) yield event;
        return;
      }
    }
  } finally {
    // Cancel the underlying stream when the consumer stops early (retract,
    // unmount, error) so the connection is not left hanging.
    if (!completed) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Stream a Coach reply. Null when the gateway is off or AI stays on the iPhone. */
export async function coachStream(
  message: string,
  date: string,
  snapshot: CoachSnapshot,
  signal?: AbortSignal,
): Promise<AsyncGenerator<CoachEvent> | null> {
  const route = await gatewayRoute("ask");
  if (!route) return null;
  const response = await post(route, "/coach", { message: message.slice(0, 1000), date, snapshot }, signal);
  if (!response.body) throw new GatewayError(t("Something went wrong. Try again."), response.status, "empty");
  return readCoachStream(response.body);
}
