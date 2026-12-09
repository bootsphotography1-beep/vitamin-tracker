// @vitest-environment node
/**
 * Talk to Mike: coaching by default.
 *
 * Talk ABOUT meals, work or habits is a conversation; explicit food, recipe,
 * log, target, diary and safety requests keep their own routes. Food is never
 * written to the diary from negation, hypotheticals, intentions, or a short
 * answer to Mike's own coaching question.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { askMike, buildHelpfulFallbackReply, isMikeRecipeRequest, isRedFlagPrompt, type MikeChatContext } from "../src/lib/mikeChat";
import { classifyNoteLine, isEatingTalk, precedingMikeTurn, type NoteDayDocument } from "../src/lib/mikeNotes";
import { computeTotals } from "../src/lib/nutrition";
import { SYSTEM_PROMPT, buildGroundedFallback, normalizeRequestBody } from "../supabase/functions/mike-chat/index.ts";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const ctx: MikeChatContext = {
  foodNames: [],
  totals: computeTotals([], () => undefined).totals,
  targets: null,
  lowNutrients: [],
};

const COACHING_LINES = [
  "I keep skipping lunch when work gets busy",
  "should I just skip dinner?",
  "I have to go straight to work.",
  "I just want to talk about something",
];

describe("coaching by default", () => {
  it("never treats talk about meals, work or habits as a recipe request", () => {
    for (const line of COACHING_LINES) expect(isMikeRecipeRequest(line), line).toBe(false);
  });

  it("answers those lines as a coach: no cards, no diary read, no 'calories left'", async () => {
    for (const line of COACHING_LINES) {
      const result = await askMike({ prompt: line, context: ctx, diet: "none", exclusions: [] });
      expect(result.suggestions, line).toEqual([]);
      expect(result.reply, line).not.toMatch(/USDA|Nothing logged|what.s left|No foods logged|kcal|recipe/i);
      expect(result.reply, line).not.toMatch(/Work stress is draining/i);
      expect(result.reply.length, line).toBeGreaterThan(20);
    }
  });

  it("asks at most one question and does not push a log CTA", () => {
    for (const line of COACHING_LINES) {
      const reply = buildHelpfulFallbackReply(line, ctx);
      expect((reply.match(/\?/g) ?? []).length, line).toBeLessThanOrEqual(1);
      expect(reply, line).not.toMatch(/log (?:it|one|your)|type one thing|tell me what you have eaten/i);
    }
  });

  it("keeps explicit food, recipe, shorthand, target, diary and safety routes", async () => {
    for (const line of [
      "lunch ideas", "dinner", "what should I eat for lunch", "something quick", "a quick high protein snack",
      "hungry", "I'm hungry, what should I eat?", "looking for a good dinner under 600 calories", "recipe for chicken",
    ]) {
      expect(isMikeRecipeRequest(line), line).toBe(true);
    }
    const target = await askMike({ prompt: "what is my daily calorie target?", context: ctx, diet: "none", exclusions: [] });
    expect(target.reply).toMatch(/2,000|profile|target/i);
    const diary = await askMike({ prompt: "how am I doing today?", context: { ...ctx, foodNames: ["Egg"] }, diet: "none", exclusions: [] });
    expect(diary.reply).toMatch(/Egg|logged/i);
    const left = await askMike({ prompt: "how many calories do I have left?", context: ctx, diet: "none", exclusions: [] });
    expect(left.reply).toMatch(/Nothing logged|left/i);
    const safety = await askMike({ prompt: "I have chest pain", context: ctx, diet: "none", exclusions: [] });
    expect(safety.reply).toMatch(/emergency|doctor/i);
  });

  it("still answers a meal request that mentions work or skipping as a recipe request", () => {
    expect(isMikeRecipeRequest("what should I eat for lunch when work gets busy?")).toBe(true);
    expect(isMikeRecipeRequest("quick lunch ideas for busy days")).toBe(true);
    expect(isMikeRecipeRequest("dinner ideas, skip the dairy")).toBe(true);
  });
});

describe("food log guard", () => {
  const TALK = [
    "I didn’t eat two eggs",
    "I didn't eat two eggs",
    "I could pack two eggs",
    "I’m trying to eat more eggs and toast",
    "I'll have two eggs later",
    "I haven't had breakfast",
    "I skipped breakfast",
    "I love eggs",
    "I usually have toast",
    "I want two eggs",
  ];

  it("routes negation, future, hypothetical and intention to conversation", () => {
    for (const line of TALK) {
      expect(isEatingTalk(line), line).toBe(true);
      expect(classifyNoteLine(line), line).toEqual({ kind: "question" });
    }
  });

  it("still logs explicit food lines", () => {
    for (const line of [
      "log two eggs", "please log 2 eggs and toast", "I had two eggs", "I ate 2 eggs for breakfast", "just had a coffee",
      "2 eggs", "two eggs and toast", "two eggs for breakfast", "an apple", "chicken, rice and broccoli",
      "I had two eggs and toast, trying to eat more protein", "add a banana",
    ]) {
      expect(classifyNoteLine(line), line).toEqual({ kind: "food" });
    }
  });

  it("still logs a real report that carries a trailing remark or a log lead-in", () => {
    for (const line of [
      "for breakfast I had two eggs, trying to eat more protein", "for lunch I had chicken and rice, I love it",
      "this morning I had two eggs and I want more", "tonight I had pizza, I love pizza", "dinner was salmon and rice, I love salmon",
      "2 eggs and toast, love it", "a banana, I need potassium", "2 eggs, trying to eat more protein",
      "I'll log two eggs", "I want to add a banana", "let's log two eggs", "I'm going to log 2 eggs",
    ]) {
      expect(classifyNoteLine(line), line).toEqual({ kind: "food" });
    }
    for (const line of ["two eggs is my usual", "I eat a lot of toast"]) {
      expect(classifyNoteLine(line, {}).kind, line).toBe("question");
    }
  });

  it("keeps a short answer to Mike's coaching question as conversation", () => {
    const previousMike = { text: "When do you usually get hungry?" };
    for (const line of ["Mornings.", "Yes", "yeah, mostly", "after lunch mostly"]) {
      expect(classifyNoteLine(line, { previousMike }), line).toEqual({ kind: "question" });
    }
    // A lone food answers "what did you have?"; a quantity always logs.
    expect(classifyNoteLine("coffee", { previousMike: { text: "What did you have for lunch?" } }).kind).not.toBe("question");
    expect(classifyNoteLine("a banana", { previousMike }), "a banana").toEqual({ kind: "food" });
    // Real food still logs, even right after a coaching question.
    for (const line of ["log two eggs", "I had a banana", "2 eggs", "eggs and toast"]) {
      expect(classifyNoteLine(line, { previousMike }), line).toEqual({ kind: "food" });
    }
  });

  it("does not misread the answer to a portion clarification as coaching", () => {
    const previousMike = { text: "How many eggs?", isClarification: true };
    for (const line of ["two", "2", "three eggs", "a couple"]) {
      expect(classifyNoteLine(line, { previousMike }), line).toEqual({ kind: "food" });
    }
    // A coaching question that is not a clarification is not a portion ask.
    expect(classifyNoteLine("Mornings.", { previousMike: { text: "What did you have for lunch?", isClarification: true } }).kind)
      .not.toBe("question");
  });

  it("finds Mike's immediately preceding message, skipping log receipts only", () => {
    const day: NoteDayDocument = {
      date: "2026-12-08",
      updatedAt: 0,
      entries: [
        { id: "u1", kind: "user", text: "hi", createdAt: 1 },
        { id: "m1", kind: "mike", text: "How many eggs?", createdAt: 2, isClarification: true },
        { id: "u2", kind: "user", text: "Mornings.", createdAt: 3 },
        { id: "u3", kind: "user", text: "Yes", createdAt: 4 },
      ],
    };
    expect(precedingMikeTurn(day, "u2")).toEqual({ text: "How many eggs?", isClarification: true });
    expect(precedingMikeTurn(day, "u3")).toBeNull();
    expect(precedingMikeTurn(day, "u1")).toBeNull();
    expect(precedingMikeTurn(undefined, "x")).toBeNull();
  });
});

describe("bare yes, safety and wording", () => {
  const withHistory = [
    { role: "user" as const, text: "dinner ideas" },
    { role: "mike" as const, text: "Here are two meals." },
    { role: "user" as const, text: "I keep skipping lunch when work gets busy" },
    { role: "mike" as const, text: "Does it happen most days?" },
  ];

  it("does not revive recipe cards from an earlier request on a bare yes", () => {
    for (const line of ["Yes", "ok", "sure"]) expect(isMikeRecipeRequest(line, withHistory), line).toBe(false);
  });

  it("still treats yes as a recipe follow-up when Mike offered ideas or the last ask was a recipe", () => {
    expect(isMikeRecipeRequest("yes", [{ role: "user", text: "dinner ideas" }, { role: "mike", text: "Want a quicker one?" }])).toBe(true);
    expect(isMikeRecipeRequest("sure", [{ role: "user", text: "I'm tired" }, { role: "mike", text: "Want me to suggest a few dinner ideas?" }])).toBe(true);
  });

  it("keeps first-person talk about meals away from recipe cards", () => {
    for (const line of ["I eat dinner late", "my dinner is always late", "I snack when I'm bored"]) {
      expect(isMikeRecipeRequest(line), line).toBe(false);
    }
    for (const line of ["I want something quick", "I need a light dinner", "I want dinner ideas"]) {
      expect(isMikeRecipeRequest(line), line).toBe(true);
    }
  });

  it("recognises more safety phrasings", async () => {
    for (const line of ["I'm thinking about ending it all", "I don't want to be alive", "I faint when I skip meals"]) {
      const result = await askMike({ prompt: line, context: ctx, diet: "none", exclusions: [] });
      expect(result.reply, line).toMatch(/emergency|doctor|988|crisis|support/i);
    }
  });

  it("does not echo personal disclosures back as 'got it'", () => {
    const history = [{ role: "mike" as const, text: "Is there anything health related I should know?" }];
    for (const line of ["I have diabetes", "I'm 15", "my dad died"]) {
      const reply = buildHelpfulFallbackReply(line, ctx, history);
      expect(reply, line).not.toMatch(/got it/i);
      expect(reply, line).toMatch(/thank you for telling me/i);
    }
  });
});

describe("current exchange and carried diet", () => {
  const history = [
    { role: "user" as const, text: "I keep skipping lunch when work gets busy" },
    { role: "mike" as const, text: "That's common. When do you usually get hungry?" },
  ];

  it("answers a short reply in the exchange it belongs to, without recipes or a log nudge", async () => {
    for (const prompt of ["Mornings.", "Yes", "Not really"]) {
      const result = await askMike({ prompt, context: ctx, diet: "none", exclusions: [], history });
      expect(result.suggestions, prompt).toEqual([]);
      expect(result.reply, prompt).not.toMatch(/USDA|recipe|log (?:it|one|your)|type one thing/i);
    }
    const mornings = await askMike({ prompt: "Mornings.", context: ctx, diet: "none", exclusions: [], history });
    expect(mornings.reply).toMatch(/^Mornings/);
  });

  const titles = (suggestions: Awaited<ReturnType<typeof askMike>>["suggestions"]) =>
    suggestions.flatMap((s) => (s.kind === "curated" ? [s.evaluated.recipe] : []));

  it("carries 'I'm vegetarian' to later recipes in the same chat", async () => {
    const chat = [
      { role: "user" as const, text: "I'm vegetarian" },
      { role: "mike" as const, text: "Got it, vegetarian it is." },
    ];
    const result = await askMike({ prompt: "dinner ideas", context: ctx, diet: "none", exclusions: [], history: chat });
    const recipes = titles(result.suggestions);
    expect(recipes.length).toBeGreaterThan(0);
    for (const recipe of recipes) expect(recipe.tags ?? [], recipe.title).not.toContain("meat");
    expect(result.reply).not.toMatch(/chicken|beef|pork|turkey|salmon|tuna|shrimp/i);
  });

  it("follows a correction and never loosens the saved profile", async () => {
    const corrected = [
      { role: "user" as const, text: "I'm vegetarian" },
      { role: "mike" as const, text: "Noted." },
      { role: "user" as const, text: "actually I'm not vegetarian" },
      { role: "mike" as const, text: "Okay." },
    ];
    const result = await askMike({ prompt: "dinner ideas", context: ctx, diet: "none", exclusions: [], history: corrected });
    expect(result.suggestions.length).toBeGreaterThan(0);
    // A saved vegan profile stays vegan even if the chat says "not vegetarian".
    const vegan = await askMike({ prompt: "dinner ideas", context: ctx, diet: "vegan", exclusions: [], history: corrected });
    for (const recipe of titles(vegan.suggestions)) expect(recipe.tags ?? [], recipe.title).not.toContain("dairy");
  });

  it("carries more diet phrasings and a vegetarian-to-vegan correction", async () => {
    for (const statement of ["vegetarian here", "I'm on a vegetarian diet", "my diet is vegetarian", "I'm a veggie", "I don't eat meat", "I'm plant-based"]) {
      const chat = [{ role: "user" as const, text: statement }, { role: "mike" as const, text: "Noted." }];
      const result = await askMike({ prompt: "dinner ideas", context: ctx, diet: "none", exclusions: [], history: chat });
      for (const recipe of titles(result.suggestions)) expect(recipe.tags ?? [], `${statement}: ${recipe.title}`).not.toContain("meat");
    }
    const chat = [
      { role: "user" as const, text: "I'm vegetarian" }, { role: "mike" as const, text: "Noted." },
      { role: "user" as const, text: "I'm not vegetarian, I'm vegan" }, { role: "mike" as const, text: "Okay." },
    ];
    const result = await askMike({ prompt: "dinner ideas", context: ctx, diet: "none", exclusions: [], history: chat });
    for (const recipe of titles(result.suggestions)) {
      expect(recipe.tags ?? [], recipe.title).not.toContain("meat");
      expect(recipe.tags ?? [], recipe.title).not.toContain("dairy");
    }
  });

  it("carries a stated dairy-free preference to later requests", async () => {
    const chat = [{ role: "user" as const, text: "I'm dairy free" }, { role: "mike" as const, text: "Noted." }];
    const result = await askMike({ prompt: "dinner ideas", context: ctx, diet: "none", exclusions: [], history: chat });
    for (const recipe of titles(result.suggestions)) expect(recipe.tags ?? [], recipe.title).not.toContain("dairy");
  });

  it("keeps allergy statements working alongside the stated diet", async () => {
    const chat = [
      { role: "user" as const, text: "I'm vegetarian and allergic to peanuts" },
      { role: "mike" as const, text: "Noted." },
    ];
    const result = await askMike({ prompt: "lunch ideas", context: ctx, diet: "none", exclusions: [], history: chat });
    for (const recipe of titles(result.suggestions)) {
      expect(recipe.tags ?? [], recipe.title).not.toContain("peanuts");
    }
  });
});

describe("online coach prompt and server fallback", () => {
  it("tells the model to talk with the person, ground answers and honor stated diets", () => {
    expect(SYSTEM_PROMPT).toMatch(/Answer the exact thing they just said/);
    expect(SYSTEM_PROMPT).toMatch(/ONE short, relevant question/);
    expect(SYSTEM_PROMPT).toMatch(/do not invent a recipe/i);
    expect(SYSTEM_PROMPT).toMatch(/states in this chat/);
    expect(SYSTEM_PROMPT).toMatch(/Do not state health numbers/);
  });

  it("falls back to a conversation, not a log nudge or a work-stress script", () => {
    const body = (prompt: string, history: unknown[] = []) => normalizeRequestBody({ prompt, history, candidateRecipes: [] });
    for (const prompt of COACHING_LINES) {
      const reply = buildGroundedFallback(body(prompt));
      expect(reply, prompt).not.toMatch(/Try typing one thing|Add whatever you eat/i);
      expect(reply, prompt).not.toMatch(/you do not need a plan/i);
    }
    const reply = buildGroundedFallback(body("Mornings.", [{ role: "mike", text: "When do you usually get hungry?" }]));
    expect(reply).toMatch(/tell me a bit more/i);
  });
});

describe("loose meal words and stated allergies", () => {
  const LOOSE_TALK = [
    "Do I need to eat breakfast?", "Must I eat lunch?", "Does breakfast matter?",
    "no idea", "not a clue", "because I feel fat", "I have no idea", "should I need to eat dinner?",
  ];

  it("keeps idioms and obligation questions out of the recipe route", async () => {
    for (const line of LOOSE_TALK) {
      expect(isMikeRecipeRequest(line), line).toBe(false);
      expect(classifyNoteLine(line).kind, line).toBe("question");
      const result = await askMike({ prompt: line, context: ctx, diet: "none", exclusions: [] });
      expect(result.suggestions, line).toEqual([]);
      expect(result.reply, line).not.toMatch(/USDA|kcal|recipe/i);
    }
  });

  it("still treats real meal requests that share those words as recipe requests", () => {
    for (const line of [
      "no idea what to eat", "any dinner ideas?", "I need dinner ideas", "I want a high protein breakfast", "need a quick lunch",
      "low fat dinner ideas", "something with protein", "give me some ideas for lunch",
    ]) {
      expect(isMikeRecipeRequest(line), line).toBe(true);
    }
  });

  it("answers an idiom 'fat' as talk, never as a macro lookup", async () => {
    const result = await askMike({ prompt: "because I feel fat", context: ctx, diet: "none", exclusions: [] });
    expect(result.suggestions).toEqual([]);
    expect(result.reply).not.toMatch(/total fat|g fat|\d+\s*g\b/i);
    // An explicit fat question is still a nutrient question.
    expect(isMikeRecipeRequest("high protein low fat dinner")).toBe(true);
  });

  const ALLERGY_LINES = ["I'm allergic to eggs", "I am allergic to peanuts", "i have a shellfish allergy", "my son is allergic to milk", "I avoid dairy", "I'm lactose intolerant"];

  it("treats a stated allergy as conversation, never a portion question or diary write", async () => {
    for (const line of ALLERGY_LINES) {
      expect(classifyNoteLine(line), line).toEqual({ kind: "question" });
      expect(isMikeRecipeRequest(line), line).toBe(false);
      const result = await askMike({ prompt: line, context: ctx, diet: "none", exclusions: [] });
      expect(result.suggestions, line).toEqual([]);
      expect(result.reply, line).not.toMatch(/how many|kcal|USDA/i);
      expect((result.reply.match(/\?/g) ?? []).length, line).toBeLessThanOrEqual(1);
    }
    const eggs = await askMike({ prompt: "I'm allergic to eggs", context: ctx, diet: "none", exclusions: [] });
    expect(eggs.reply).toMatch(/eggs/i);
    expect(eggs.reply).toMatch(/doctor/i);
    // An unfilterable allergen is not promised away.
    const kiwi = await askMike({ prompt: "I'm allergic to kiwi", context: ctx, diet: "none", exclusions: [] });
    expect(kiwi.reply).toMatch(/check each recipe/i);
    expect(kiwi.reply).not.toMatch(/keep .*out of/i);
  });

  it("does not turn 'Am I fat?', 'do we need…' or 'I avoid <nutrient>' into cards", async () => {
    for (const line of ["Am I fat?", "Do we need to eat breakfast?", "I look fat today"]) {
      expect(isMikeRecipeRequest(line), line).toBe(false);
      const result = await askMike({ prompt: line, context: ctx, diet: "none", exclusions: [] });
      expect(result.suggestions, line).toEqual([]);
    }
    // "I avoid carbs" is not a filterable allergen, so it never gets the allergy acknowledgement.
    expect(classifyNoteLine("I avoid junk food").kind).toBe("question");
    const reply = buildHelpfulFallbackReply("I avoid junk food", ctx);
    expect(reply).not.toMatch(/filter a few common ones/i);
  });

  it("carries gluten intolerance and logs a meal report that follows an allergy", async () => {
    const chat = [{ role: "user" as const, text: "I'm gluten intolerant" }, { role: "mike" as const, text: "Noted." }];
    const result = await askMike({ prompt: "lunch ideas", context: ctx, diet: "none", exclusions: [], history: chat });
    expect(result.suggestions.length).toBeGreaterThan(0);
    for (const s of result.suggestions) {
      if (s.kind === "curated") expect(s.evaluated.recipe.tags ?? [], s.evaluated.recipe.title).not.toContain("gluten");
    }
    expect(classifyNoteLine("I'm allergic to eggs, I had toast")).toEqual({ kind: "food", foodText: "I had toast" });
    expect(classifyNoteLine("I avoid dairy but I had two eggs")).toEqual({ kind: "food", foodText: "I had two eggs" });
  });

  it("still logs a meal report that mentions an allergy afterwards, and keeps urgent cases urgent", async () => {
    expect(classifyNoteLine("I had two eggs, I'm allergic to nuts")).toEqual({ kind: "food", foodText: "I had two eggs" });
    expect(classifyNoteLine("log two eggs")).toEqual({ kind: "food" });
    for (const line of ["I'm allergic to peanuts and my throat is closing", "severe allergic reaction, my lips are swelling", "I think I'm having an allergic reaction, I can't breathe"]) {
      expect(isRedFlagPrompt(line), line).toBe(true);
      expect(classifyNoteLine(line).kind, line).toBe("question");
      const result = await askMike({ prompt: line, context: ctx, diet: "none", exclusions: [] });
      expect(result.reply, line).toMatch(/emergency|doctor|checked/i);
      expect(result.reply, line).not.toMatch(/keep .* out of the meal ideas/i);
    }
  });

  it("carries a stated allergy into later suggestions in the same chat", async () => {
    const chat = [
      { role: "user" as const, text: "I'm allergic to eggs" },
      { role: "mike" as const, text: "Thanks for telling me." },
      { role: "user" as const, text: "Do I need to eat breakfast?" },
      { role: "mike" as const, text: "It depends on your day." },
    ];
    const result = await askMike({ prompt: "breakfast ideas", context: ctx, diet: "none", exclusions: [], history: chat });
    const recipes = result.suggestions.flatMap((s) => (s.kind === "curated" ? [s.evaluated.recipe] : []));
    expect(recipes.length).toBeGreaterThan(0);
    for (const recipe of recipes) expect(recipe.tags ?? [], recipe.title).not.toContain("eggs");
    // Two allergens, and a follow-up that is not the first turn after the statement.
    const both = await askMike({
      prompt: "something quick for dinner", context: ctx, diet: "none", exclusions: [],
      history: [{ role: "user", text: "I'm allergic to dairy and peanuts" }, { role: "mike", text: "Noted." }, { role: "user", text: "no idea" }, { role: "mike", text: "That's okay." }],
    });
    for (const s of both.suggestions) {
      if (s.kind !== "curated") continue;
      expect(s.evaluated.recipe.tags ?? [], s.evaluated.recipe.title).not.toContain("dairy");
      expect(s.evaluated.recipe.tags ?? [], s.evaluated.recipe.title).not.toContain("peanuts");
    }
  });
});

describe("native on-device coaching bridge", () => {
  const swift = readFileSync(new URL("../native/ios/App/App/MikeFoundationModelsPlugin.swift", import.meta.url), "utf8");

  it("never reuses a cached session, so a prior thread cannot leak into a new one", () => {
    expect(swift).not.toMatch(/cachedSession|state\.store\(session|sessionKey|resetSession/);
    expect(swift).toMatch(/LanguageModelSession\(instructions: instructions\)/);
    expect(swift).toMatch(/userMessage\(prompt: prompt, history: modeSwitched \? \[\] : history\)/);
  });

  it("only frames a short follow-up around recipe cards when cards are present", () => {
    expect(swift).toMatch(/followUpNote\(prompt: prompt, hasCards: !candidates\.isEmpty\)/);
    expect(swift).toMatch(/There are no recipe cards this turn, so do not talk about recipe cards/);
  });

  it("carries the web coaching rules, energy basis and stated allergies", () => {
    expect(swift).toMatch(/Answer the exact thing they just said/);
    expect(swift).toMatch(/ONE short, relevant question/);
    expect(swift).toMatch(/is a conversation, not a request for food/);
    expect(swift).toMatch(/I'm allergic to eggs/);
    expect(swift).toMatch(/energyBasis is \\"reference\\"/);
    expect(swift).toMatch(/energyBasis is \\"none\\"[^"]*never mention a calorie target/);
    expect(swift).toMatch(/Do not state health numbers/);
  });
});
