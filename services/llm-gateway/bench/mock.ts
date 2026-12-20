/** Deterministic mock models for the harness's mocked mode.
 *
 *  IMPORTANT: the profiles below are SYNTHETIC. They exist so the full
 *  pipeline (strict JSON validation, escalation, caption parsing, hidden-
 *  ingredient prompts, grounding and every metric) runs reproducibly in CI
 *  with no key. Mocked numbers say nothing about real model accuracy; only
 *  `--mode live` measures that. */

import { imageTokens } from "../src/shared/pricing";
import { FOOD_BY_KEY, type RefFood } from "./fixtures/foods";
import type { WeighedMeal } from "./fixtures/meals";
import type { TypedTruth } from "./fixtures/typed";

export interface MockProfile {
  /** Log-normal sigma on grams (medium resolution). */
  gramsSigma: number;
  /** Chance a hidden fat or sauce is listed from the photo alone. */
  hiddenDetect: number;
  /** Chance a food is confused with a look-alike. */
  misidentify: number;
  /** Mean confidence for correctly identified foods. */
  confidence: number;
  /** Chance the reply fails validation (prose or a macro field). */
  invalidRate: number;
  latencyMs: number;
  latencySd: number;
}

export const MOCK_PROFILES: Record<string, MockProfile> = {
  "gemini-2.5-flash-lite": { gramsSigma: 0.3, hiddenDetect: 0.3, misidentify: 0.1, confidence: 0.74, invalidRate: 0.04, latencyMs: 1150, latencySd: 250 },
  "gemini-3.5-flash-lite": { gramsSigma: 0.24, hiddenDetect: 0.42, misidentify: 0.07, confidence: 0.78, invalidRate: 0.025, latencyMs: 950, latencySd: 200 },
  "gemini-3.8-flash": { gramsSigma: 0.17, hiddenDetect: 0.6, misidentify: 0.035, confidence: 0.84, invalidRate: 0.01, latencyMs: 2300, latencySd: 450 },
  "@cf/meta/llama-4-scout-17b-16e-instruct": { gramsSigma: 0.34, hiddenDetect: 0.25, misidentify: 0.13, confidence: 0.7, invalidRate: 0.07, latencyMs: 1700, latencySd: 400 },
};

const FALLBACK_PROFILE: MockProfile = { gramsSigma: 0.35, hiddenDetect: 0.25, misidentify: 0.12, confidence: 0.7, invalidRate: 0.06, latencyMs: 1500, latencySd: 400 };

export function profileFor(model: string): MockProfile {
  return MOCK_PROFILES[model] ?? FALLBACK_PROFILE;
}

/* --------------------------------- RNG ------------------------------------ */

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seed: string): () => number {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(random: () => number): number {
  const u = Math.max(random(), 1e-9);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/* ------------------------------ Mock vision -------------------------------- */

export interface MockReply {
  text: string;
  inputTokens: number;
  outputTokens: number;
  ms: number;
}

const PREP: Record<string, string> = {
  "chicken-breast": "grilled", "chicken-thigh": "roasted", salmon: "baked", steak: "grilled", "egg-fried": "fried",
  "egg-scrambled": "scrambled", tofu: "stir-fried", broccoli: "steamed", "green-beans": "boiled", "potato-baked": "baked",
  "sweet-potato": "roasted", pancakes: "", pasta: "boiled",
};

function itemFor(food: RefFood, grams: number, confidence: number): Record<string, unknown> {
  return {
    name: food.label.split(",")[0],
    preparation: PREP[food.key] ?? "",
    estimated_grams: Math.max(1, Math.round(grams)),
    portion_hint: `${Math.round(grams)} g`,
    confidence: Math.round(clamp(confidence, 0.05, 0.99) * 100) / 100,
    usda_query: food.query,
  };
}

export function mockVision(meal: WeighedMeal, model: string, resolution: "medium" | "high", seed: string): MockReply {
  const p = profileFor(model);
  const random = rng(`${seed}|vision|${model}|${resolution}|${meal.id}`);
  const high = resolution === "high";
  const sigma = p.gramsSigma * (high ? 0.8 : 1);
  const bias = meal.tags.includes("large_portion") ? -0.12 : meal.tags.includes("small_portion") ? 0.1 : 0;
  const items: Record<string, unknown>[] = [];
  for (const component of meal.components) {
    const truth = FOOD_BY_KEY.get(component.food)!;
    if (component.hidden && random() > p.hiddenDetect + (high ? 0.12 : 0)) continue;
    if (!component.hidden && component.grams < 20 && random() < 0.08) continue;
    let food = truth;
    let confidence = p.confidence + gauss(random) * 0.08 - (component.hidden ? 0.15 : 0) - (meal.tags.includes("mixed_bowl") ? 0.06 : 0);
    if (truth.confusable?.length && random() < p.misidentify * (high ? 0.7 : 1)) {
      food = FOOD_BY_KEY.get(truth.confusable[Math.floor(random() * truth.confusable.length)])!;
      confidence -= 0.22;
    }
    const grams = component.grams * Math.exp(gauss(random) * sigma + bias);
    items.push(itemFor(food, grams, confidence));
  }
  const ms = Math.max(200, p.latencyMs * (high ? 1.35 : 1) + gauss(random) * p.latencySd + items.length * 40);
  const inputTokens = 260 + imageTokens(model, resolution);
  if (random() < p.invalidRate) {
    // Half prose, half a reply that guessed calories (both must fail validation).
    const text = random() < 0.5
      ? `Sure! I can see ${items.length} foods on this plate.`
      : JSON.stringify(items.map((item) => ({ ...item, calories: 250 })));
    return { text, inputTokens, outputTokens: 60 + items.length * 20, ms };
  }
  return { text: JSON.stringify(items), inputTokens, outputTokens: 30 + items.length * 42, ms };
}

/* ------------------------------ Mock type-log ------------------------------ */

export function mockTypeLog(entry: TypedTruth, model: string, seed: string): MockReply {
  const p = profileFor(model);
  const random = rng(`${seed}|type|${model}|${entry.id}`);
  const vague = entry.tags.includes("vague_portion");
  const out: Record<string, unknown>[] = [];
  for (const item of entry.items) {
    const truth = FOOD_BY_KEY.get(item.food)!;
    // Typed lines name their foods, so identity errors are rarer than in photos.
    let food = truth;
    if (truth.confusable?.length && random() < p.misidentify * 0.4) food = FOOD_BY_KEY.get(truth.confusable[0])!;
    if (truth.fat && !item.named && random() > p.hiddenDetect + 0.3) continue;
    const sigma = (vague ? 0.32 : 0.14) * (p.gramsSigma / 0.3);
    const grams = Math.max(1, Math.round(item.grams * Math.exp(gauss(random) * sigma)));
    out.push({ kind: "food", name: food.label.split(",")[0], quantity: 1, unit: "serving", estimated_grams: grams, usda_query: food.query, packaged: false });
  }
  if (/bench press/i.test(entry.line)) out.push({ kind: "exercise", name: "Bench press", sets: 3, reps: 8, weight_kg: 60 });
  const ms = Math.max(150, p.latencyMs * 0.55 + gauss(random) * p.latencySd * 0.5);
  if (random() < p.invalidRate * 0.6) return { text: "I think you had a healthy meal!", inputTokens: 380, outputTokens: 12, ms };
  return { text: JSON.stringify(out), inputTokens: 380 + Math.ceil(entry.line.length / 4), outputTokens: 20 + out.length * 34, ms };
}
