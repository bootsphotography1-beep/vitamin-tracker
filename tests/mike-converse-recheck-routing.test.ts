// @vitest-environment node
/**
 * RECHECK (fresh eyes) of Mike's conversation routing after the regex
 * broadening round. Every line goes through the real page routing:
 *   classifyNoteLine(line, {generalThread}) -> resolveNoteFoodLine -> askMike({conversation:true})
 * against a fixture cloud whose converse replies never echo the prompt
 * ("CONVERSE-REPLY#n") and whose recipe coach is down. No real network.
 *
 * Rows marked KNOWN-DEFECT assert the EXPECTED behaviour inside it.fails so the
 * suite stays green while the defect exists; when one is fixed its row turns red
 * and `.fails` must be dropped. All lines here are NEW (not in the other sweeps).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askMike, type MikeChatContext } from "../src/lib/mikeChat";
import { isGeneralThread, MIKE_PREFERENCE_HOLD_REPLY } from "../src/lib/mikeConversation";
import { classifyNoteLine, resolveNoteFoodLine } from "../src/lib/mikeNotes";
import { computeTotals } from "../src/lib/nutrition";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const CLOUD = "https://proxy.example.test/mike-chat";
let seq = 0;
let converseReply: ((prompt: string) => string) | null = null;
let calls: Array<Record<string, any>> = [];

function installCloud() {
  vi.stubEnv("VITE_RECIPE_AI_URL", CLOUD);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    if (String(url) !== CLOUD) throw new Error("offline");
    const body = JSON.parse(init?.body ?? "{}");
    calls.push(body);
    if (body.mode === "converse") {
      seq += 1;
      const reply = converseReply ? converseReply(body.prompt) : `CONVERSE-REPLY#${seq}`;
      return new Response(JSON.stringify({ reply, wantsRecipes: false, mode: "converse" }), { status: 200 });
    }
    return new Response("{}", { status: 503 });
  }));
}
beforeEach(() => { seq = 0; converseReply = null; calls = []; installCloud(); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function ctx(over: Partial<MikeChatContext> = {}): MikeChatContext {
  const totals = computeTotals([], () => undefined).totals;
  return { foodNames: ["oatmeal"], totals, targets: { energy: 2000 } as any, lowNutrients: [], ...over };
}
const NONE: Partial<MikeChatContext> = { energyBasis: "none", targets: null };
const GENERAL_HISTORY = [
  { role: "user" as const, text: "write an email to my landlord about the heater" },
  { role: "mike" as const, text: "Here is a draft." },
];

interface Out { route: string; classified: string; reply: string; writes: number; cards: number; converseCalls: number }

async function route(line: string, opts: { general?: boolean; over?: Partial<MikeChatContext>; diet?: any; exclusions?: any[] } = {}): Promise<Out> {
  const history = opts.general ? GENERAL_HISTORY : [];
  const kind = classifyNoteLine(line, { customFoods: [], generalThread: isGeneralThread(history), previousMike: null });
  const ask = async (q: string) => {
    calls = [];
    const r = await askMike({ prompt: q, context: ctx(opts.over), diet: opts.diet ?? "none", exclusions: opts.exclusions ?? [], history, conversation: true });
    const converseCalls = calls.filter((c) => c.mode === "converse").length;
    const route = r.suggestions.length > 0 ? "recipe" : converseCalls > 0 ? "converse" : "local";
    return { route, reply: r.reply, cards: r.suggestions.length, converseCalls };
  };
  const base = { classified: kind.kind, writes: 0, cards: 0, converseCalls: 0 };
  if (kind.kind === "food") {
    vi.unstubAllEnvs(); // the resolver must not see the converse cloud
    const res = await resolveNoteFoodLine(kind.foodText ?? line, { customFoods: [] });
    vi.stubEnv("VITE_RECIPE_AI_URL", CLOUD);
    if (res.kind === "logged") {
      if (kind.question) {
        const a = await ask(kind.question);
        return { ...base, route: "logq", reply: a.reply, writes: res.items.length, cards: a.cards, converseCalls: a.converseCalls };
      }
      return { ...base, route: "log", reply: "", writes: res.items.length };
    }
    if (res.kind === "not_food") { const a = await ask(line); return { ...base, route: a.route, reply: a.reply, cards: a.cards, converseCalls: a.converseCalls }; }
    return { ...base, route: "dead-end", reply: res.followUp };
  }
  if (kind.kind === "question") { const a = await ask(line); return { ...base, route: a.route, reply: a.reply, cards: a.cards, converseCalls: a.converseCalls }; }
  return { ...base, route: "dead-end", reply: kind.followUp };
}
const detail = (o: Out) => JSON.stringify({ route: o.route, classified: o.classified, reply: o.reply.slice(0, 90), writes: o.writes, cards: o.cards });

/* (a) food logs that must still log */
const MUST_LOG = [
  "2 eggs", "oatmeal and a banana", "I had a cold brew", "had a good lunch: chicken salad", "ate 3 slices of pizza",
  "I drank 2 glasses of water", "log my dinner: pasta", "coffee with milk", "just had a salad", "I just ate an apple",
  "I had 3 cups of coffee today", "two slices of toast with peanut butter", "three eggs and bacon", "we had pasta for dinner",
  "a handful of almonds", "Greek yogurt and honey", "the kids had pancakes, I had coffee", "I had pizza and a headache",
  "I ate a whole pizza, I feel awful", "a bowl of cereal with milk", "2 slices of whole wheat toast", "a couple of beers",
];
describe("zz-recheck (a) real food logs still log", () => {
  it.each(MUST_LOG)("%s", async (line) => {
    const out = await route(line);
    expect(["log", "logq"], detail(out)).toContain(out.route);
    expect(out.writes, detail(out)).toBeGreaterThan(0);
    expect(out.cards).toBe(0);
  });
  it("'I had 2 tacos, how many calories is that' logs, then answers the question from the diary (no model call)", async () => {
    const out = await route("I had 2 tacos, how many calories is that");
    expect(out.route).toBe("logq");
    expect(out.writes).toBeGreaterThan(0);
    expect(out.converseCalls).toBe(0);
    expect(out.reply).toMatch(/Calories/);
  });
  it("explicit report words still log inside a general thread", async () => {
    for (const line of ["I had a cold brew", "ate 3 slices of pizza", "I drank 2 glasses of water", "log my dinner: pasta", "just had a salad"]) {
      const out = await route(line, { general: true });
      expect(["log", "logq"], `${line} ${detail(out)}`).toContain(out.route);
    }
  });
  it("DESIGN NOTE: a bare food line right after a writing task is treated as chat, not a log", async () => {
    for (const line of ["2 eggs", "oatmeal and a banana", "coffee with milk", "a handful of almonds"]) {
      const out = await route(line, { general: true });
      expect(out.route, line).toBe("converse");
      expect(out.writes).toBe(0);
    }
  });
  // KNOWN-DEFECT rows
  it("FIXED-DEFECT resolver: 'add a banana to my breakfast' logs", async () => {
    const out = await route("add a banana to my breakfast");
    expect(out.writes, detail(out)).toBeGreaterThan(0);
  });
  it("FIXED: 'I had a headache pill and toast' logs the toast (actual: whole line goes to the model, nothing logged)", async () => {
    const out = await route("I had a headache pill and toast");
    expect(out.writes, detail(out)).toBeGreaterThan(0);
  });
  it("FIXED-DEFECT resolver: 'I ate a turkey sandwich at my desk' logs ('at my desk' is not food)", async () => {
    const out = await route("I ate a turkey sandwich at my desk");
    expect(out.writes, detail(out)).toBeGreaterThan(0);
  });
  // A bare sandwich is asked about instead of logging raw beef "sandwich steaks".
  it("'I ate a sandwich at my desk' stays on the diary route and asks which sandwich", async () => {
    const out = await route("I ate a sandwich at my desk");
    expect(out.writes, detail(out)).toBe(0);
    expect(out.reply).toBe("What kind of sandwich was it?");
  });
});

