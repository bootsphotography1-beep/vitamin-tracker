import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOOD_MAP } from "../src/data/foods";
import { formatNumber } from "../src/lib/format";
import { askMike, type MikeChatContext } from "../src/lib/mikeChat";
import { computeTotals, type DiaryEntryLike } from "../src/lib/nutrition";
import { resolveEnergyTarget } from "../src/lib/nutritionTargets";
import { installLegacyRecipeBridge, removeLegacyRecipeBridge } from "./legacyRecipeBridge";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


beforeEach(installLegacyRecipeBridge);
afterEach(() => {
  removeLegacyRecipeBridge();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const oats = FOOD_MAP["usda-173904"]!;
const entries: DiaryEntryLike[] = [{ foodId: oats.id, grams: 100, meal: "breakfast" }];
const totals = computeTotals(entries, (id) => FOOD_MAP[id]).totals;
const targets = { energy: 2_650, protein: 130, carbohydrates: 330, totalFat: 88 };

function context(overrides: Partial<MikeChatContext> = {}): MikeChatContext {
  return {
    foodNames: [oats.name],
    totals,
    targets,
    lowNutrients: [],
    ...overrides,
  };
}

const ask = (prompt: string, ctx: MikeChatContext) =>
  askMike({ prompt, context: ctx, diet: "none", exclusions: [] });

const DAILY_TARGET_PROMPTS = [
  "What is my daily calorie target?",
  "how many calories should I eat a day?",
  "how many calories should I be eating?",
  "what's my calorie goal",
] as const;

describe("Mike · daily calorie target", () => {
  it("keeps a personalized 'calories left' answer numeric and toward the target", async () => {
    const reply = await ask("Calories left?", context({ energyBasis: "personalized" }));
    expect(reply.reply).toContain(
      `${formatNumber(targets.energy - totals.energy.sum!, "kcal")} kcal left toward your calories target`,
    );
    expect(reply.reply).not.toContain("2,000 kcal reference");
  });

  it("words a reference-basis 'calories left' against the general 2,000 kcal reference", async () => {
    const reply = await ask("Calories left?", context({ energyBasis: "reference" }));
    expect(reply.reply).toContain("general 2,000 kcal reference");
    expect(reply.reply).not.toContain("your calorie target");
    expect(reply.reply).toMatch(/age, height, weight, sex and activity/);
  });

  it("says track-only has no calorie target when there is no energy basis", async () => {
    const reply = await ask("Calories left?", context({ energyBasis: "none", targets: null }));
    expect(reply.reply).toContain("track-only");
    expect(reply.reply).toContain("no calorie target");
    expect(reply.reply).toContain(`${formatNumber(totals.energy.sum!, "kcal")} kcal`);
    expect(reply.reply).not.toContain("2,000");
  });

  it("answers a plain daily-target question from the energy basis", async () => {
    for (const prompt of DAILY_TARGET_PROMPTS) {
      const personalized = await ask(prompt, context({ energyBasis: "personalized" }));
      expect(personalized.reply, prompt).toContain("2,650");
      expect(personalized.reply, prompt).toContain("profile and activity");
      expect(personalized.reply, prompt).toContain("general suggestion, not medical advice");

      const reference = await ask(prompt, context({ energyBasis: "reference" }));
      expect(reference.reply, prompt).toContain("population reference");
      expect(reference.reply, prompt).toContain("2,000");
      expect(reference.reply, prompt).not.toContain("daily target is about");

      const trackOnly = await ask(prompt, context({ energyBasis: "none", targets: null }));
      expect(trackOnly.reply, prompt).toContain("track-only");
      expect(trackOnly.reply, prompt).not.toContain("daily target is about");
    }
  });

  it("does not hijack a calorie-budgeted meal or a 'calories left' question", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ meals: [] }),
    } as Response);

    const meal = await ask("500 calorie dinner", context({ energyBasis: "personalized" }));
    expect(meal.reply).not.toContain("daily target is about");
    expect(meal.suggestions.length).toBeGreaterThan(0);

    const left = await ask("Calories left?", context({ energyBasis: "personalized" }));
    expect(left.reply).not.toContain("daily target is about");
    expect(left.reply).toContain("kcal left");
  });

  it("resolves the energy basis the context reports", () => {
    const profile = { age: 30, heightCm: 175, weightKg: 70, sex: "male" as const, activity: "light" as const };
    expect(resolveEnergyTarget(profile, "very-active").basis).toBe("personalized");
    expect(resolveEnergyTarget({}, null).basis).toBe("reference");
    expect(resolveEnergyTarget({ goal: "track-only" }, null).basis).toBe("none");
  });
});
