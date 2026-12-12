import { CATALOG_SOURCE_IDS } from "../_shared/food-verify/catalog-ids.ts";
import { decide, toSharedFood } from "../_shared/food-verify/decide.ts";
import { isEligible } from "../_shared/food-verify/eligibility.ts";
import {
  fetchCandidates,
  parseProviderList,
  stableHash,
  type ProviderOptions,
} from "../_shared/food-verify/providers/index.ts";
import type { SourceRecord, SubmittedFood } from "../_shared/food-verify/types.ts";

export type Env = Record<string, string | undefined>;

export interface VerificationRow {
  id?: string;
  owner_id: string;
  client_entry_id: string;
  submitted: SubmittedFood;
  status: "pending" | "verified" | "already_in_catalog" | "local_only" | "error_retry";
  reason: string | null;
  attempts: number;
  next_check_at: string | null;
  result: Record<string, unknown> | null;
  shared_food_id: string | null;
}

export type QuotaResult = "ok" | "disabled" | "blocked" | "rate_limited_minute" | "rate_limited_day";

export interface VerifyDb {
  getVerification(ownerId: string, clientEntryId: string): Promise<VerificationRow | null>;
  upsertVerification(row: Omit<VerificationRow, "id">): Promise<void>;
  checkQuota(ownerId: string): Promise<QuotaResult>;
  getSettingsProviders(): Promise<string[]>;
  findExistingSharedFood(source: string, sourceId: string, gtinUpc?: string): Promise<string | null>;
  publishVerifiedFood(payload: ReturnType<typeof toSharedFood>): Promise<string>;
  bumpCounter(day: string, outcome: string): Promise<void>;
}

export interface VerifyHandlerDeps {
  env: Env;
  db: VerifyDb;
  lookupUser: (token: string) => Promise<string | null>;
  providerOptions?: Partial<ProviderOptions>;
  catalogIds?: ReadonlySet<string>;
  now?: () => Date;
  log?: (fields: { event: string; status: string; reason: string }) => void;
}

export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  "capacitor://localhost",
  "ionic://localhost",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

const FINAL_STATUSES = new Set(["verified", "already_in_catalog", "local_only"]);
const LOCAL_ONLY_RECHECK_DAYS = [3, 14, 30];

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  const allowedRaw = env.VERIFY_CUSTOM_FOOD_ALLOWED_ORIGINS?.trim();
  const allowed = allowedRaw
    ? allowedRaw.split(",").map((item) => item.trim()).filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;
  const headers: Record<string, string> = {
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, apikey, authorization, x-client-info",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
  if (origin && allowed.includes(origin)) {
    headers["access-control-allow-origin"] = origin;
  }
  return headers;
}

function jsonResponse(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "content-type": "application/json" },
  });
}

function extractBearer(request: Request): string | null {
  const auth = request.headers.get("authorization") ?? "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function parseBody(raw: unknown): { clientEntryId: string; submitted: SubmittedFood; quickMacro: boolean; shareOptOut: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const clientEntryId = typeof obj.clientEntryId === "string" ? obj.clientEntryId.trim() : "";
  if (!clientEntryId || !obj.submitted || typeof obj.submitted !== "object") return null;
  const sub = obj.submitted as Record<string, unknown>;
  const name = typeof sub.name === "string" ? sub.name.trim() : "";
  const servingGrams = typeof sub.servingGrams === "number" ? sub.servingGrams : NaN;
  const servingLabel = typeof sub.servingLabel === "string" ? sub.servingLabel.trim() : "";
  const perServing = sub.perServing && typeof sub.perServing === "object"
    ? (sub.perServing as Record<string, number | null | undefined>)
    : null;
  if (!name || !Number.isFinite(servingGrams) || servingGrams <= 0 || !servingLabel || !perServing) return null;

  const quickMacro = obj.quickMacro === true || sub.quickMacro === true;
  const shareOptOut = obj.shareOptOut === true || sub.shareOptOut === true;
  const submitted: SubmittedFood = {
    name,
    ...(typeof sub.brand === "string" && sub.brand.trim() ? { brand: sub.brand.trim() } : {}),
    ...(typeof sub.gtinUpc === "string" && sub.gtinUpc.trim() ? { gtinUpc: sub.gtinUpc.trim() } : {}),
    servingGrams,
    servingLabel,
    perServing,
    ...(quickMacro ? { quickMacro: true } : {}),
  };
  return { clientEntryId, submitted, quickMacro, shareOptOut };
}

