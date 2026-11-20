// Portable, server-only HTTP route for headless barcode lookup.
//
// This module uses only Web-standard `Request` / `Response` / `fetch`, so the
// same handler runs in Node (via scripts/serve-barcode.mjs), Deno, Workers or
// any edge runtime. It NEVER imports client code and NEVER reads
// `import.meta.env`: the USDA key comes from a server-only environment map and
// is never logged, returned or echoed in an error.
//
// ── Contract ─────────────────────────────────────────────────────────────────
// GET /barcode?code=<digits>&format=<optional>
//   200 { status: "match", foods: Food[] }  — exact gtinUpc matches; the caller
//       MUST present these as explicit choices, never auto-pick the first one.
//   200 { status: "not-found" }             — genuine no exact match (keyword
//       hits may exist, but none matched the barcode exactly).
//   400 { status: "invalid", ... }          — malformed code / bad request.
//   503 { status: "unavailable", ... }      — no USDA key configured on server.
//   502 { status: "unavailable", ... }      — upstream/network failure.
// GET /health  -> { ok: true, configured: boolean }  (never the key itself)
//
// The lookup is the documented USDA FDC Branded KEYWORD SEARCH followed by an
// EXACT canonical GTIN-14 comparison of the returned `gtinUpc` values. An
// explicitly declared UPC-E is expanded to its UPC-A with the verified GS1
// table: the printed code is retained for display, while the expanded UPC-A is
// the search term and the canonical identity. An explicitly declared EAN-8 is
// matched against exact or zero-padded eight-digit provider values.

import { canonicalizeProductBarcode, matchesProductBarcode, type BarcodeFormat } from "./gtin";
import {
  USDA_FDC_BASE_URL,
  fdcSearchItemToFood,
  parseFdcSearchItems,
  readUsdaApiKey,
  type BarcodeFoodRecord,
} from "./providers";

/** Server environment. Only `USDA_API_KEY` is read; all other keys are ignored. */
export interface BarcodeRouteEnv {
  USDA_API_KEY?: string | undefined;
  [key: string]: string | undefined;
}

export interface BarcodeRouteOptions {
  /** Injectable for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function invalid(reason: string, message: string): Response {
  return json({ status: "invalid", reason, message }, 400);
}

function unavailable(message: string, status: number): Response {
  return json({ status: "unavailable", message }, status);
}

const FORMATS: BarcodeFormat[] = ["ean8", "upc12", "ean13", "gtin14", "upc_e"];

function dedupeByFdcId(foods: BarcodeFoodRecord[]): BarcodeFoodRecord[] {
  const seen = new Set<number>();
  const out: BarcodeFoodRecord[] = [];
  for (const food of foods) {
    if (seen.has(food.fdcId)) continue;
    seen.add(food.fdcId);
    out.push(food);
  }
  return out;
}

/**
 * Handle one barcode HTTP request. `env` is the SERVER environment; passing a
 * client/env object that contains a `VITE_*` key has no effect on this route.
 */
export async function handleBarcodeRequest(
  request: Request,
  env: BarcodeRouteEnv = {},
  options: BarcodeRouteOptions = {},
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== "GET") {
    return invalid("method_not_allowed", "only GET is supported");
  }

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return invalid("bad_request", "malformed request URL");
  }

  if (url.pathname === "/health" || url.pathname === "/barcode/health") {
    return json({ ok: true, configured: readUsdaApiKey(env) !== null });
  }
  if (url.pathname !== "/barcode") {
    return invalid("not_found_route", "unknown path; use /barcode");
  }

  const code = url.searchParams.get("code") ?? "";
  const formatParam = url.searchParams.get("format");
  if (formatParam && !FORMATS.includes(formatParam as BarcodeFormat)) {
    return invalid("ambiguous_format", "unsupported barcode format");
  }
  const scan = canonicalizeProductBarcode(code, formatParam ? { format: formatParam as BarcodeFormat } : {});
  if (!scan.ok) {
    return invalid(scan.reason, scan.message);
  }

  const key = readUsdaApiKey(env);
  if (!key) {
    return unavailable("barcode lookup is not configured on this server", 503);
  }

  const params = new URLSearchParams();
  params.set("api_key", key);
  params.set("dataType", "Branded");
  params.set("pageSize", "25");
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  // USDA sometimes indexes a consumer code only with its leading padding.
  // Each term is another spelling of the same GTIN-14, including the expanded
  // UPC-A of a declared UPC-E. Every candidate still gets an exact comparison.
  const gtin = scan.canonicalGtin14;
  const terms = new Set([scan.searchTerm, gtin]);
  if (gtin.startsWith("00") && scan.format !== "ean8") terms.add(gtin.slice(2));
  if (gtin.startsWith("0") && scan.format !== "ean8") terms.add(gtin.slice(1));
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(7500)]);
  for (const term of terms) {
    params.set("query", term);
    const upstreamUrl = `${USDA_FDC_BASE_URL}/foods/search?${params.toString()}`;
    let upstream: Response;
    try {
      upstream = await fetchImpl(upstreamUrl, { method: "GET", headers: { accept: "application/json" }, signal });
    } catch {
      return unavailable("food data provider could not be reached", 502);
    }
    if (!upstream.ok) return unavailable("food data provider returned an error", 502);

    let body: unknown;
    try {
      body = await upstream.json();
    } catch {
      return unavailable("food data provider returned an unreadable response", 502);
    }
    const items = parseFdcSearchItems(body);
    if (items === null) return unavailable("food data provider returned an unexpected payload shape", 502);
    const matches: BarcodeFoodRecord[] = [];
    for (const item of items) {
      if (!item || !matchesProductBarcode(scan, item.gtinUpc)) continue;
      const food = fdcSearchItemToFood(item);
      if (food) matches.push(food);
    }
    if (matches.length > 0) return json({ status: "match", foods: dedupeByFdcId(matches) });
  }

  return json({ status: "not-found" });
}
