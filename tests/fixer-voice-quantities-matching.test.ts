import { describe, expect, it } from "vitest";
import { classifyNoteLine } from "../src/lib/mikeNotes";
import { isRedFlagPrompt, redFlagReply, isMikeRecipeRequest } from "../src/lib/mikeChat";
import {
  isLikelyFoodLogUtterance,
  isStrictNameMatch,
  normalizeSpokenQuantities,
  parseFoodLogLocally,
  resolveVoiceFoodItems,
  splitTrailingQuestion,
} from "../src/lib/voiceFoodLog";

const q = (text: string) => parseFoodLogLocally(text).items.map((i) => [i.query, i.quantity, i.unit, i.estimatedGrams]);

describe("spoken quantities stay inside one item", () => {
  it("one and a half cups of pasta is one item", () => {
    expect(q("one and a half cups of pasta")).toEqual([["pasta", 1.5, "cup", 360]]);
  });
  it("a hundred grams of chicken keeps its amount", () => {
    expect(q("a hundred grams of chicken")).toEqual([["chicken", 100, "g", 100]]);
  });
  it("two hundred and fifty grams of rice and a banana", () => {
    expect(q("two hundred and fifty grams of rice and a banana").map((r) => r.slice(0, 3))).toEqual([
      ["rice", 250, "g"],
      ["banana", 1, "banana"],
    ]);
  });
  it("half, a half, half a, a couple of, a few", () => {
    expect(q("a half cup of rice")[0].slice(0, 3)).toEqual(["rice", 0.5, "cup"]);
    expect(q("half a banana")[0].slice(0, 2)).toEqual(["banana", 0.5]);
    expect(q("a couple of eggs")[0].slice(0, 2)).toEqual(["eggs", 2]);
    expect(q("a few almonds")[0].slice(0, 2)).toEqual(["almonds", 3]);
    expect(q("two and a half cups of milk")[0].slice(0, 3)).toEqual(["milk", 2.5, "cup"]);
  });
  it("still splits foods on and / commas", () => {
    expect(q("two eggs, toast and a coffee").map((r) => r[0])).toEqual(["eggs", "toast", "coffee"]);
    expect(normalizeSpokenQuantities("half and half")).toBe("half and half");
  });
});

describe("a trailing question is split off the foods", () => {
  it("splits at the question", () => {
    expect(splitTrailingQuestion("2 protein bars, then a question: how much protein is that?")).toEqual({
      food: "2 protein bars",
      question: "how much protein is that?",
    });
    const p = parseFoodLogLocally("2 protein bars, then a question: how much protein is that?");
    expect(p.items.map((i) => i.query)).toEqual(["protein bars"]);
    expect(p.question).toBe("how much protein is that?");
  });
  it("does not split a pure question or a plain log", () => {
    expect(splitTrailingQuestion("how many calories are in 2 eggs?").question).toBeNull();
    expect(splitTrailingQuestion("2 eggs and a banana").question).toBeNull();
  });
  it("routes on the notes page and voice router as a log plus question", () => {
    const line = "2 protein bars, then a question: how much protein is that?";
    expect(isLikelyFoodLogUtterance(line)).toBe(true);
    expect(classifyNoteLine(line)).toEqual({
      kind: "food",
      foodText: "2 protein bars",
      question: "how much protein is that?",
    });
  });
});

describe("recipe intent beats the loose food-log heuristic", () => {
  it.each(["something with salmon", "what can I make with chicken and rice", "ideas for dinner"])("%s", (p) => {
    expect(isMikeRecipeRequest(p)).toBe(true);
    expect(isLikelyFoodLogUtterance(p)).toBe(false);
  });
});

describe("red flags", () => {
  it.each([
    "I feel faint",
    "I think I'm going to pass out",
    "I passed out earlier",
    "I'm dizzy and have chest pain",
    "I'm having trouble breathing",
    "I'm having a severe allergic reaction",
    "my lips are swelling",
    "my face is drooping and my speech is slurred",
  ])("%s", (p) => {
    expect(isRedFlagPrompt(p)).toBe(true);
    const reply = redFlagReply(p) ?? "";
    expect(reply).toMatch(/emergency|doctor|988/i);
    expect(reply).not.toMatch(/you have|diagnos(?:is|ed) with/i);
  });
  it("does not flag ordinary food lines", () => {
    expect(isRedFlagPrompt("2 eggs and a faint hint of garlic toast")).toBe(false);
    expect(isRedFlagPrompt("a bowl of oatmeal")).toBe(false);
  });
});

describe("name matching", () => {
  it("rejects modifier-only matches", () => {
    expect(isStrictNameMatch("Peanut butter, smooth", "butter")).toBe(false);
    expect(isStrictNameMatch("Butter, salted", "butter")).toBe(true);
    expect(isStrictNameMatch("Oat bran, raw", "oats")).toBe(false);
    expect(isStrictNameMatch("French toast, frozen", "bread")).toBe(false);
  });
});

const TABLE: Array<{ say: string; foods: RegExp[]; kcal: [number, number] }> = [
  { say: "butter", foods: [/^Butter/i], kcal: [60, 120] },
  { say: "toast", foods: [/bread/i], kcal: [50, 160] },
  { say: "a bowl of oatmeal", foods: [/oatmeal.*cooked/i], kcal: [120, 300] },
  { say: "porridge", foods: [/oatmeal.*cooked/i], kcal: [120, 300] },
  { say: "a bowl of oats", foods: [/oatmeal.*cooked|oats.*cooked/i], kcal: [120, 300] },
  { say: "rice", foods: [/rice.*cooked/i], kcal: [150, 320] },
  { say: "a cup of rice", foods: [/rice.*cooked/i], kcal: [180, 320] },
  { say: "2 eggs", foods: [/^Egg/i], kcal: [120, 200] },
  { say: "a banana", foods: [/banana/i], kcal: [80, 130] },
  { say: "an apple", foods: [/apple/i], kcal: [70, 120] },
  { say: "one and a half cups of pasta", foods: [/pasta/i], kcal: [250, 520] },
  { say: "a hundred grams of chicken", foods: [/chicken/i], kcal: [110, 250] },
  { say: "a salmon fillet", foods: [/salmon/i], kcal: [180, 400] },
  { say: "a slice of toast with butter", foods: [/bread/i, /^Butter/i], kcal: [100, 260] },
  { say: "coffee with milk", foods: [/coffee/i, /milk/i], kcal: [5, 60] },
  { say: "a glass of milk", foods: [/milk/i], kcal: [80, 170] },
  { say: "greek yogurt", foods: [/yogurt/i], kcal: [80, 260] },
  { say: "2 tbsp peanut butter", foods: [/peanut butter/i], kcal: [150, 240] },
];

describe("spoken meal table", () => {
  it.each(TABLE)("$say", async ({ say, foods, kcal }) => {
    const parsed = parseFoodLogLocally(say);
    expect(parsed.items.length).toBe(foods.length);
    const resolved = await resolveVoiceFoodItems(parsed.items, { offlineOnly: true });
    resolved.forEach((item, i) => {
      expect(item.food?.name ?? "(none)").toMatch(foods[i]);
    });
    const total = resolved.reduce((sum, item) => sum + (item.calories ?? 0), 0);
    expect(total).toBeGreaterThanOrEqual(kcal[0]);
    expect(total).toBeLessThanOrEqual(kcal[1]);
  });
});