function computeNextLocalOnlyCheck(now: Date, attempts: number): string | null {
  const days = LOCAL_ONLY_RECHECK_DAYS[attempts - 1];
  if (days === undefined) return null;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

function computeRetryCheck(now: Date, attempts: number): string {
  const delayMs = 5 * 60 * 1000 * 2 ** Math.min(Math.max(attempts - 1, 0), 5);
  return new Date(now.getTime() + delayMs).toISOString();
}

export async function handleVerifyCustomFood(request: Request, deps: VerifyHandlerDeps): Promise<Response> {
  const headers = corsHeaders(request, deps.env);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);

  const token = extractBearer(request);
  if (!token) return jsonResponse({ error: "unauthorized" }, 401, headers);
  const ownerId = await deps.lookupUser(token);
  if (!ownerId) return jsonResponse({ error: "unauthorized" }, 401, headers);

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400, headers);
  }
  const parsed = parseBody(rawBody);
  if (!parsed) return jsonResponse({ error: "invalid_body" }, 400, headers);

  const log = deps.log ?? ((fields) => console.info(JSON.stringify(fields)));
  const now = (deps.now ?? (() => new Date()))();
  const day = now.toISOString().slice(0, 10);

  if (parsed.quickMacro) {
    log({ event: "verify_custom_food", status: "not_eligible", reason: "not_eligible" });
    return jsonResponse({ status: "not_eligible", reason: "not_eligible" }, 422, headers);
  }

  const barcodeFoodsRequireConsent = deps.env.FOOD_VERIFY_BARCODE_REQUIRES_CONSENT?.trim().toLowerCase() === "true";
  if (
    !isEligible({
      quickMacro: parsed.quickMacro,
      signedIn: true,
      gtinUpc: parsed.submitted.gtinUpc,
      shareOptOut: parsed.shareOptOut,
      barcodeFoodsRequireConsent,
    })
  ) {
    log({ event: "verify_custom_food", status: "not_eligible", reason: "share_opt_out" });
    return jsonResponse({ status: "not_eligible", reason: "share_opt_out" }, 422, headers);
  }

  const snapshotHash = stableHash(JSON.stringify(parsed.submitted));
  const existing = await deps.db.getVerification(ownerId, parsed.clientEntryId);
  if (
    existing &&
    FINAL_STATUSES.has(existing.status) &&
    existing.result &&
    existing.result.snapshotHash === snapshotHash
  ) {
    const reason = existing.reason ?? existing.status;
    log({ event: "verify_custom_food", status: existing.status, reason });
    return jsonResponse({ status: existing.status, reason }, 200, headers);
  }

  const quota = await deps.db.checkQuota(ownerId);
  if (quota === "disabled") {
    await deps.db.bumpCounter(day, "disabled");
    log({ event: "verify_custom_food", status: "error_retry", reason: "disabled" });
    return jsonResponse({ status: "error_retry", reason: "disabled" }, 503, headers);
  }
  if (quota === "blocked") {
    await deps.db.bumpCounter(day, "blocked");
    log({ event: "verify_custom_food", status: "local_only", reason: "blocked" });
    return jsonResponse({ status: "local_only", reason: "blocked" }, 403, headers);
  }
  if (quota === "rate_limited_minute" || quota === "rate_limited_day") {
    await deps.db.bumpCounter(day, quota);
    log({ event: "verify_custom_food", status: "error_retry", reason: quota });
    return jsonResponse({ status: "error_retry", reason: quota }, 429, headers);
  }

  const attempts = (existing?.attempts ?? 0) + 1;
  await deps.db.upsertVerification({
    owner_id: ownerId,
    client_entry_id: parsed.clientEntryId,
    submitted: parsed.submitted,
    status: "pending",
    reason: null,
    attempts,
    next_check_at: null,
    result: { snapshotHash },
    shared_food_id: existing?.shared_food_id ?? null,
  });

  const dbProviders = await deps.db.getSettingsProviders();
  const providers = parseProviderList(deps.env.FOOD_VERIFY_PROVIDERS, dbProviders);
  const providerOptions: ProviderOptions = {
    readUsdaApiKey: () => deps.env.USDA_API_KEY?.trim() || undefined,
    ...deps.providerOptions,
  };

  let candidates: SourceRecord[];
  try {
    candidates = await fetchCandidates(parsed.submitted, providers, providerOptions);
  } catch (error) {
    const reason = error instanceof Error && error.message.startsWith("provider_")
      ? error.message
      : "provider_error";
    await deps.db.upsertVerification({
      owner_id: ownerId,
      client_entry_id: parsed.clientEntryId,
      submitted: parsed.submitted,
      status: "error_retry",
      reason,
      attempts,
      next_check_at: computeRetryCheck(now, attempts),
      result: { snapshotHash, reason },
      shared_food_id: null,
    });
    await deps.db.bumpCounter(day, "error_retry");
    log({ event: "verify_custom_food", status: "error_retry", reason });
    return jsonResponse({ status: "error_retry", reason }, 503, headers);
  }

  const decision = decide(parsed.submitted, candidates, deps.catalogIds ?? CATALOG_SOURCE_IDS);
  let sharedFoodId: string | null = null;
  let nextCheckAt: string | null = null;

  if (decision.status === "verified" && decision.sourceRecord) {
    const existingSharedId = await deps.db.findExistingSharedFood(
      decision.sourceRecord.source,
      decision.sourceRecord.sourceId,
      decision.sourceRecord.gtinUpc,
    );
    sharedFoodId = existingSharedId ?? await deps.db.publishVerifiedFood(toSharedFood(decision.sourceRecord));
  } else if (decision.status === "local_only") {
    nextCheckAt = computeNextLocalOnlyCheck(now, attempts);
  }

  await deps.db.upsertVerification({
    owner_id: ownerId,
    client_entry_id: parsed.clientEntryId,
    submitted: parsed.submitted,
    status: decision.status,
    reason: decision.reason,
    attempts,
    next_check_at: nextCheckAt,
    result: {
      snapshotHash,
      reason: decision.reason,
      ...(decision.sourceRecord
        ? { source: decision.sourceRecord.source, sourceId: decision.sourceRecord.sourceId }
        : {}),
      scores: decision.scores,
    },
    shared_food_id: sharedFoodId,
  });
  await deps.db.bumpCounter(day, decision.status);
  log({ event: "verify_custom_food", status: decision.status, reason: decision.reason });
  return jsonResponse({ status: decision.status, reason: decision.reason }, 200, headers);
}
