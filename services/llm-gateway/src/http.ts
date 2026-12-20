/** HTTP helpers: JSON replies with generic, sentence-case messages, CORS for
 *  the Capacitor app origin, and a token-counts-only usage log. */

export function corsHeaders(origin: string | null, allowed: readonly string[]): Record<string, string> {
  if (!origin || !allowed.includes(origin)) return { vary: "origin" };
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type, x-mike-client",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-max-age": "600",
    vary: "origin",
  };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export const ERRORS = {
  unauthorized: { status: 401, message: "Sign in to use this." },
  bad_request: { status: 400, message: "That request couldn’t be read." },
  too_large: { status: 413, message: "That photo is too large. Try again." },
  unsupported_image: { status: 415, message: "Send a JPEG, PNG or WebP photo." },
  user_cap: { status: 429, message: "You’ve reached today’s limit. It resets tomorrow." },
  global_cap: { status: 503, message: "This is busy right now. Try again later." },
  provider_blocked: { status: 503, message: "This isn’t available right now." },
  upstream: { status: 502, message: "Couldn’t finish that. Try again." },
  not_found: { status: 404, message: "Not found." },
} as const;

export type ErrorCode = keyof typeof ERRORS;

export function fail(code: ErrorCode, headers: Record<string, string> = {}): Response {
  const { status, message } = ERRORS[code];
  return json({ error: { code, message } }, status, headers);
}

export interface UsageLine {
  route: "photo-log" | "type-log" | "coach" | "label-scan";
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  escalated?: boolean;
  ms: number;
  status: "ok" | "error" | "blocked" | "capped";
}

/** The only thing the gateway logs: token counts and timings. Never images, text, user ids or health values. */
export function logUsage(line: UsageLine, sink: (message: string) => void = console.log): void {
  const safe: UsageLine = {
    route: line.route,
    provider: line.provider,
    model: line.model,
    inputTokens: Math.max(0, Math.round(line.inputTokens)),
    outputTokens: Math.max(0, Math.round(line.outputTokens)),
    ms: Math.max(0, Math.round(line.ms)),
    status: line.status,
    ...(line.escalated ? { escalated: true } : {}),
  };
  sink(JSON.stringify({ usage: safe }));
}

/** Read a request body with a hard byte cap. */
export async function readJsonCapped(request: Request, maxBytes: number): Promise<Record<string, unknown> | "too_large" | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return "too_large";
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return "too_large";
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
