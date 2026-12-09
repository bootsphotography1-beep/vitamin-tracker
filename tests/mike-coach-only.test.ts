import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setMikeRecipesEnabled } from "../src/lib/mikeFeatures";
import { askMike } from "../src/lib/mikeChat";
import { computeTotals } from "../src/lib/nutrition";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const context = { foodNames: ["oatmeal"], totals: computeTotals([], () => undefined).totals, targets: null, lowNutrients: ["magnesium" as const] };

describe("Mike coaches (recipe suggestions are off)", () => {
  // Recipes are on in the app again (Round 14); this suite pins the coach-only mode.
  beforeEach(() => setMikeRecipesEnabled(false));
  afterEach(() => setMikeRecipesEnabled(true));

  it("answers a recipe request with coaching, never recipe cards", async () => {
    const reply = await askMike({ prompt: "give me a high protein dinner recipe", diet: "none", exclusions: [], context });
    expect(reply.suggestions).toEqual([]);
    expect(reply.reply.length).toBeGreaterThan(0);
  });

  it("introduces itself as a coach", async () => {
    const reply = await askMike({ prompt: "what can you do?", diet: "none", exclusions: [], context });
    expect(reply.reply).toMatch(/how you feel/);
    expect(reply.reply).not.toMatch(/what to make/);
  });
});
