/** Model calls behind one interface: the paid Gemini API and Cloudflare
 *  Workers AI. Every call passes the provider policy first (fail closed). */

import { GEMMA_MODEL, type AiBinding } from "./env";
import type { FetchLike } from "./auth";
import { checkProviderPolicy, type ModelRoute } from "./shared/policy";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface JsonRequest {
  system: string;
  text: string;
  image?: { mime: string; base64: string };
  /** Extra images, sent after `image` (e.g. the label panel first, then the package front). */
  images?: Array<{ mime: string; base64: string }>;
  /** Gemini OpenAPI-subset schema. */
  geminiSchema: unknown;
  /** JSON Schema for Workers AI `response_format`. */
  jsonSchema: unknown;
  resolution?: "medium" | "high";
  /** Per-call deadline. */
  timeoutMs?: number;
  maxOutputTokens: number;
  workersMaxOutputTokens?: number;
  temperature?: number;
}

export interface JsonResult {
  text: string;
  usage: Usage;
  model: string;
  provider: "gemini" | "workers-ai";
  ms: number;
}

export interface ProviderDeps {
  fetch: FetchLike;
  ai?: AiBinding;
  geminiKey: string;
  geminiBillingTier: string;
  timeoutMs?: number;
  now?: () => number;
}

export class PolicyBlockedError extends Error {
  constructor(readonly reason: string) {
    super(`Provider blocked by policy: ${reason}`);
    this.name = "PolicyBlockedError";
  }
}

export class UpstreamError extends Error {
  constructor(readonly status: number) {
    super(`Upstream model error ${status}`);
    this.name = "UpstreamError";
  }
}

/** Only transport failures, timeouts, quota and service outages can switch providers.
 * Keep parsing, policy checks and request construction outside this boundary. */
export function isOutage(error: unknown): boolean {
  return error instanceof UpstreamError &&
    (error.status === 408 || error.status === 429 || (error.status >= 500 && error.status < 600));
}

async function transport<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    throw new UpstreamError(error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name) ? 504 : 502);
  }
}

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_RESPONSE_BYTES = 512 * 1024;

export function assertAllowed(route: ModelRoute, deps: Pick<ProviderDeps, "geminiBillingTier">): "gemini" | "workers-ai" {
  const verdict = checkProviderPolicy(route, { geminiBillingTier: deps.geminiBillingTier });
  if (!verdict.ok) throw new PolicyBlockedError(verdict.reason);
  return verdict.provider;
}

export function geminiJsonBody(request: JsonRequest): Record<string, unknown> {
  const parts: unknown[] = [{ text: request.text }];
  const images = [...(request.image ? [request.image] : []), ...(request.images ?? [])];
  for (const image of images) parts.push({ inline_data: { mime_type: image.mime, data: image.base64 } });
  return {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: request.temperature ?? 0.1,
      maxOutputTokens: request.maxOutputTokens,
      responseMimeType: "application/json",
      responseSchema: request.geminiSchema,
      ...(images.length ? { mediaResolution: request.resolution === "high" ? "MEDIA_RESOLUTION_HIGH" : "MEDIA_RESOLUTION_MEDIUM" } : {}),
    },
  };
}

