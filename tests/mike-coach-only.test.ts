import { describe, expect, it } from "vitest";
import { askMike } from "../src/lib/mikeChat";
import { computeTotals } from "../src/lib/nutrition";

const context = { foodNames: ["oatmeal"], totals: computeTotals([], () => undefined).totals, targets: null, lowNutrients: ["magnesium" as const] };

describe("Mike coaches (recipe suggestions are off)", () => {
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