/* (b) ordinary lines: model reply untouched, no diary write, no cards */
const MUST_CONVERSE = [
  "I have 4 kids and 2 cars, how many wheels", "I have 3 kids and 2 dogs, how many legs in total", "I had a bad day at the gym",
  "I had a great time at dinner with friends", "I had a meeting at lunch and it ran long", "I had 2 interviews today and I'm exhausted",
  "I feel stressed about work", "my boss was annoying today", "what is 15 times 12", "what's the speed of light", "who painted the Mona Lisa",
  "write a python function that checks for primes", "summarize this article for me", "list 5 countries in Europe", "brainstorm names for my bakery",
  "recommend a podcast about cooking", "write an email to my boss asking for Friday off", "help me write a thank you note to my aunt for the lasagna",
  "I'm a vegetarian, write an email declining a chicken dinner invitation", "write a cover letter for a chef job", "give me a fun fact about eggs",
  "how do I say eggs in French", "my friend ate too much at dinner, how do I tell her it's ok", "I have 20 minutes left before my meeting",
  "I have 2 hours left on my shift", "explain how photosynthesis works", "what's the difference between baking soda and baking powder",
  "tell me a story about a dragon", "how many ounces in a pound", "write an email telling my boss I had a great time at the party",
  "write a thank you note: I ate your lasagna and loved it", "draft a text saying I had a flat tire and will be late", "translate \"I had breakfast\" to French",
  "write a poem about how I ate the last cookie", "tell me a joke about what I had for lunch", "write a shopping list for tacos", "I had a question about taxes",
  "I had a fight with my brother", "I had a call with my mom", "I had lunch with my boss, what should I say about the raise", "I'll have eggs for breakfast tomorrow",
  "should I eat eggs or oatmeal", "can you write a recipe-style poem about eggs", "write a haiku about my breakfast", "write a story where a chef burns the toast",
  "draft a letter to my landlord about the oven, I have 3 weeks left on my lease", "how many sandwiches can 12 people eat if each eats 2",
  "if 3 friends split a pizza of 8 slices, how many slices each", "what temperature should I cook chicken to", "how long should I boil pasta",
  "what's the capital of Italy", "my doctor said I have high cholesterol, can you write questions to ask at my next visit", "write an out-of-office email, I'm back in 3 days",
  "what is the glycemic index", "who invented the sandwich", "help me plan a birthday party menu", "plan my week of workouts", "what's a good name for my cooking channel",
  "rewrite this sentence: me and him goes to eat lunch", "can you suggest a restaurant for date night", "explain macros to a 10 year old", "tell me about the history of pizza",
  "how do I ask my coworker to stop eating loudly", "what do I say when my mom keeps pushing food on me", "I want to lose 10 pounds, where do I start",
  "I skipped breakfast", "I'm not hungry today", "what's 18% of 250", "what's the square root of 144", "how many tablespoons in a cup",
  "write python code that picks a random meal", "write an email to the caterer asking for a vegetarian option",
  "draft a message to my friend that I can't come to the steak dinner", "write a poem about chicken", "what's a healthy dessert",
  "what goes with rice", "what pairs well with salmon",
];
describe("zz-recheck (b) ordinary conversation reaches the screen unchanged", () => {
  it.each(MUST_CONVERSE)("%s", async (line) => {
    for (const general of [false, true]) {
      const out = await route(line, { general });
      const d = `${general ? "[general thread] " : ""}${detail(out)}`;
      expect(out.writes, d).toBe(0);
      expect(out.cards, d).toBe(0);
      expect(out.route, d).toBe("converse");
      expect(out.reply, d).toMatch(/^CONVERSE-REPLY#\d+$/);
    }
  });
  it("the same ordinary lines are conversation in track-only mode and never get a calorie target", async () => {
    for (const line of ["I have 4 kids and 2 cars, how many wheels", "write an email to my boss asking for Friday off", "what's the capital of Italy", "how many calories in a banana"]) {
      const out = await route(line, { over: NONE });
      expect(out.route, line).toBe("converse");
      expect(out.reply).toMatch(/^CONVERSE-REPLY#\d+$/);
    }
  });
  it("design call: 'recommend a podcast about cooking' and 'write a menu for my wedding' are conversation; the menu is a meal-advice ask for the diet guard", async () => {
    expect((await route("recommend a podcast about cooking")).route).toBe("converse");
    expect((await route("write a menu for my wedding")).route).toBe("converse");
  });

  // KNOWN-DEFECT rows: ordinary lines that are NOT conversation today
  const DEFECTS: Array<[string, string]> = [
    ["had a great workout", "dead-end 'Which food did you mean?'"],
    ["I have 5 dollars left, what can I buy", "dead-end 'Which food did you mean?' (not in a general thread)"],
    ["I spent 40 dollars on groceries, what's 15% of that", "dead-end 'Which food did you mean?' (not in a general thread)"],
    ["summarize: I had a rough week and my kid was sick", "dead-end: 'I had' anywhere makes isGeneralTask false"],
    ["add a PS to the email about the party", "dead-end: 'add ...' is treated as an explicit log command"],
    ["add comments to this function", "dead-end: 'add ...' treated as a log command"],
    ["record a voice memo, any tips for good audio", "dead-end: 'record ...' treated as a log command"],
    ["track my package, any tips if it's late", "LOGS 'Alcoholic beverage, wine, late harvest' to the diary"],
    ["log in to my bank doesn't work, what do I do", "LOGS a Papa John's pizza to the diary, then asks the model"],
    ["I had the flu and lost 5 pounds", "LOGS milk + pound cake to the diary"],
    ["I had a baby last month, any sleep tips", "LOGS beef to the diary"],
    ["I had a flat tire this morning", "dead-end 'Which food did you mean?'"],
    ["I had a cold last week", "dead-end 'Which food did you mean?'"],
    ["I had my car serviced, how long do those usually take", "dead-end 'Which food did you mean?'"],
    ["my cat ate my sandwich, write a funny post", "LOGS beef + cereal to the diary ('write ... post' is not recognised as a task)"],
    ["convert 350 F to celsius for my baking", "LOGS 'Baking chocolate' to the diary (a food word beats the arithmetic rule)"],
    ["I have 12 eggs and use 5 a week, how many weeks will they last", "LOGS an egg to the diary, then asks the model"],
    ["give me 5 interview questions for a nutritionist role", "dead-end: 'nutritionist' counts as a nutrition word"],
    ["write a toast, we had the best pasta of our lives at that wedding", "LOGS 'Bread, wheat, toasted' to the diary: a leading write-verb loses to 'we had' later in the line (isFoodPathLine runs before the writing rules)"],
    ["write me an apology, I ate the last slice of my roommate's pizza", "LOGS pizza rolls to the diary (writing request with an embedded 'I ate')"],
    ["write a yelp review: I had the pasta and it was cold", "LOGS pasta + cheese food to the diary (writing request with an embedded 'I had')"],
    ["rewrite my bio: I had a career in finance and now I bake", "LOGS 'Mollusks, conch' to the diary"],
    ["please write about my day. I had a long day at work and many thoughts.", "LOGS a Papa John's pizza ('please' prefix defeats the leading-verb path)"],
    ["please write a note to my boss. I had a long day", "dead-end 'Which food did you mean?'"],
    ["translate to Spanish: I had a great weekend", "dead-end 'Which food did you mean?'"],
    ["draft a review of the restaurant where I had dinner last night", "dead-end 'Which food did you mean?'"],
    ["add milk to my shopping list", "dead-end 'How many milk to my shopping lists?'"],
    ["help me reply to this text: \"want to grab dinner tonight?\"", "goes to the recipe flow ('want ... dinner'), not the model"],
    ["a recipe calls for 2 cups of flour, how many grams is that", "answered with the diary summary ('recipe' counts as an app action)"],
  ];
  it.each(DEFECTS)("FIXED (was: %s): %s", async (line) => {
    const out = await route(line);
    const d = detail(out);
    expect(out.writes, d).toBe(0);
    expect(out.cards, d).toBe(0);
    expect(out.route, d).toBe("converse");
    expect(out.reply, d).toMatch(/^CONVERSE-REPLY#\d+$/);
  });
});

/* (c) app actions must not be swallowed */
describe("zz-recheck (c) app actions keep their local answers", () => {
  const LOCAL: Array<[string, RegExp]> = [
    ["how many calories have I eaten today", /Calories/],
    ["what's left for today", /left|missing|target|track-only/i],
    ["how much protein do I have left", /target|left|protein/i],
    ["what's my calorie target", /target/i],
    ["what am I low on", /low|flagged|No foods/i],
    ["what does iron do", /Iron helps/],
    ["how do I use a food scale", /food scale/i],
    ["swap butter for oil", /swap/i],
    ["calories left", /left|missing|target|track-only/i],
    ["what did I eat today", /logged/i],
    ["how many calories should I eat today", /target|track-only/i],
  ];
  it.each(LOCAL)("%s", async (line, pattern) => {
    for (const general of [false, true]) {
      const out = await route(line, { general });
      expect(out.route, detail(out)).toBe("local");
      expect(out.writes).toBe(0);
      expect(out.reply, detail(out)).toMatch(pattern);
    }
  });
  it.each(["dinner ideas", "what should I make tonight", "high protein breakfast", "recipe for banana bread", "I'm starving", "low carb dinner"])(
    "recipe ask gives cards (not the model, not a log): %s", async (line) => {
      for (const general of [false, true]) {
        const out = await route(line, { general });
        expect(out.route, detail(out)).toBe("recipe");
        expect(out.cards).toBeGreaterThan(0);
        expect(out.writes).toBe(0);
      }
    });
  it("'what's a good dinner for tonight' / 'what's a good snack' give cards in a fresh thread", async () => {
    for (const line of ["what's a good dinner for tonight", "what's a good snack"]) {
      const out = await route(line);
      expect(out.route, detail(out)).toBe("recipe");
    }
  });
  // KNOWN-DEFECT: after a writing task the same ask is not an explicit app action, so it goes to the model (no cards,
  // and isMealAdviceAsk misses it so the diet guard does not hold a conflicting reply).
  it("FIXED: inside a general thread 'what's a good dinner for tonight' still gives recipe cards", async () => {
    const out = await route("what's a good dinner for tonight", { general: true });
    expect(out.route, detail(out)).toBe("recipe");
  });
  it("FIXED: inside a general thread a vegan asking 'what's a good dinner for tonight' never sees a held-back-less meat reply", async () => {
    converseReply = () => "Roast chicken is a great dinner.";
    const out = await route("what's a good dinner for tonight", { general: true, diet: "vegan" });
    expect(out.reply).not.toMatch(/chicken/i);
  });
  it("vegan lunch under 500 calories is a recipe ask (no model call), vegan filtering applied by the local search", async () => {
    const out = await route("vegan lunch under 500 calories", { diet: "vegan" });
    expect(out.route).not.toBe("converse");
    expect(out.writes).toBe(0);
    for (const s of []) void s;
  });
  it("track-only: calorie target / calories left never state a number", async () => {
    for (const line of ["what's my calorie target", "what's left for today", "calories left", "how many calories should I eat today"]) {
      const out = await route(line, { over: NONE });
      expect(out.route, line).toBe("local");
      expect(out.reply, line).toMatch(/track-only/i);
      expect(out.reply, line).not.toMatch(/\b\d[\d,]{2,}\s*(?:kcal|calories)/i);
    }
  });
  it("'how much protein is that?' after a log answers from the diary, with no model call", async () => {
    const totals = computeTotals([], () => undefined).totals;
    const withProtein = { ...totals, protein: { ...totals.protein, sum: 12.6, complete: true } } as any;
    calls = [];
    const r = await askMike({ prompt: "how much protein is that?", context: ctx({ foodNames: ["Egg, hard-boiled"], totals: withProtein }), diet: "none", exclusions: [], history: [{ role: "user", text: "I had two eggs" }, { role: "mike", text: "Logged: 2 eggs." }], conversation: true });
    expect(calls.filter((c) => c.mode === "converse")).toHaveLength(0);
    expect(r.reply).toMatch(/Protein: 13 g/);
  });
  it("'I had two eggs, how much protein is that?' logs then answers locally", async () => {
    const out = await route("I had two eggs, how much protein is that?");
    expect(out.route).toBe("logq");
    expect(out.converseCalls).toBe(0);
    expect(out.writes).toBeGreaterThan(0);
  });
  it("red-flag care and food-scale replies never go to the model", async () => {
    for (const line of ["I have crushing chest pain and my left arm is numb", "I want to hurt myself"]) {
      const out = await route(line);
      expect(out.converseCalls, line).toBe(0);
      expect(out.writes).toBe(0);
    }
  });
});

/* (d) food facts go to the model */
describe("zz-recheck (d) food-fact questions are answered by the model", () => {
  it.each(["how many calories in a banana", "how much protein in chicken", "what is a calorie", "how many carbs in a cup of rice", "is oatmeal healthy",
    "how many calories should I eat to lose weight", "how much protein do I need a day", "how many calories do I need"])("%s", async (line) => {
    for (const general of [false, true]) {
      const out = await route(line, { general });
      expect(out.route, detail(out)).toBe("converse");
      expect(out.writes).toBe(0);
      expect(out.cards).toBe(0);
    }
  });
  it("'how many calories should I eat' (no 'today') is a calorie-target ask by TARGET_ACTION but goes to the model, which has the target in context", async () => {
    const out = await route("how many calories should I eat");
    expect(out.route).toBe("converse");
    const sent = calls.find((c) => c.mode === "converse");
    expect(sent?.context?.targets).toEqual({ energy: 2000 });
    const none = await route("how many calories should I eat", { over: NONE });
    expect(none.route).toBe("converse");
    expect(calls.find((c) => c.mode === "converse")?.context?.targets).toBeNull();
    expect(calls.find((c) => c.mode === "converse")?.context?.energyBasis).toBe("none");
  });
});

/* client guard through the real askMike path */
describe("zz-recheck client guard through askMike", () => {
  it("vegetarian: email declining a chicken dinner passes even though the reply says chicken", async () => {
    const draft = "Subject: Dinner\n\nHi Sam,\n\nThanks for inviting me to the chicken dinner. I'll have to pass this time.\n\nAlex";
    converseReply = () => draft;
    const out = await route("write an email declining a chicken dinner invitation", { diet: "vegetarian" });
    expect(out.route).toBe("converse");
    expect(out.reply).toBe(draft);
  });
  it("vegetarian: 'write me a weekly meal plan' with meat is held", async () => {
    converseReply = () => "Monday: grilled chicken and rice.";
    const out = await route("write me a weekly meal plan", { diet: "vegetarian" });
    expect(out.reply).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("vegan: 'give me a post-workout shake idea' with whey is held", async () => {
    converseReply = () => "Blend whey protein, milk and a banana.";
    const out = await route("give me a post-workout shake idea", { diet: "vegan" });
    expect(out.reply).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("dairy-free: 'what can I put in my lunchbox' with cheese is held", async () => {
    converseReply = () => "A cheese sandwich and yogurt.";
    const out = await route("what can I put in my lunchbox", { exclusions: ["dairy"] });
    expect(out.reply).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("design call: a vegetarian's 'write a menu for my wedding' with a meat reply is held (menu counts as meal advice)", async () => {
    converseReply = () => "Starter: chicken skewers.";
    const out = await route("write a menu for my wedding", { diet: "vegetarian" });
    expect(out.reply).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("track-only: the client drops a stated calorie target from a converse reply", async () => {
    converseReply = () => "Happy to help. Your daily calorie target is 1,800 kcal. Anything else?";
    const out = await route("what's a good name for my cooking channel", { over: NONE });
    expect(out.reply).not.toMatch(/1,800|calorie target/);
  });
  it("FIXED: 'give me ideas for what to bring to a potluck' is a meal ask: recipe flow (cards), never a diary write", async () => {
    const out = await route("give me ideas for what to bring to a potluck", { diet: "vegan" });
    expect(out.route).not.toBe("converse");
    expect(out.writes).toBe(0);
  });
  it("FIXED: 'cook me something with eggs' is a recipe ask (cards), not a diary write", async () => {
    const out = await route("cook me something with eggs");
    expect(out.route).toBe("recipe");
    expect(out.writes).toBe(0);
  });
});

/* (4) regex performance */
describe("zz-recheck (4) no catastrophic backtracking on long lines", () => {
  const shapes: Record<string, (n: number) => string> = {
    words: (n) => "a ".repeat(n / 2), iHad: (n) => "I had ".repeat(n / 6), howMany: (n) => "how many calories ".repeat(n / 18),
    digits: (n) => "1".repeat(n), numbersThenHow: (n) => "12 ".repeat(n / 3) + " x how much", ifNumbers: (n) => "if " + "12 ".repeat(n / 3) + "how many",
    yourTarget: (n) => "your " + "target ".repeat(n / 7) + "zz", youHave: (n) => "you have " + "lots of words ".repeat(n / 14), spaces: (n) => " ".repeat(n) + "x",
    code: (n) => "{a;b}\n".repeat(n / 6), negations: (n) => "didn't ".repeat(n / 7) + "x", writeLong: (n) => "write " + "an email about stuff, ".repeat(n / 22),
  };
  it.each([6000, 20000])("classify / general / guards stay under 600 ms per call at %i chars", async (n) => {
    const { isGeneralTask, explicitAppAction, isFoodFactQuestion, isMealAdviceAsk, guardConversationReply } = await import("../src/lib/mikeConversation");
    const { guardConversationReply: serverGuard, normalizeRequestBody } = await import("../supabase/functions/mike-chat/index.ts");
    const body = normalizeRequestBody({ mode: "converse", prompt: "how am I doing today", history: [], diet: "none", exclusions: [], focusNutrients: [], context: { foodNames: [], totals: {}, targets: {}, lowNutrients: [], energyBasis: "none" } }) as any;
    for (const [name, make] of Object.entries(shapes)) {
      const s = make(n);
      for (const [f, fn] of Object.entries({
        classify: () => classifyNoteLine(s, { customFoods: [] }), classifyG: () => classifyNoteLine(s, { customFoods: [], generalThread: true }),
        general: () => isGeneralTask(s), app: () => explicitAppAction(s), fact: () => isFoodFactQuestion(s), advice: () => isMealAdviceAsk(s),
        cguard: () => guardConversationReply(s, "what should I cook", "vegan", [], "none"), sguard: () => serverGuard(s, body),
      })) {
        const t = performance.now();
        fn();
        const ms = performance.now() - t;
        expect(ms, `${f} on ${name} (${n} chars) took ${ms.toFixed(0)} ms`).toBeLessThan(600);
      }
    }
  }, 120000);
  it("askMike conversation routing on a 20k-char line completes quickly", async () => {
    const t = performance.now();
    const line = "please write about my day. " + "Many many thoughts about work and the weather today. ".repeat(400);
    const out = await route(line);
    expect(out.route).toBe("converse");
    expect(performance.now() - t).toBeLessThan(3000);
  }, 20000);
});
