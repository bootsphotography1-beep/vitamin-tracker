/** Mobile product lookup. Only exact, usable OFF hits enter the shared cache. */
import { corsHeaders, envGet, hasPublicKey, json, type Env, type FetchLike } from "../_shared/edge.ts";
import { normalizeCode, searchSpellings, createRateLimiter, type RateLimiter } from "../_shared/gtin.ts";
import { fillFoodEnergy } from "../_shared/foodEnergy.ts";
import { mapOffProduct, type OffItem } from "./off.ts";

const fields = "code,product_name,product_name_en,product_name_fr,generic_name,brands,ingredients_text,countries_tags,categories_tags,nutriments,serving_size,serving_quantity,serving_quantity_unit,nutrition_data_per";
// OFF product reads are limited by egress IP. Per-isolate backstop, also stop immediately on 429.
const quota = createRateLimiter(15, 60_000);
const active = new Map<string, Promise<OffItem | null>>();
interface Options {
  env: Env;
  fetch?: FetchLike;
  limiter?: RateLimiter;
  now?: () => number;
  schedule?: (work: Promise<unknown>) => void;
}

async function timed<T>(ms: number, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await run(controller.signal); } finally { clearTimeout(timer); }
}

async function live(options: Options, code: Extract<ReturnType<typeof normalizeCode>, { ok: true }>) {
  const terms = searchSpellings(code).sort((a, b) => Number(b.length === 13) - Number(a.length === 13));
  if (code.gtin14.startsWith("000000") && !code.isEan8) terms.push(code.gtin14.slice(6));
  return timed(3800, async signal => {
    for (const term of terms) {
      if (!(options.limiter ?? quota).allow("egress", (options.now ?? Date.now)())) break;
      const res = await (options.fetch ?? fetch)(`https://world.openfoodfacts.org/api/v2/product/${term}.json?fields=${fields}`, {
        headers: { accept: "application/json", "user-agent": "Mike/1.0 (https://github.com/bootsphotography1-beep/vitamin-tracker)" },
        signal,
      });
      if (res.status === 404) { await res.body?.cancel(); continue; }
      if (!res.ok) break;
      const data = await res.json();
      if (data?.status === 0) continue;
      if (data?.status !== 1 || !data.product) break;
      const product = data.product;
      const item = mapOffProduct({ ...product, code: product.code ?? data.code }, code.gtin14);
      if (item) return item;
    }
    return null;
  });
}

export async function handleRequest(request: Request, options: Options): Promise<Response> {
  const { env } = options;
  const cors = corsHeaders(request, env, "OFF_BARCODE_ALLOWED_ORIGINS");
  const reply = (status: number, body: unknown) => json(status, body, cors);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply(405, { status: "error" });
  if (!hasPublicKey(request, env)) return reply(401, { status: "error" });
  let raw: unknown;
  try {
    const body = await request.text();
    if (body.length <= 1024) raw = JSON.parse(body)?.code;
  } catch { /* rejected below */ }
  const code = normalizeCode(raw);
  if (!code.ok) return reply(400, { status: "invalid", reason: code.reason });
  const gtin = code.gtin14;
  const base = envGet(env, "SUPABASE_URL");
  const key = envGet(env, "SUPABASE_SERVICE_ROLE_KEY");
  const table = base && key ? base.replace(/\/+$/, "") + "/rest/v1/off_barcode_cache" : null;
  const headers = { apikey: key ?? "", authorization: `Bearer ${key}`, "content-type": "application/json" };
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const match = (product: OffItem, cached: boolean) => reply(200,
    { status: "match", source: "openfoodfacts", gtin, cached, foods: [product] });
  if (table) {
    try {
      const row = await timed(1200, async signal => {
        const res = await send(`${table}?gtin=eq.${gtin}&select=product,expires_at&limit=1`, { headers, signal });
        if (res.ok) return (await res.json())[0];
      });
      const id = normalizeCode(row?.product?.gtinUpc);
      if (id.ok && id.gtin14 === gtin && Date.parse(row.expires_at) > now() && row.product.name && row.product.per100g) {
        fillFoodEnergy(row.product.per100g, row.product.name, row.product.ingredients);
        return match(row.product, true);
      }
    } catch { console.warn("OFF cache read unavailable"); }
  }
  let lookup = active.get(gtin);
  if (!lookup) {
    lookup = live(options, code).catch(() => null).finally(() => active.delete(gtin));
    active.set(gtin, lookup);
  }
  const product = await lookup;
  if (!product) return reply(200, { status: "not-found", source: "openfoodfacts", gtin });
  if (table) {
    const stamp = now();
    const work = timed(1800, async signal => {
      const res = await send(table + "?on_conflict=gtin", {
        method: "POST", signal, headers: { ...headers, prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ gtin, product, fetched_at: new Date(stamp), expires_at: new Date(stamp + 30 * 86400000) }),
      });
      if (!res.ok) throw new Error("write failed");
    }).catch(() => console.warn("OFF cache write unavailable"));
    if (options.schedule) options.schedule(work);
    else await work;
  }
  return match(product, false);
}

declare const Deno: { env: { get(key: string): string | undefined }; serve(handler: (req: Request) => Promise<Response>): void };
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void };
if (typeof Deno !== "undefined") {
  const env = Object.fromEntries(["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS",
    "SUPABASE_SERVICE_ROLE_KEY", "OFF_BARCODE_ALLOWED_ORIGINS"].map(key => [key, Deno.env.get(key)]));
  Deno.serve(req => handleRequest(req, { env,
    schedule: typeof EdgeRuntime === "undefined" ? undefined : work => EdgeRuntime.waitUntil(work) }));
}
