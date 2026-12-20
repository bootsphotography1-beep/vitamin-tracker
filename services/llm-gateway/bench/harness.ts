/** Accuracy stress-test harness: runs the production photo-log and type-log
 *  pipelines (src/photoLog.ts, src/typeLog.ts) over weighed fixtures and
 *  reports a head-to-head per model: macro MAE / MAPE, hidden-fat recall,
 *  first-pass JSON validity, escalation rate, latency and cost per 1,000. */

import { HIDDEN_LIBRARY } from "../src/shared/hidden";
import { scaleMacros, sumMacros, type GroundedFood, type Macros } from "../src/shared/macros";
import { checkProviderPolicy, parseModelRoute, type ModelRoute } from "../src/shared/policy";
import { costMicros, priceFor, type ModelPrice } from "../src/shared/pricing";
import { runPhotoPipeline, UnreadablePhotoError, type PhotoLogResult } from "../src/photoLog";
import { runTypeLog } from "../src/typeLog";
import type { JsonRequest, JsonResult } from "../src/providers";
import { FOOD_BY_KEY, fixtureLookup } from "./fixtures/foods";
import { MEALS, type WeighedMeal } from "./fixtures/meals";
import { TYPED, type TypedTruth } from "./fixtures/typed";
import { mockTypeLog, mockVision } from "./mock";

export type Mode = "mock" | "live";

export interface LiveHooks {
  /** Real model call (paid Gemini or Workers AI REST), policy-checked by the caller. */
  callModel: (route: ModelRoute, request: JsonRequest) => Promise<JsonResult>;
  /** Base64 JPEG for a meal, or null when the photo is missing. */
  photo: (meal: WeighedMeal) => Promise<{ mime: string; base64: string } | null>;
  /** Optional USDA grounding; fixture grounding when absent. */
  ground?: (query: string, options: { packaged?: boolean }) => Promise<GroundedFood | null>;
}

export interface BenchOptions {
  mode: Mode;
  models: string[];
  escalation: string | null;
  suites: Array<"photos" | "typed">;
  seed: string;
  pricing?: Record<string, ModelPrice>;
  meals?: WeighedMeal[];
  typed?: TypedTruth[];
  live?: LiveHooks;
  geminiBillingTier?: string;
}

interface ErrorStats { n: number; mae: Macros; mape: Macros }

export interface PhotoModelReport {
  model: string;
  meals: number;
  skipped: number;
  unreadable: number;
  firstPassValidRate: number;
  escalationRate: number;
  escalationReasons: Record<string, number>;
  modelOnly: ErrorStats;
  withConfirmCard: ErrorStats;
  byTag: Record<string, { n: number; kcalMae: number; kcalMape: number; kcalMapeWithCard: number }>;
  hiddenFatRecall: { modelOnly: number; withCaption: number; withSuggestions: number; hiddenItems: number };
  latencyMs: { p50: number; p95: number };
  costPer1kUsd: number;
  pricingVerified: boolean;
}

export interface TypedModelReport {
  model: string;
  lines: number;
  validRate: number;
  errors: ErrorStats;
  byTag: Record<string, { n: number; kcalMae: number; kcalMape: number }>;
  latencyMs: { p50: number; p95: number };
  costPer1kUsd: number;
  pricingVerified: boolean;
}

export interface BenchReport {
  mode: Mode;
  seed: string;
  generatedAt: string;
  escalation: string | null;
  photos: PhotoModelReport[];
  typed: TypedModelReport[];
  notes: string[];
}

const ZERO: Macros = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
const KEYS: Array<keyof Macros> = ["kcal", "protein_g", "carbs_g", "fat_g"];

export function routeFor(model: string): ModelRoute {
  return parseModelRoute(model) ?? { provider: model.startsWith("@cf/") ? "workers-ai" : "gemini", model };
}

function truthTotals(components: ReadonlyArray<{ food: string; grams: number }>): Macros {
  return sumMacros(components.filter((c) => c.grams > 0).map((c) => scaleMacros(FOOD_BY_KEY.get(c.food)!.per100g, c.grams)));
}

