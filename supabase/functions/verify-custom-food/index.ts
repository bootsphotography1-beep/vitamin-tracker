import { handleVerifyCustomFood, type Env, type QuotaResult, type VerifyDb, type VerificationRow } from "./handler.ts";

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response> | Response): void;
};

const ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "USDA_API_KEY",
  "FOOD_VERIFY_PROVIDERS",
  "FOOD_VERIFY_BARCODE_REQUIRES_CONSENT",
  "VERIFY_CUSTOM_FOOD_ALLOWED_ORIGINS",
] as const;

function readEnv(): Env {
  const env: Env = {};
  for (const key of ENV_KEYS) {
    env[key] = Deno.env.get(key);
  }
  return env;
}

function createRestDb(supabaseUrl: string, serviceRoleKey: string): VerifyDb {
  const base = supabaseUrl.replace(/\/$/, "");
  const headers = {
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    "content-type": "application/json",
  };

  async function rest<T>(path: string, init: RequestInit): Promise<T> {
    const response = await fetch(`${base}/rest/v1/${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers ?? {}) },
    });
    if (!response.ok) throw new Error(`db_http_${response.status}`);
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return text ? (JSON.parse(text) as T) : (undefined as T);
  }

  return {
    async getVerification(ownerId, clientEntryId) {
      const rows = await rest<VerificationRow[]>(
        `custom_food_verifications?owner_id=eq.${encodeURIComponent(ownerId)}&client_entry_id=eq.${encodeURIComponent(clientEntryId)}&limit=1`,
        { method: "GET" },
      );
      return rows[0] ?? null;
    },
    async upsertVerification(row) {
      await rest<void>(
        "custom_food_verifications?on_conflict=owner_id,client_entry_id",
        {
          method: "POST",
          headers: { prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify(row),
        },
      );
    },
    async checkQuota(ownerId) {
      return await rest<QuotaResult>("rpc/check_verification_quota", {
        method: "POST",
        body: JSON.stringify({ p_owner: ownerId }),
      });
    },
    async getSettingsProviders() {
      const rows = await rest<Array<{ providers?: string[] }>>(
        "food_verification_settings?id=eq.1&select=providers&limit=1",
        { method: "GET" },
      );
      return rows[0]?.providers ?? ["usda", "off"];
    },
    async findExistingSharedFood(source, sourceId, gtinUpc) {
      const bySource = await rest<Array<{ id: string }>>(
        `shared_foods?source=eq.${encodeURIComponent(source)}&source_id=eq.${encodeURIComponent(sourceId)}&select=id&limit=1`,
        { method: "GET" },
      );
      if (bySource[0]?.id) return bySource[0].id;
      if (gtinUpc) {
        const byGtin = await rest<Array<{ id: string }>>(
          `shared_foods?gtin_upc=eq.${encodeURIComponent(gtinUpc)}&select=id&limit=1`,
          { method: "GET" },
        );
        if (byGtin[0]?.id) return byGtin[0].id;
      }
      return null;
    },
    async publishVerifiedFood(payload) {
      return await rest<string>("rpc/publish_verified_food", {
        method: "POST",
        body: JSON.stringify({
          p_source: payload.source,
          p_source_id: payload.source_id,
          p_gtin_upc: payload.gtin_upc,
          p_name: payload.name,
          p_brand: payload.brand,
          p_serving_grams: payload.serving_grams,
          p_serving_label: payload.serving_label,
          p_per_100g: payload.per_100g,
          p_servings: payload.servings,
          p_source_license: payload.source_license,
        }),
      });
    },
    async bumpCounter(day, outcome) {
      const rows = await rest<Array<{ count: number }>>(
        `food_verification_counters?day=eq.${encodeURIComponent(day)}&outcome=eq.${encodeURIComponent(outcome)}&select=count&limit=1`,
        { method: "GET" },
      );
      const nextCount = (rows[0]?.count ?? 0) + 1;
      await rest<void>("food_verification_counters?on_conflict=day,outcome", {
        method: "POST",
        headers: { prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ day, outcome, count: nextCount }),
      });
    },
  };
}

async function lookupUserFromAuth(supabaseUrl: string, apiKey: string, token: string): Promise<string | null> {
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
    method: "GET",
    headers: { apikey: apiKey, authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const user = await response.json() as { id?: string };
  return typeof user.id === "string" && user.id ? user.id : null;
}

Deno.serve(async (request: Request) => {
  const env = readEnv();
  const supabaseUrl = env.SUPABASE_URL?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const anonKey = env.SUPABASE_ANON_KEY?.trim() || serviceRoleKey;
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return new Response(JSON.stringify({ error: "server_misconfigured" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
  const db = createRestDb(supabaseUrl, serviceRoleKey);
  return await handleVerifyCustomFood(request, {
    env,
    db,
    lookupUser: (token) => lookupUserFromAuth(supabaseUrl, anonKey, token),
  });
});
