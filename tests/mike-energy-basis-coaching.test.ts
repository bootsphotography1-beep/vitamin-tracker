// @vitest-environment node
/**
 * The energy basis (personalized / general 2,000 kcal reference / track-only)
 * travels with Mike's coaching context, so a population reference is never
 * given back as personal advice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askMike, type MikeChatContext } from "../src/lib/mikeChat";
import { askMikeCloudCoach } from "../src/lib/mikeRecipeAssistant";
import { computeTotals } from "../src/lib/nutrition";
import { buildDataBlock, normalizeRequestBody } from "../supabase/functions/mike-chat/index.ts";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const targets = { energy: 2000, protein: 100, carbohydrates: 250, totalFat: 70 } as never;
const base = (basis?: MikeChatContext["energyBasis"], targetValue: unknown = targets): MikeChatContext => ({
  foodNames: [],
  totals: computeTotals([], () => undefined).totals,
  targets: targetValue as never,
  lowNutrients: [],
  ...(basis ? { energyBasis: basis } : {}),
});
function withEnergy(context: MikeChatContext, sum: number): MikeChatContext {
  const energy = { ...context.totals.energy, sum, complete: true };
  return { ...context, foodNames: ["Egg"], totals: { ...context.totals, energy } };
}
const NOW = new Date("2026-12-08T12:30:00");

describe("data block", () => {
  const block = (context: Record<string, unknown>) =>
    buildDataBlock(normalizeRequestBody({ prompt: "x", context: { foodNames: [], totals: {}, targets: { energy: 2000 }, lowNutrients: [], ...context } }));

  it("labels a general reference and never calls it a personal goal", () => {
    const text = block({ remainingKcal: 1500, energyBasis: "reference" });
    expect(text).toMatch(/general 2,000 kcal reference[^\n]*NOT this person's personal goal[^\n]*: 1500/);
    expect(text).toMatch(/Energy basis: general reference/);
    expect(text).not.toMatch(/Calories left today/);
  });

  it("says nothing about calories left for track-only", () => {
    const text = block({ remainingKcal: 1500, energyBasis: "none" });
    expect(text).toMatch(/track-only/);
    expect(text).not.toMatch(/Calories left/);
  });

  it("keeps personalized and older payloads (no basis) exactly as before", () => {
    expect(block({ remainingKcal: 1500, energyBasis: "personalized" })).toMatch(/Calories left today: 1500/);
    const older = normalizeRequestBody({ prompt: "x", context: { foodNames: [], totals: {}, targets: {}, lowNutrients: [], remainingKcal: 900 } });
    expect(older.context?.energyBasis).toBeNull();
    expect(buildDataBlock(older)).toMatch(/Calories left today: 900/);
    expect(normalizeRequestBody({ prompt: "x", context: { energyBasis: "bogus" } }).context?.energyBasis).toBeNull();
  });
});

describe("cloud payload", () => {
  beforeEach(() => vi.stubEnv("VITE_RECIPE_AI_URL", "https://proxy.example.test/mike-chat"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function payload(context: MikeChatContext) {
    const calls: Array<Record<string, any>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      calls.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ reply: "ok", selectedIds: [], searchTerms: [], wantsRecipes: false }), { status: 200 });
    }));
    await askMikeCloudCoach({ prompt: "hello", diet: "none", exclusions: [], context });
    return calls[0]?.context as Record<string, any> | undefined;
  }

  it("sends the basis, and no calories left for track-only", async () => {
    const reference = await payload(base("reference"));
    expect(reference).toBeDefined();
    expect(reference!.energyBasis).toBe("reference");
    expect(reference!.remainingKcal).toBe(2000);
    expect((await payload(base("none", null)))?.remainingKcal).toBeNull();
    expect(await payload(base())).not.toHaveProperty("energyBasis");
  });
});

describe("local preamble", () => {
  const ask = (context: MikeChatContext, prompt = "something quick") =>
    askMike({ prompt, context, diet: "none", exclusions: [], now: NOW });

  it("keeps calorie-balance commentary out of unprompted recipe replies", async () => {
    for (const context of [base("reference"), base("personalized"), base()]) {
      const reply = await ask(context);
      expect(reply.suggestions.length).toBeGreaterThan(0);
      expect(reply.reply).not.toMatch(/left today|general 2,000|calorie target/);
    }
  });

  it("does not mention calories left or cap by a target when track-only", async () => {
    const reply = await ask(base("none", null));
    expect(reply.reply).not.toMatch(/left today|general 2,000|calorie target/);
  });

  it("still answers explicit reference requests honestly", async () => {
    const target = await askMike({ prompt: "what is my daily calorie target?", context: base("reference"), diet: "none", exclusions: [] });
    expect(target.reply).toMatch(/general reference is 2,000 kcal[^.]*not your personal goal/);
    const left = await askMike({ prompt: "how many calories do I have left?", context: withEnergy(base("reference"), 500), diet: "none", exclusions: [] });
    expect(left.reply).toMatch(/general 2,000 kcal reference/);
  });
});