async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  for (;;) {
    const { done, value } = await transport(() => reader.read());
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new UpstreamError(413);
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

/** Why Google refused (quota, billing, outage). Without this, the backup model hides it. 400s are left out: they can quote the request. */
async function logGeminiRefusal(model: string, response: Response): Promise<void> {
  if (response.status === 400) return;
  const error = await readCapped(response).then((text) => (JSON.parse(text) as { error?: { status?: unknown; message?: unknown } }).error).catch(() => undefined);
  console.warn(JSON.stringify({ event: "gemini_refused", model, http: response.status, status: String(error?.status ?? ""), message: String(error?.message ?? "").slice(0, 600) }));
}

interface GeminiPayload {
  error?: { code?: number };
  candidates?: { content?: { parts?: { text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { name?: string; args?: unknown } }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

export function geminiText(payload: GeminiPayload): string {
  return (payload.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (!part.thought && typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();
}

export function geminiUsage(payload: GeminiPayload): Usage {
  const meta = payload.usageMetadata ?? {};
  return {
    inputTokens: meta.promptTokenCount ?? 0,
    outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
  };
}

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new UpstreamError(504);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Workers AI's `ai.run` ignores AbortSignal, so bound it with a race that
 *  rejects on the deadline. Errors are normalized through `transport` so
 *  outage detection (`isOutage`) sees the same UpstreamError shapes as fetch. */
async function callAi<T>(ms: number, run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new UpstreamError(504)), ms);
  });
  try {
    return await Promise.race([transport(run), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Gemma defaults to thinking, which can exhaust the output budget before any JSON or reply. */
function workersOptions(model: string) {
  return model === GEMMA_MODEL ? { chat_template_kwargs: { enable_thinking: false } } : {};
}

/** Workers AI chat input for a vision or text model. */
export function workersAiInput(model: string, request: JsonRequest): Record<string, unknown> {
  const images = [...(request.image ? [request.image] : []), ...(request.images ?? [])];
  const dataUrls = images.map((image) => `data:${image.mime};base64,${image.base64}`);
  const legacyVision = /llama-3\.2-11b-vision/.test(model);
  const userContent = dataUrls.length && !legacyVision
    ? [{ type: "text", text: request.text }, ...dataUrls.map((url) => ({ type: "image_url", image_url: { url } }))]
    : request.text;
  return {
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: userContent },
    ],
    // The legacy vision model takes a single top-level image: the first one only.
    ...(legacyVision && dataUrls.length ? { image: dataUrls[0] } : {}),
    ...workersOptions(model),
    response_format: { type: "json_schema", json_schema: model === GEMMA_MODEL
      ? { name: "mike_result", schema: request.jsonSchema } : request.jsonSchema },
    max_tokens: request.workersMaxOutputTokens ?? request.maxOutputTokens,
    temperature: request.temperature ?? 0.1,
  };
}

export function workersAiText(result: unknown): string {
  const response = (result as { response?: unknown })?.response;
  if (typeof response === "string") return response.trim();
  if (response && typeof response === "object") return JSON.stringify(response);
  const choice = (result as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content;
  return typeof choice === "string" ? choice.trim() : "";
}

export function workersAiUsage(result: unknown): Usage {
  const usage = (result as { usage?: { prompt_tokens?: number; completion_tokens?: number } })?.usage ?? {};
  return { inputTokens: usage.prompt_tokens ?? 0, outputTokens: usage.completion_tokens ?? 0 };
}

export async function callJson(route: ModelRoute, request: JsonRequest, deps: ProviderDeps): Promise<JsonResult> {
  const provider = assertAllowed(route, deps);
  const now = deps.now ?? Date.now;
  const started = now();
  const timeout = Math.min(request.timeoutMs ?? Infinity, deps.timeoutMs ?? 30_000);
  if (provider === "gemini") {
    if (!deps.geminiKey) throw new PolicyBlockedError("missing_key");
    const payload = await withTimeout(timeout, async (signal) => {
      const body = JSON.stringify(geminiJsonBody(request));
      const response = await transport(() => deps.fetch(`${GEMINI_BASE}/${encodeURIComponent(route.model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": deps.geminiKey },
        body,
        redirect: "manual",
        signal,
      }));
      if (!response.ok) {
        await logGeminiRefusal(route.model, response);
        throw new UpstreamError(response.status);
      }
      return JSON.parse(await readCapped(response)) as GeminiPayload;
    });
    return { text: geminiText(payload), usage: geminiUsage(payload), model: route.model, provider, ms: now() - started };
  }
  if (!deps.ai) throw new PolicyBlockedError("missing_binding");
  const ai = deps.ai;
  const result = await callAi(timeout, () => ai.run(route.model, workersAiInput(route.model, request)));
  return { text: workersAiText(result), usage: workersAiUsage(result), model: route.model, provider, ms: now() - started };
}

/* --------------------------- Coach (tool calling) -------------------------- */

export interface ChatTurn {
  role: "user" | "model";
  parts: Array<
    | { text: string }
    | { functionCall: { name: string; args: unknown }; thoughtSignature?: string }
    | { functionResponse: { name: string; response: unknown } }
  >;
}

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: unknown;
}

export interface StreamChunk {
  text: string;
  calls: Array<{ name: string; args: unknown; thoughtSignature?: string }>;
  usage?: Usage;
}

/** Parse a Gemini `streamGenerateContent?alt=sse` body into chunks. */
export async function* parseGeminiSse(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let total = 0;
  for (;;) {
    const { done, value } = await transport(() => reader.read());
    if (value) {
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new UpstreamError(413);
      }
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
    }
    let index: number;
    while ((index = buffer.indexOf("\n\n")) >= 0 || (done && buffer.trim() && (index = buffer.length) >= 0)) {
      const event = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const data = event.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("");
      if (!data) continue;
      let payload: GeminiPayload;
      try {
        payload = JSON.parse(data) as GeminiPayload;
      } catch {
        continue;
      }
      if (payload.error) throw new UpstreamError(payload.error.code ?? 400);
      const parts = payload.candidates?.[0]?.content?.parts ?? [];
      const text = parts.map((part) => (!part.thought && typeof part.text === "string" ? part.text : "")).join("");
      // Gemini requires the opaque signature on the same function-call part next round.
      const calls = parts.flatMap(part => part.functionCall?.name ? [{
        name: part.functionCall.name, args: part.functionCall.args ?? {},
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
      }] : []);
      yield { text, calls, ...(payload.usageMetadata ? { usage: geminiUsage(payload) } : {}) };
    }
    if (done) break;
  }
}

export async function streamGeminiChat(
  model: string,
  system: string,
  turns: ChatTurn[],
  tools: ToolDeclaration[],
  deps: ProviderDeps,
  signal?: AbortSignal,
): Promise<AsyncGenerator<StreamChunk>> {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: turns,
    tools: [{ functionDeclarations: tools }],
    toolConfig: { functionCallingConfig: { mode: "AUTO" } },
    generationConfig: { temperature: 0.4, maxOutputTokens: 500 },
  });
  const deadline = signal ?? AbortSignal.timeout(deps.timeoutMs ?? 30_000);
  const response = await transport(() => deps.fetch(`${GEMINI_BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": deps.geminiKey },
    body,
    redirect: "manual",
    signal: deadline,
  }));
  if (!response.ok || !response.body) throw new UpstreamError(response.status);
  return parseGeminiSse(response.body);
}

/** Workers AI chat with tools (single response; the gateway re-streams it sentence by sentence). */
export async function workersAiChat(
  model: string,
  system: string,
  turns: ChatTurn[],
  tools: ToolDeclaration[],
  ai: AiBinding,
  timeoutMs = 30_000,
): Promise<StreamChunk> {
  const messages: Array<Record<string, unknown>> = [{ role: "system", content: system }];
  // Pair tool results with their calls in the Chat Completions format. Assign local
  // IDs so a prior Gemini round can also be replayed without its opaque signatures.
  let callId = 0;
  let resultId = 0;
  for (const turn of turns) {
    if (turn.role === "model") {
      const content = turn.parts.flatMap(p => "text" in p ? [p.text] : []).join("");
      const calls = turn.parts.flatMap(p => "functionCall" in p ? [{
        id: `call_${++callId}`, type: "function",
        function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args) },
      }] : []);
      messages.push({ role: "assistant", content, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const part of turn.parts) {
        if ("text" in part) messages.push({ role: "user", content: part.text });
        if ("functionResponse" in part) {
          messages.push({ role: "tool", tool_call_id: `call_${++resultId}`, content: JSON.stringify(part.functionResponse.response) });
        }
      }
    }
  }
  type ToolCall = { name?: string; arguments?: unknown; function?: { name?: string; arguments?: unknown } };
  const result = (await callAi(timeoutMs, () => ai.run(model, {
    messages,
    ...workersOptions(model),
    tools: tools.map((tool) => ({ type: "function", function: tool })),
    max_tokens: 500,
    temperature: 0.4,
  }))) as { choices?: Array<{ message?: { tool_calls?: ToolCall[] } }>; tool_calls?: ToolCall[] };
  const calls = (result.choices?.[0]?.message?.tool_calls ?? result.tool_calls ?? []).map((call) => {
    const name = call.name ?? call.function?.name ?? "";
    const raw = call.arguments ?? call.function?.arguments ?? {};
    let args: unknown = raw;
    if (typeof raw === "string") {
      try { args = JSON.parse(raw); } catch { args = {}; }
    }
    return { name, args };
  }).filter((call) => call.name);
  return { text: workersAiText(result), calls, usage: workersAiUsage(result) };
}
