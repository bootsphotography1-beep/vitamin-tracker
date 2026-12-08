import { afterEach, describe, expect, it } from "vitest";
import { FOOD_MAP } from "../src/data/foods";
import { askMike, buildHelpfulFallbackReply, type MikeChatContext } from "../src/lib/mikeChat";
import { mealMoment, mealMomentTags, remainingKcal, suggestionCalorieCap } from "../src/lib/mikeMealMoment";
import { classifyNoteLine, resolveNoteFoodLine, sharesFoodWord } from "../src/lib/mikeNotes";
import { computeTotals } from "../src/lib/nutrition";
import { setMikeRecipesEnabled } from "../src/lib/mikeFeatures";
import { suggestionsMeetMoment, type MikeRecipeSuggestion } from "../src/lib/mikeRecipeAssistant";

const at = (hour: number, minute = 0) => new Date(2026, 11, 7, hour, minute);

describe("meal moment: Mike knows the time of day", () => {
  it("maps the clock to a meal", () => {
    expect(mealMoment(at(7, 30)).slot).toBe("breakfast");
    expect(mealMoment(at(12, 15)).slot).toBe("lunch");
    expect(mealMoment(at(15, 30))).toMatchObject({ slot: "snacks", late: false });
    expect(mealMoment(at(18, 45)).slot).toBe("dinner");
    expect(mealMoment(at(21, 5))).toMatchObject({ slot: "snacks", late: true, label: "late evening" });
    expect(mealMoment(at(1, 0))).toMatchObject({ slot: "snacks", late: true });
  });

  it("caps ideas by what is left today and by the hour", () => {
    expect(suggestionCalorieCap(mealMoment(at(12)), 1860)).toBe(800);
    expect(suggestionCalorieCap(mealMoment(at(12)), 420)).toBe(420);
    // At 9 pm a small snack, even with lots left.
    expect(suggestionCalorieCap(mealMoment(at(21)), 1860)).toBe(300);
    // Over target: still something small, never nothing.
    expect(suggestionCalorieCap(mealMoment(at(18)), -200)).toBe(150);
    expect(suggestionCalorieCap(mealMoment(at(18)), null)).toBe(900);
  });

  it("works out calories left from the totals and the target", () => {
    expect(remainingKcal({ energy: { sum: 69 } }, { energy: 2000 })).toBe(1931);
    expect(remainingKcal({}, { energy: 2000 })).toBe(2000);
    expect(remainingKcal({ energy: { sum: 500 } }, null)).toBeNull();
  });

  it("tells the coach the time in short tags the server accepts (24 characters)", () => {
    const tags = mealMomentTags(mealMoment(at(21, 5)));
    expect(tags).toEqual(["time 9:05 pm", "meal now: late evening"]);
    expect(tags.every((tag) => tag.length <= 24)).toBe(true);
  });
});

