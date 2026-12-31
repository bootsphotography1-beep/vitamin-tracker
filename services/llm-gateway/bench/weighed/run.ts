/** Run from services/llm-gateway. Only the reviewed public RGB crops can leave this harness. */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DEFAULTS } from "../../src/env";
import { cleanImage, encodeBase64 } from "../../src/image";
import { runPhotoPipeline, UnreadablePhotoError } from "../../src/photoLog";
import { callJson, assertAllowed, UpstreamError, type JsonResult } from "../../src/providers";
import { costMicros } from "../../src/shared/pricing";
import { isSquareFrame } from "../../src/shared/vision";
import { offlineGrounder } from "./catalog";

const env = process.env;
const out = env.N5K_OUT!;
const sha = (buf: Buffer | string) => createHash("sha256").update(buf).digest("hex");
const manifest = readFileSync(join(out, "data/truth.json"), "utf8").replace(/\r\n/g, "\n");
if (sha(manifest) !== "85c3a3054e5e9b009a415501a893d06114ec20bee75b55df1b46560d0671a319")
  throw new Error("Expected the reviewed Nutrition5k manifest");
const photos: { id: string; sha256: string }[] = JSON.parse(manifest);
const fallback = env.N5K_ROUTE === "fallback";
const route = fallback ? DEFAULTS.visionFallback : DEFAULTS.visionPrimary;
const tier = env.GEMINI_BILLING_TIER ?? "";
assertAllowed(route, { geminiBillingTier: tier });
if (env.N5K_LIVE !== "yes" || (fallback ? !env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID : !env.GEMINI_API_KEY))
  throw new Error("Explicit N5K_LIVE=yes and configured gateway credentials required");
const ground = offlineGrounder();
const variant = env.N5K_VARIANT ?? "before";
if (!/^[a-z0-9-]+$/.test(variant)) throw new Error("Bad variant");
const path = join(out, (fallback ? "fallback-" : "") + variant + ".jsonl");
const ledger = join(out, "requests.jsonl");
const lines = (p: string) => existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(s => JSON.parse(s)) : [];
const done = new Set(lines(path).filter(x => x.usage).map(x => x.key));
// Reserve 1 cent for Scout and half a cent for Flash-Lite, even on interrupted
// calls. Pinned models, at most two small images, <20KB prompt, 900 output tokens.
const reserve = (model: string) => model === "gemini-2.5-flash-lite" ? 5000 : 10000;
const log = (file: string, row: unknown) => appendFileSync(file, JSON.stringify(row) + "\n");
async function run(key: string, photo: typeof photos[number]) {
  const raw = readFileSync(join(out, "data", photo.id + ".jpg"));
  if (sha(raw) !== photo.sha256) throw new Error("Crop changed");
  const cleaned = cleanImage(raw.toString("base64"));
  if (typeof cleaned === "string") throw new Error(cleaned);
  const image = { mime: cleaned.mime, base64: encodeBase64(cleaned.bytes) };
  let usage: JsonResult["usage"] | undefined, cached = 0, modelMs = 0, rawReply = "";
  const start = Date.now();
  let output;
  try {
    output = await runPhotoPipeline({ image, framed: isSquareFrame(cleaned.width, cleaned.height), mealSlot: "Lunch" },
      { primary: DEFAULTS.visionPrimary }, {
        routeUsable: () => true, ground,
        callModel: async (_, req) => {
          const prompt = sha(JSON.stringify({ ...req, image: undefined }));
          const pin = path + ".sha256";
          if (!existsSync(pin)) writeFileSync(pin, prompt);
          if (readFileSync(pin, "utf8") !== prompt) throw new Error("Prompt changed. Use a new variant.");
          const reserved = lines(ledger).reduce((n, r) => n + reserve(r.model), reserve(route.model));
          if (reserved > 15e6 || Buffer.byteLength(req.system) > 20000 || req.maxOutputTokens > 900) throw new Error("Budget exhausted");
          log(ledger, { key, variant, prompt, model: route.model, time: new Date() });
          const response = await callJson(route, req, {
            geminiBillingTier: tier, geminiKey: fallback ? "" : env.GEMINI_API_KEY!,
            fetch: async (url, init) => {
              const res = await fetch(url, init);
              if (res.ok) cached = ((await res.clone().json()) as { usageMetadata?: { cachedContentTokenCount?: number } }).usageMetadata?.cachedContentTokenCount ?? 0;
              return res;
            },
            ai: { async run(model, inputs) {
              const res = await fetch("https://api.cloudflare.com/client/v4/accounts/" + env.CLOUDFLARE_ACCOUNT_ID + "/ai/run/" + model, {
                method: "POST", headers: { authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN, "content-type": "application/json" },
                body: JSON.stringify(inputs), redirect: "error", signal: AbortSignal.timeout(30000),
              });
              if (!res.ok) {
                if (res.status === 429) console.warn("Rate limited", res.headers.get("retry-after"), (await res.text()).slice(0, 220));
                throw new UpstreamError(res.status);
              }
              return ((await res.json()) as { result: unknown }).result;
            } },
          });
          usage = response.usage;
          rawReply = response.text;
          modelMs = response.ms;
          return response;
        },
      });
  } catch (err) {
    if (!(err instanceof UnreadablePhotoError || err instanceof UpstreamError)) throw err;
    output = { error: err.message, rawReply };
  }
  const ms = Date.now() - start;
  const usd = usage?.inputTokens ? (fallback
    ? costMicros(route.model, usage.inputTokens, usage.outputTokens)
    : (usage.inputTokens - cached) * 0.1 + cached * 0.01 + usage.outputTokens * 0.4) / 1e6 : null;
  log(path, { key, variant, ms, modelMs, usage, cached, usd, ...output });
  if ("error" in output) console.warn(key, output.error);
  if (usd != null && usd > 0.01) throw new Error("Unexpected price");
  return !!usage;
}

async function main() {
  const jobs = [1, 2, 3].flatMap(rep => photos.map(photo => ({ key: photo.id + "/" + rep, photo })))
    .filter(j => !done.has(j.key)).slice(0, Number(env.N5K_LIMIT ?? 1000));
  let next = 0, consecutiveErrors = 0;
  const concurrency = Number(env.N5K_CONCURRENCY ?? 4);
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < jobs.length && consecutiveErrors < 1) {
      const { key, photo } = jobs[next++];
      if (await run(key, photo)) consecutiveErrors = 0;
      else consecutiveErrors++;
      if (next % 30 === 0) console.log(variant, next, "/", jobs.length);
    }
  }));
  if (consecutiveErrors) throw new Error("Provider failures, stopped");
}
await main();