function errorStats(pairs: Array<{ predicted: Macros; truth: Macros }>): ErrorStats {
  const n = pairs.length;
  const mae = { ...ZERO };
  const mape = { ...ZERO };
  for (const { predicted, truth } of pairs) {
    for (const key of KEYS) {
      const err = Math.abs(predicted[key] - truth[key]);
      mae[key] += err / n;
      // MAPE floors the denominator so near-zero macros (carbs in steak) cannot explode it.
      mape[key] += (err / Math.max(truth[key], key === "kcal" ? 50 : 5)) * 100 / n;
    }
  }
  const round = (m: Macros): Macros => ({ kcal: Math.round(m.kcal * 10) / 10, protein_g: Math.round(m.protein_g * 10) / 10,
    carbs_g: Math.round(m.carbs_g * 10) / 10, fat_g: Math.round(m.fat_g * 10) / 10 });
  return { n, mae: round(mae), mape: round(mape) };
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);
}

async function fixtureGround(query: string): Promise<GroundedFood | null> {
  const food = fixtureLookup(query);
  return food ? { source: "usda", id: `fixture-${food.key}`, description: food.label, per100g: food.per100g } : null;
}

function fixtureKey(food: GroundedFood | null): string | null {
  return food?.id.startsWith("fixture-") ? food.id.slice(8) : null;
}

/** Which hidden-fat family a truth food belongs to, for recall. */
function fatFamily(key: string): string | null {
  if (key === "olive-oil" || key === "canola-oil") return "oil";
  const ref = FOOD_BY_KEY.get(key);
  return ref?.fat ? key : null;
}

function familyOfHiddenKey(key: keyof typeof HIDDEN_LIBRARY): string {
  return key === "olive-oil" || key === "vegetable-oil" ? "oil" : ({
    butter: "butter", "ranch-dressing": "ranch", vinaigrette: "vinaigrette", mayonnaise: "mayo", pesto: "pesto",
    "peanut-sauce": "peanut-sauce", "teriyaki-sauce": "teriyaki", "sour-cream": "sour-cream", "cheese-sauce": "cheese-sauce", gravy: "gravy",
  } as Record<string, string>)[key];
}

