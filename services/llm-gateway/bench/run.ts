/** CLI for the accuracy stress test.
 *
 *  Mocked (no key, reproducible, CI):
 *    npx vite-node bench/run.ts -- --mode mock
 *  Live head to head (paid Gemini only; fixture photos you supply):
 *    GEMINI_API_KEY=... GEMINI_BILLING_TIER=paid npx vite-node bench/run.ts -- --mode live \
 *      --models gemini-2.5-flash-lite,gemini-3.5-flash-lite --photos bench/photos
 *
 *  Options:
 *    --mode mock|live          default mock
 *    --models a,b              default gemini-2.5-flash-lite,gemini-3.5-flash-lite
 *    --escalation <model|off>  default gemini-3.8-flash
 *    --suite photos|typed|all  default all
 *    --seed <text>             default mike-bench-v1 (mocked mode is reproducible per seed)
 *    --photos <dir>            live: folder with <meal-id>.jpg (768 px long edge)
 *    --grounding fixture|usda  live: fixture (default, isolates model error) or USDA FoodData Central (USDA_API_KEY)
 *    --pricing <file.json>     override src/shared/pricing.ts rows
 *    --out <dir>               default bench/reports
 *    --name <name>             report file name, default "<mode>-latest"
 *    --quiet                   no table on stdout
 *
 *  Workers AI models in live mode use the REST API: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
 *  Fixture photos are weighed test meals, never production user photos. */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AiBinding } from "../src/env";
import { groundFood } from "../src/grounding";
import { cleanImage, encodeBase64 } from "../src/image";
import { memoryLimiter } from "../src/limits";
import { callJson } from "../src/providers";
import type { ModelPrice } from "../src/shared/pricing";
import { runBench, toMarkdown, type BenchOptions } from "./harness";

function args(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) { out[key] = next; i += 1; } else out[key] = "true";
  }
  return out;
}

/** Workers AI over its REST API, shaped like the Worker binding. */
function restAi(accountId: string, token: string): AiBinding {
  return {
    async run(model, inputs) {
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(inputs),
      });
      if (!response.ok) throw new Error(`Workers AI ${response.status}`);
      return ((await response.json()) as { result?: unknown }).result;
    },
  };
}

async function main(): Promise<void> {
  const a = args(process.argv.slice(2));
  const mode = a.mode === "live" ? "live" : "mock";
  const models = (a.models ?? "gemini-2.5-flash-lite,gemini-3.5-flash-lite").split(",").map((m) => m.trim()).filter(Boolean);
  const escalation = a.escalation === "off" ? null : a.escalation ?? "gemini-3.8-flash";
  const suites = a.suite === "photos" ? ["photos" as const] : a.suite === "typed" ? ["typed" as const] : ["photos" as const, "typed" as const];
  const pricing = a.pricing ? (JSON.parse(readFileSync(a.pricing, "utf8")) as Record<string, ModelPrice>) : undefined;
  const options: BenchOptions = { mode, models, escalation, suites, seed: a.seed ?? "mike-bench-v1", ...(pricing ? { pricing } : {}) };

  if (mode === "live") {
    const env = process.env;
    options.geminiBillingTier = env.GEMINI_BILLING_TIER ?? "";
    const ai = env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN ? restAi(env.CLOUDFLARE_ACCOUNT_ID, env.CLOUDFLARE_API_TOKEN) : undefined;
    const photosDir = resolve(a.photos ?? "bench/photos");
    const limiter = memoryLimiter();
    options.live = {
      callModel: (route, request) => callJson(route, request, {
        fetch, ...(ai ? { ai } : {}), geminiKey: env.GEMINI_API_KEY ?? "", geminiBillingTier: env.GEMINI_BILLING_TIER ?? "", timeoutMs: 60_000,
      }),
      photo: async (meal) => {
        const file = join(photosDir, `${meal.id}.jpg`);
        if (!existsSync(file) || !statSync(file).isFile()) return null;
        const cleaned = cleanImage(readFileSync(file).toString("base64"));
        if (typeof cleaned === "string") throw new Error(`${meal.id}.jpg: ${cleaned}. Resize to 768 px on the long edge (e.g. sips -Z 768).`);
        return { mime: cleaned.mime, base64: encodeBase64(cleaned.bytes) };
      },
      ...(a.grounding === "usda" ? {
        ground: (query: string, opts: { packaged?: boolean }) => groundFood(query, opts, {
          fetch, supabaseUrl: "", serviceKey: "", usdaKey: env.USDA_API_KEY ?? "DEMO_KEY", limiter, usdaHourlyCap: 900, defer: () => undefined,
        }),
      } : {}),
    };
  }

  const report = await runBench(options);
  const outDir = resolve(a.out ?? "bench/reports");
  mkdirSync(outDir, { recursive: true });
  const name = a.name ?? `${mode}-latest`;
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify({ ...report, generatedAt: mode === "mock" ? "(omitted for reproducibility)" : report.generatedAt }, null, 2) + "\n");
  const markdown = toMarkdown(report);
  writeFileSync(join(outDir, `${name}.md`), markdown);
  if (a.quiet !== "true") console.log(markdown);
  console.log(`Report: ${join(outDir, `${name}.md`)}`);
  if (mode === "live" && report.photos.every((r) => r.meals === 0) && suites.includes("photos")) {
    console.log("No fixture photos found. Add bench/photos/<meal-id>.jpg (see bench/fixtures/meals.ts) or run --suite typed.");
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
