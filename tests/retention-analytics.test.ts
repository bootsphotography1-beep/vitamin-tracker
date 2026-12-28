// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { onAnalyticsEvent, sanitizeAnalyticsProperties, trackFirst } from "../src/lib/analytics";
import { recordOnboarding, sessionBuckets, subscriberAttributes } from "../src/lib/retention";
import { handle, mapEvent } from "../supabase/functions/revenuecat-posthog/handler";

const id = "321abc00-3111-4555-8111-aaaaaaaaaaaa";
const account = "111abc00-3111-4555-8111-bbbbbbbbbbbb";
const products = ["mike_premium_yearly", "mike_premium_monthly"];
const event = {
  type: "CANCELLATION", id, environment: "SANDBOX", product_id: products[0], store: "APP_STORE",
  event_timestamp_ms: 1700000000000, expiration_at_ms: 1700000100000, cancel_reason: "UNSUBSCRIBE",
  subscriber_attributes: { analytics_allowed: { value: "true" }, $posthogUserId: { value: account }, email: { value: "secret@example.com" } },
  survey_answer: "salmon", weight: 110, diagnosis: "glp1",
};

beforeEach(() => localStorage.clear());

it("records installation milestones once and buckets consecutive local days", () => {
  const seen: string[] = [];
  const stop = onAnalyticsEvent(e => seen.push(e.event));
  trackFirst("first_meal_logged");
  trackFirst("first_meal_logged");
  trackFirst("first_workout_logged");
  trackFirst("first_custom_food_created");
  stop();
  expect(seen).toEqual(["first_meal_logged", "first_workout_logged", "first_custom_food_created"]);
  const at = (day: number) => new Date(2026, 2, day, 12).getTime();
  expect(sessionBuckets(at(7), at(7))).toEqual({ days_since_install_bucket: "0", active_streak_bucket: "1" });
  for (const day of [8, 8, 9]) expect(sessionBuckets(at(day), at(7)).active_streak_bucket).toBe("2-6");
  expect(sessionBuckets(at(15), at(7))).toEqual({ days_since_install_bucket: "7-13", active_streak_bucket: "1" });
});

it("rejects arbitrary values even on approved keys", () => {
  expect(subscriberAttributes("me@example.com", "1.0")).toBeNull();
  localStorage.setItem("mike.analytics.cohort", "glp1");
  expect(subscriberAttributes(account, "salmon")).toEqual({ platform: "ios", watch_adopted: "false", $posthogUserId: account });
  localStorage.clear();
  recordOnboarding();
  expect(subscriberAttributes(account, "1.2.3")?.onboarding_month).toBe(new Date().toISOString().slice(0, 7));
  expect(sanitizeAnalyticsProperties("onboarding_step_completed", { step: "glp1", skipped: "salmon" })).toEqual({});
  expect(sanitizeAnalyticsProperties("package_selected", { ...event, placement: "salmon", package_type: "glp1" })).toEqual({});
  expect(sanitizeAnalyticsProperties("entitlement_changed", { from_state: "free", to_state: "salmon", weight: 180 })).toEqual({ from_state: "free" });
});

it.each(["INITIAL_PURCHASE", "RENEWAL", "CANCELLATION", "UNCANCELLATION", "BILLING_ISSUE", "EXPIRATION", "PRODUCT_CHANGE"])("maps %s without raw attributes", type => {
  const mapped = mapEvent({ event: { ...event, type, new_product_id: products[1], expiration_reason: "BILLING_ERROR" } }, products)!;
  expect(mapped).toMatchObject({ uuid: id, distinct_id: account, event: "rc_" + type.toLowerCase(),
    properties: { environment: "sandbox", product_id: products[0], store: "APP_STORE" } });
  expect(JSON.stringify(mapped)).not.toMatch(/salmon|glp1|weight|@|survey/);
  if (type === "CANCELLATION") expect(mapped.properties).toMatchObject({ churn_reason: "UNSUBSCRIBE", cancel_timing: "within_day" });
  if (type === "EXPIRATION") expect(mapped.properties.churn_reason).toBe("BILLING_ERROR");
  if (type === "PRODUCT_CHANGE") expect(mapped.properties.new_product_id).toBe(products[1]);
});

it("rejects unknown events, IDs and products and never passes through arbitrary reasons", () => {
  expect(mapEvent({ event: { ...event, app_user_id: account,
    subscriber_attributes: { analytics_allowed: { value: "false" } } } }, products)).toBeNull();
  for (const change of [{ type: "TEST" }, { product_id: "salmon" }, { subscriber_attributes: {} },
    { id: "bad" }, { environment: "unknown" }]) expect(mapEvent({ event: { ...event, ...change } }, products)).toBeNull();
  expect(mapEvent({ event: { ...event, app_user_id: id, cancel_reason: "salmon", environment: "PRODUCTION" } }, products))
    .toMatchObject({ distinct_id: id, properties: { churn_reason: "UNKNOWN", environment: "production" } });
});

it("authenticates before forwarding, preserves retry UUID and signals ingestion failure", async () => {
  const config = { products, secret: "test", key: "project", host: "https://us.i.posthog.com" };
  const request = (token = "test") => new Request("https://localhost/", {
    method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify({ event }),
  });
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }));
  expect((await handle(request("wrong"), config, send)).status).toBe(401);
  expect((await handle(request(), { ...config, secret: "" }, send)).status).toBe(503);
  expect(send).not.toHaveBeenCalled();
  expect((await handle(request(), config, send)).status).toBe(502);
  expect((await handle(request(), config, send)).status).toBe(204);
  for (const [, init] of send.mock.calls) expect(JSON.parse(String(init?.body))).toMatchObject({ api_key: "project", uuid: id });
});