async function photoSuite(model: string, options: BenchOptions): Promise<PhotoModelReport> {
  const meals = options.meals ?? MEALS;
  const primary = routeFor(model);
  const escalation = options.escalation ? routeFor(options.escalation) : { provider: "none", model: "none" };
  const pairsModel: Array<{ predicted: Macros; truth: Macros }> = [];
  const pairsCard: Array<{ predicted: Macros; truth: Macros }> = [];
  const tagRows = new Map<string, Array<{ err: number; ape: number; apeCard: number }>>();
  const latencies: number[] = [];
  const reasons: Record<string, number> = {};
  let firstValid = 0;
  let escalated = 0;
  let skipped = 0;
  let unreadable = 0;
  let costMicro = 0;
  let hiddenItems = 0;
  let recallModel = 0;
  let recallCaption = 0;
  let recallSuggest = 0;
  let verified = priceFor(primary.model, options.pricing).verified;

  for (const meal of meals) {
    let image = { mime: "image/jpeg", base64: "" };
    if (options.mode === "live") {
      const photo = await options.live!.photo(meal);
      if (!photo) { skipped += 1; continue; }
      image = photo;
    }
    const callModel = async (route: ModelRoute, request: JsonRequest): Promise<JsonResult> => {
      if (options.mode === "live") return options.live!.callModel(route, request);
      const reply = mockVision(meal, route.model, request.resolution ?? "medium", options.seed);
      return { text: reply.text, usage: { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens }, model: route.model,
        provider: route.provider === "workers-ai" ? "workers-ai" : "gemini", ms: Math.round(reply.ms) };
    };
    let result: PhotoLogResult;
    try {
      result = await runPhotoPipeline(
        { image, caption: meal.caption, mealSlot: meal.mealSlot },
        { primary, escalation },
        {
          callModel,
          ground: options.live?.ground ?? ((query) => fixtureGround(query)),
          routeUsable: (route) => route.provider !== "none" && (options.mode === "mock"
            || checkProviderPolicy(route, { geminiBillingTier: options.geminiBillingTier }).ok),
        },
      );
    } catch (error) {
      if (!(error instanceof UnreadablePhotoError)) throw error;
      unreadable += 1;
      for (const attempt of error.attempts) costMicro += costMicros(attempt.model, attempt.usage.inputTokens, attempt.usage.outputTokens, options.pricing);
      latencies.push(error.attempts.reduce((sum, a) => sum + a.ms, 0));
      // An unreadable photo logs nothing: count it as a full miss.
      const truth = truthTotals(meal.components);
      pairsModel.push({ predicted: ZERO, truth });
      pairsCard.push({ predicted: ZERO, truth });
      continue;
    }
    if (result.attempts[0].valid) firstValid += 1;
    if (result.escalated) escalated += 1;
    for (const reason of result.escalationReasons) reasons[reason] = (reasons[reason] ?? 0) + 1;
    for (const attempt of result.attempts) {
      costMicro += costMicros(attempt.model, attempt.usage.inputTokens, attempt.usage.outputTokens, options.pricing);
      if (!priceFor(attempt.model, options.pricing).verified) verified = false;
    }
    latencies.push(result.attempts.reduce((sum, a) => sum + a.ms, 0));

    const truth = truthTotals(meal.components);
    const predicted = result.totals;
    // The confirm card: the person accepts each prompt that names a fat or sauce really on the plate (default portion).
    const truthFamilies = new Set(meal.components.map((c) => fatFamily(c.food)).filter((f): f is string => !!f));
    const coveredModel = new Set(result.items.map((i) => fixtureKey(i.food)).filter((k): k is string => !!k).map(fatFamily).filter((f): f is string => !!f));
    const coveredCaption = new Set(result.captionItems.map((i) => familyOfHiddenKey(i.key)));
    const accepted = result.hidden.filter((s) => truthFamilies.has(familyOfHiddenKey(s.key)) && !coveredModel.has(familyOfHiddenKey(s.key))
      && !coveredCaption.has(familyOfHiddenKey(s.key)));
    const withCard = sumMacros([predicted, ...accepted.map((s) => s.macros ?? ZERO)]);
    pairsModel.push({ predicted, truth });
    pairsCard.push({ predicted: withCard, truth });

    for (const component of meal.components.filter((c) => c.hidden)) {
      const family = fatFamily(component.food);
      if (!family) continue;
      hiddenItems += 1;
      if (coveredModel.has(family)) recallModel += 1;
      if (coveredModel.has(family) || coveredCaption.has(family)) recallCaption += 1;
      if (coveredModel.has(family) || coveredCaption.has(family) || accepted.some((s) => familyOfHiddenKey(s.key) === family)) recallSuggest += 1;
    }
    const err = Math.abs(predicted.kcal - truth.kcal);
    const ape = (err / Math.max(truth.kcal, 50)) * 100;
    const apeCard = (Math.abs(withCard.kcal - truth.kcal) / Math.max(truth.kcal, 50)) * 100;
    for (const tag of ["all", ...meal.tags]) {
      const rows = tagRows.get(tag) ?? [];
      rows.push({ err, ape, apeCard });
      tagRows.set(tag, rows);
    }
  }

  const evaluated = meals.length - skipped;
  const byTag: PhotoModelReport["byTag"] = {};
  for (const [tag, rows] of tagRows) {
    const n = rows.length;
    byTag[tag] = {
      n,
      kcalMae: Math.round(rows.reduce((s, r) => s + r.err, 0) / n),
      kcalMape: Math.round((rows.reduce((s, r) => s + r.ape, 0) / n) * 10) / 10,
      kcalMapeWithCard: Math.round((rows.reduce((s, r) => s + r.apeCard, 0) / n) * 10) / 10,
    };
  }
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  return {
    model,
    meals: evaluated,
    skipped,
    unreadable,
    firstPassValidRate: pct(firstValid, evaluated),
    escalationRate: pct(escalated, evaluated),
    escalationReasons: reasons,
    modelOnly: errorStats(pairsModel),
    withConfirmCard: errorStats(pairsCard),
    byTag,
    hiddenFatRecall: {
      modelOnly: pct(recallModel, hiddenItems),
      withCaption: pct(recallCaption, hiddenItems),
      withSuggestions: pct(recallSuggest, hiddenItems),
      hiddenItems,
    },
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    costPer1kUsd: evaluated ? Math.round((costMicro / evaluated) * 1000) / 1_000_000 : 0,
    pricingVerified: verified,
  };
}

