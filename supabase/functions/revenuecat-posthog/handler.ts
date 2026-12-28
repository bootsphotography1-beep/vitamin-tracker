const types = ["INITIAL_PURCHASE", "RENEWAL", "CANCELLATION", "UNCANCELLATION",
  "BILLING_ISSUE", "EXPIRATION", "PRODUCT_CHANGE"];
const reasons = ["UNSUBSCRIBE", "BILLING_ERROR", "DEVELOPER_INITIATED", "PRICE_INCREASE",
  "CUSTOMER_SUPPORT", "PRODUCT_CHANGE", "UNKNOWN", "SUBSCRIPTION_PAUSED"];
const stores = ["APP_STORE", "MAC_APP_STORE", "PLAY_STORE", "STRIPE", "RC_BILLING", "TEST_STORE", "PROMOTIONAL"];
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function member(value: unknown, options: string[]) {
  return typeof value === "string" && options.includes(value) ? value : undefined;
}
function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 8640000000000000;
}

// Build a fresh envelope. Never forward subscriber attributes, aliases, survey answers or receipts.
export function mapEvent(body: unknown, products: string[]) {
  const e = object(object(body).event);
  const type = member(e.type, types);
  const environment = member(e.environment, ["SANDBOX", "PRODUCTION"]);
  const product = member(e.product_id, products);
  const attributes = object(e.subscriber_attributes);
  if (object(attributes.analytics_allowed).value !== "true") return null;
  const linked = object(attributes.$posthogUserId).value;
  // Account UUID wins over an anonymous attribute left behind during login.
  const id = typeof e.app_user_id === "string" && uuid.test(e.app_user_id) ? e.app_user_id : linked;
  if (!type || !environment || !product || !timestamp(e.event_timestamp_ms)
    || typeof e.id !== "string" || !uuid.test(e.id)
    || typeof id !== "string" || !uuid.test(id.replace(/^\$device:/, ""))) return null;

  const cancel = type === "CANCELLATION";
  const remaining = cancel && timestamp(e.expiration_at_ms)
    ? (e.expiration_at_ms - e.event_timestamp_ms) / 86400000 : undefined;
  return {
    uuid: e.id.toLowerCase(),
    timestamp: new Date(e.event_timestamp_ms).toISOString(),
    event: "rc_" + type.toLowerCase(),
    distinct_id: id,
    properties: {
      $ip: null, $geoip_disable: true,
      product_id: product,
      environment: environment.toLowerCase(),
      store: member(e.store, stores) ?? "UNKNOWN",
      period_type: member(e.period_type, ["TRIAL", "INTRO", "NORMAL", "PROMOTIONAL", "PREPAID"]),
      ...(type === "PRODUCT_CHANGE" ? { new_product_id: member(e.new_product_id, products) } : {}),
      ...(cancel || type === "EXPIRATION" ? {
        churn_reason: member(cancel ? e.cancel_reason : e.expiration_reason, reasons) ?? "UNKNOWN",
      } : {}),
      ...(remaining === undefined ? {} : {
        cancel_timing: remaining <= 0 ? "at_or_after_expiry" : remaining <= 1 ? "within_day"
          : remaining <= 7 ? "within_week" : "over_week",
      }),
    },
  };
}

type Config = { secret?: string; key?: string; host?: string; products: string[] };

export async function handle(request: Request, config: Config, send = fetch) {
  const reply = (status: number) => new Response(null, { status });
  if (request.method !== "POST") return reply(405);
  if (!config.secret || !config.key || !config.products.length ||
    !["https://us.i.posthog.com", "https://eu.i.posthog.com"].includes(config.host ?? "")) return reply(503);
  if (request.headers.get("authorization") !== "Bearer " + config.secret) return reply(401);
  let body: unknown;
  try { body = await request.json(); } catch { return reply(400); }
  const mapped = mapEvent(body, config.products);
  if (!mapped) return reply(204);
  try {
    const result = await send(config.host + "/capture/", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: config.key, ...mapped }),
      signal: AbortSignal.timeout(8000), redirect: "error",
    });
    return reply(result.ok ? 204 : 502);
  } catch { return reply(502); }
}
