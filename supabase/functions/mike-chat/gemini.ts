/** Native Gemini `generateContent` calls for Mike's photo scan and recipe
 *  search. The chat coach keeps the OpenAI-compatible path in index.ts; these
 *  modes need what only the native API offers: image parts, response schemas
 *  and the Google Search tool. */

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface GeminiCall {
  apiKey: string;
  model: string;
  timeoutMs: number;
  fetch: FetchLike;
}

export type GeminiPart =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

export interface GeminiRequest {
  system: string;
  parts: GeminiPart[];
  /** OpenAPI-style schema; forces a JSON reply. Not combined with search. */
  schema?: Record<string, unknown>;
  /** Lets Gemini search Google; the reply then cites web sources. */
  googleSearch?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface GeminiResult {
  text: string;
  /** Web pages the grounded answer drew on (grounding chunk URIs). */
  sources: string[];
}

export class GeminiTimeoutError extends Error {
  constructor() {
    super("Gemini request timed out");
    this.name = "GeminiTimeoutError";
  }
}

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_RESPONSE_BYTES = 512 * 1024;

export function geminiEndpoint(model: string): string {
  return `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
}

export function buildGeminiBody(request: GeminiRequest): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {
    temperature: request.temperature ?? 0.2,
    maxOutputTokens: request.maxOutputTokens ?? 1200,
  };
  if (request.schema && !request.googleSearch) {
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseSchema = request.schema;
  }
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: [{ role: "user", parts: request.parts }],
    generationConfig,
  };
  if (request.googleSearch) body.tools = [{ google_search: {} }];
  return body;
}

export function parseGeminiPayload(payload: unknown): GeminiResult {
  const candidate = (payload as { candidates?: unknown[] })?.candidates?.[0] as
    | { content?: { parts?: { text?: unknown; thought?: boolean }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri?: unknown } }[] } }
    | undefined;
  const text = (candidate?.content?.parts ?? [])
    .map((part) => (!part?.thought && typeof part?.text === "string" ? part.text : ""))
    .join("")
    .trim();
  const sources = (candidate?.groundingMetadata?.groundingChunks ?? [])
    .map((chunk) => chunk?.web?.uri)
    .filter((uri): uri is string => typeof uri === "string" && uri.startsWith("https://"));
  return { text, sources };
}

async function readCapped(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("Gemini response too large");
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

export async function callGemini(call: GeminiCall, request: GeminiRequest): Promise<GeminiResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), call.timeoutMs);
  try {
    const response = await call.fetch(geminiEndpoint(call.model), {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": call.apiKey },
      body: JSON.stringify(buildGeminiBody(request)),
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Gemini request failed with HTTP ${response.status}`);
    return parseGeminiPayload(JSON.parse(await readCapped(response, MAX_RESPONSE_BYTES)));
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new GeminiTimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** The first JSON object in a model reply (tolerates code fences and prose). */
export function firstJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