async function typedSuite(model: string, options: BenchOptions): Promise<TypedModelReport> {
  const lines = options.typed ?? TYPED;
  const route = routeFor(model);
  const pairs: Array<{ predicted: Macros; truth: Macros }> = [];
  const tagRows = new Map<string, Array<{ err: number; ape: number }>>();
  const latencies: number[] = [];
  let valid = 0;
  let costMicro = 0;
  for (const entry of lines) {
    const callModel = async (r: ModelRoute, request: JsonRequest): Promise<JsonResult> => {
      if (options.mode === "live") return options.live!.callModel(r, request);
      const reply = mockTypeLog(entry, r.model, options.seed);
      return { text: reply.text, usage: { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens }, model: r.model,
        provider: r.provider === "workers-ai" ? "workers-ai" : "gemini", ms: Math.round(reply.ms) };
    };
    const truth = truthTotals(entry.items);
    let predicted = ZERO;
    try {
      const result = await runTypeLog(entry.line, route, { callModel, ground: options.live?.ground ?? ((q) => fixtureGround(q)) });
      valid += 1;
      predicted = sumMacros(result.foods.map((f) => f.macros ?? ZERO));
      latencies.push(result.ms);
      costMicro += costMicros(result.model, result.usage.inputTokens, result.usage.outputTokens, options.pricing);
    } catch {
      latencies.push(0);
    }
    pairs.push({ predicted, truth });
    const err = Math.abs(predicted.kcal - truth.kcal);
    const ape = (err / Math.max(truth.kcal, 50)) * 100;
    for (const tag of ["all", ...entry.tags]) {
      const rows = tagRows.get(tag) ?? [];
      rows.push({ err, ape });
      tagRows.set(tag, rows);
    }
  }
  const byTag: TypedModelReport["byTag"] = {};
  for (const [tag, rows] of tagRows) {
    byTag[tag] = { n: rows.length, kcalMae: Math.round(rows.reduce((s, r) => s + r.err, 0) / rows.length),
      kcalMape: Math.round((rows.reduce((s, r) => s + r.ape, 0) / rows.length) * 10) / 10 };
  }
  return {
    model,
    lines: lines.length,
    validRate: Math.round((valid / lines.length) * 1000) / 10,
    errors: errorStats(pairs),
    byTag,
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    costPer1kUsd: Math.round((costMicro / lines.length) * 1000) / 1_000_000,
    pricingVerified: priceFor(route.model, options.pricing).verified,
  };
}

export async function runBench(options: BenchOptions): Promise<BenchReport> {
  if (options.mode === "live") {
    if (!options.live) throw new Error("Live mode needs live hooks.");
    for (const model of [...options.models, ...(options.escalation ? [options.escalation] : [])]) {
      const verdict = checkProviderPolicy(routeFor(model), { geminiBillingTier: options.geminiBillingTier });
      if (!verdict.ok) throw new Error(`Provider policy blocks ${model}: ${verdict.reason}. Live runs need GEMINI_BILLING_TIER=paid and approved providers only.`);
    }
  }
  const photos: PhotoModelReport[] = [];
  const typed: TypedModelReport[] = [];
  for (const model of options.models) {
    if (options.suites.includes("photos")) photos.push(await photoSuite(model, options));
    if (options.suites.includes("typed")) typed.push(await typedSuite(model, options));
  }
  const notes = options.mode === "mock"
    ? ["Mocked mode: model behaviour comes from synthetic profiles in bench/mock.ts. These numbers verify the pipeline and metrics, not real model accuracy. Run --mode live for real results."]
    : ["Live mode: real model calls over weighed fixtures."];
  if ([...photos, ...typed].some((r) => !r.pricingVerified)) notes.push("Some prices are unverified placeholders (src/shared/pricing.ts). Check current provider pricing or pass --pricing.");
  return { mode: options.mode, seed: options.seed, generatedAt: new Date().toISOString(), escalation: options.escalation, photos, typed, notes };
}

