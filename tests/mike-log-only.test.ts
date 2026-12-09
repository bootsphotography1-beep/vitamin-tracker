import { afterEach, describe, expect, it, vi } from "vitest";
import { mikeAnswersEnabled, mikeRecipesEnabled } from "../src/lib/mikeFeatures";
import { askMike, MIKE_LOG_ONLY_REPLY, mikeLogOnlyReply, redFlagReply } from "../src/lib/mikeChat";
import { computeTotals } from "../src/lib/nutrition";

/** Owner, 2026-12-09: "remove meal suggestion for now until we get paying users,
 *  then we get a real API key. For now Mike should just log food into the diary." */

const context = { foodNames: ["oatmeal"], totals: computeTotals([], () => undefined).totals, targets: null, lowNutrients: ["magnesium" as const] };

afterEach(() => vi.restoreAllMocks());

describe("Mike logs food only (answers and recipe ideas are off)", () => {
  it("ships with Mike's answers and recipe suggestions switched off", () => {
    expect(mikeAnswersEnabled()).toBe(false);
    expect(mikeRecipesEnabled()).toBe(false);
  });

  it("answers a meal request with the logging line, no recipe cards and no network call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for (const prompt of ["What should I have for dinner?", "give me a high protein recipe", "how much protein do I need?", "hi"]) {
      const reply = await askMike({ prompt, diet: "none", exclusions: [], context });
      expect(reply.reply).toBe(MIKE_LOG_ONLY_REPLY);
      expect(reply.suggestions).toEqual([]);
      expect(reply.usedCloudAi).toBe(false);
      expect(reply.usedAppleIntelligence).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("tells people how to log, in plain words", () => {
    expect(MIKE_LOG_ONLY_REPLY).toMatch(/log food/i);
    expect(MIKE_LOG_ONLY_REPLY).toMatch(/2 eggs and toast/);
    expect(MIKE_LOG_ONLY_REPLY).not.toMatch(/recipe|suggest|idea/i);
  });

  it("keeps the caring red-flag reply and the food scale guide (both local)", async () => {
    const hard = "I keep starving myself and I hate my body";
    expect(mikeLogOnlyReply(hard)).toBe(redFlagReply(hard));
    expect(mikeLogOnlyReply(hard)).not.toBe(MIKE_LOG_ONLY_REPLY);
    const care = await askMike({ prompt: hard, diet: "none", exclusions: [], context });
    expect(care.reply).toBe(redFlagReply(hard));

    expect(mikeLogOnlyReply("How do I use a food scale?")).toMatch(/food scale/i);
    expect(mikeLogOnlyReply("what's for lunch")).toBe(MIKE_LOG_ONLY_REPLY);
  });
});