describe("askMike suggests food that fits the hour and the calories left", () => {
  afterEach(() => setMikeRecipesEnabled(true));
  const oats = FOOD_MAP["oats"] ?? Object.values(FOOD_MAP)[0];
  const context = (eatenKcal: number): MikeChatContext => ({
    foodNames: [oats.name],
    totals: { ...computeTotals([], () => undefined).totals, energy: { sum: eatenKcal } } as MikeChatContext["totals"],
    targets: { energy: 2000, protein: 100, carbohydrates: 250, totalFat: 67 } as MikeChatContext["targets"],
    lowNutrients: [],
  });

  it("at 9 pm suggests small snacks, not a full meal", async () => {
    const reply = await askMike({ prompt: "what should I eat?", diet: "none", exclusions: [], context: context(140), now: at(21, 0) });
    const curated = reply.suggestions.filter((s) => s.kind === "curated");
    expect(curated.length).toBeGreaterThan(0);
    for (const s of curated) {
      if (s.kind !== "curated") continue;
      expect(s.evaluated.recipe.meal).toBe("snacks");
      expect(s.evaluated.kcal).toBeLessThanOrEqual(300);
    }
  });

  it("at breakfast time suggests breakfast within what is left", async () => {
    const reply = await askMike({ prompt: "give me some meal ideas", diet: "none", exclusions: [], context: context(1600), now: at(8, 0) });
    for (const s of reply.suggestions) {
      if (s.kind !== "curated") continue;
      expect(s.evaluated.recipe.meal).toBe("breakfast");
      expect(s.evaluated.kcal).toBeLessThanOrEqual(400);
    }
  });

  it("at 9 pm the light-snack lead-in matches the cards it introduces", async () => {
    const reply = await askMike({ prompt: "what should I eat?", diet: "none", exclusions: [], context: context(140), now: at(21, 5) });
    expect(reply.reply).toMatch(/^It's 9:05 pm, so I kept it light: a small snack under 300 kcal\./);
  });

  // Codex P2 on PR #1: when nothing light fits, the search drops the 300 kcal
  // ceiling and then the clock's snack slot. The lead-in must not still claim them.
  it("never claims a small snack under 300 kcal when the search had to widen", async () => {
    const reply = await askMike({ prompt: "something with chicken", diet: "none", exclusions: [], context: context(140), now: at(21, 5) });
    const curated = reply.suggestions.flatMap((s) => (s.kind === "curated" ? [s] : []));
    expect(curated.some((s) => s.evaluated.recipe.meal !== "snacks" || s.evaluated.kcal > 300)).toBe(true);
    expect(reply.reply).not.toMatch(/small snack|under 300 kcal/);
    expect(reply.reply).toMatch(/^It's 9:05 pm and nothing light matched that, so here are the closest ideas\./);
  });

  it("checks each card against the meal and ceiling it is introduced with", () => {
    const online = (estimatedCalories?: number): MikeRecipeSuggestion => ({
      kind: "online", id: `web-${estimatedCalories ?? "none"}`, title: "Fruit and nut bites", image: "", category: "Snack",
      ingredients: ["dates", "almonds"], steps: [], sourceName: "Example", estimatedCalories,
    });
    expect(suggestionsMeetMoment([online(220)], { mealSlot: "snacks", maxCalories: 300 })).toEqual({ mealSlot: true, maxCalories: true });
    expect(suggestionsMeetMoment([online(420)], { mealSlot: "snacks", maxCalories: 300 })).toEqual({ mealSlot: true, maxCalories: false });
    // No calorie number: it can't be shown to be under the ceiling.
    expect(suggestionsMeetMoment([online()], { mealSlot: "snacks", maxCalories: 300 }).maxCalories).toBe(false);
    expect(suggestionsMeetMoment([online(220)], { mealSlot: "breakfast", maxCalories: 300 }).mealSlot).toBe(false);
  });

  it("a slot the person names wins over the clock", async () => {
    const reply = await askMike({ prompt: "dinner ideas", diet: "none", exclusions: [], context: context(140), now: at(8, 0) });
    for (const s of reply.suggestions) {
      if (s.kind === "curated") expect(s.evaluated.recipe.meal).toBe("dinner");
    }
  });
});

describe("chat is never logged as food", () => {
  it("reads talk about the conversation as chat", () => {
    expect(classifyNoteLine("that wasn't a question tho").kind).toBe("question");
    expect(classifyNoteLine("that wasn’t a question tho").kind).toBe("question");
    expect(classifyNoteLine("you misunderstood me").kind).toBe("question");
    expect(classifyNoteLine("2 eggs and toast").kind).toBe("food");
    expect(classifyNoteLine("100 g grapes").kind).toBe("food");
    expect(classifyNoteLine("a banana").kind).toBe("food");
  });

  it("never logs a match that shares no word with the line", async () => {
    expect(sharesFoodWord("tho", "Grapes, red or green (European type, such as Thompson seedless), raw")).toBe(false);
    expect(sharesFoodWord("grapes", "Grapes, red or green, raw")).toBe(true);
    expect(sharesFoodWord("strawb", "Strawberries, raw")).toBe(true);
    expect((await resolveNoteFoodLine("that wasn't a question tho", {})).kind).toBe("not_food");
    expect((await resolveNoteFoodLine("100 g grapes", {})).kind).toBe("logged");
  });
});

describe("offline fallback for corrections", () => {
  it("owns the mistake instead of a generic pep talk", () => {
    const reply = buildHelpfulFallbackReply("that wasn't a question tho", { foodNames: [], totals: {} as never, targets: null, lowNutrients: [] });
    expect(reply).toMatch(/my mistake/i);
    expect(reply).toMatch(/didn't log anything/);
  });
});