/* --------------------------------- Report ---------------------------------- */

export function toMarkdown(report: BenchReport): string {
  const lines: string[] = [];
  lines.push(`# Mike nutrition accuracy stress test (${report.mode})`, "");
  lines.push(`Seed \`${report.seed}\` · escalation ${report.escalation ?? "off"}`, "");
  for (const note of report.notes) lines.push(`> ${note}`, "");
  if (report.photos.length) {
    lines.push("## Photo logging, head to head", "");
    lines.push("| Model | Meals | kcal MAE | kcal MAPE | kcal MAPE with confirm card | P / C / F MAE (g) | Hidden-fat recall (model / +note / +card) | First-pass valid JSON | Escalation | p50 / p95 ms | Cost per 1k meals |");
    lines.push("|---|---|---|---|---|---|---|---|---|---|---|");
    for (const r of report.photos) {
      lines.push(`| ${r.model} | ${r.meals} | ${r.modelOnly.mae.kcal} | ${r.modelOnly.mape.kcal}% | ${r.withConfirmCard.mape.kcal}% | ${r.modelOnly.mae.protein_g} / ${r.modelOnly.mae.carbs_g} / ${r.modelOnly.mae.fat_g} | ${r.hiddenFatRecall.modelOnly}% / ${r.hiddenFatRecall.withCaption}% / ${r.hiddenFatRecall.withSuggestions}% | ${r.firstPassValidRate}% | ${r.escalationRate}% | ${r.latencyMs.p50} / ${r.latencyMs.p95} | $${r.costPer1kUsd.toFixed(3)}${r.pricingVerified ? "" : "*"} |`);
    }
    lines.push("", "### Hardest cases (kcal MAPE, model only → with confirm card)", "");
    const tags = ["hidden_fat", "dressing", "sauce", "mixed_bowl", "small_portion", "large_portion", "captioned"];
    lines.push(`| Tag | ${report.photos.map((r) => r.model).join(" | ")} |`);
    lines.push(`|---|${report.photos.map(() => "---").join("|")}|`);
    for (const tag of tags) {
      lines.push(`| ${tag} | ${report.photos.map((r) => r.byTag[tag] ? `${r.byTag[tag].kcalMape}% → ${r.byTag[tag].kcalMapeWithCard}% (n=${r.byTag[tag].n})` : "–").join(" | ")} |`);
    }
    lines.push("");
  }
  if (report.typed.length) {
    lines.push("## Type to log, head to head", "");
    lines.push("| Model | Lines | Valid | kcal MAE | kcal MAPE | P / C / F MAE (g) | hidden_fat MAPE | vague_portion MAPE | p50 / p95 ms | Cost per 1k lines |");
    lines.push("|---|---|---|---|---|---|---|---|---|---|");
    for (const r of report.typed) {
      lines.push(`| ${r.model} | ${r.lines} | ${r.validRate}% | ${r.errors.mae.kcal} | ${r.errors.mape.kcal}% | ${r.errors.mae.protein_g} / ${r.errors.mae.carbs_g} / ${r.errors.mae.fat_g} | ${r.byTag.hidden_fat?.kcalMape ?? "–"}% | ${r.byTag.vague_portion?.kcalMape ?? "–"}% | ${r.latencyMs.p50} / ${r.latencyMs.p95} | $${r.costPer1kUsd.toFixed(3)}${r.pricingVerified ? "" : "*"} |`);
    }
    lines.push("");
  }
  lines.push("\\* price row is an unverified placeholder.", "");
  return lines.join("\n");
}
