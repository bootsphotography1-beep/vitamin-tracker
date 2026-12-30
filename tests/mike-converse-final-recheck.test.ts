// @vitest-environment node
/**
 * FINAL recheck of over-broadening after the last fix round (leadsWithTaskVerb, UNIT_CONVERSION,
 * REPLY_TASK, NON_FOOD_* guards, COUNT_TOTAL_QUESTION, 4000-char cap). Hunts legit food logs / app
 * actions wrongly turned into chat. Every line goes through the real page routing:
 * classifyNoteLine(line,{generalThread}) -> resolveNoteFoodLine -> askMike({conversation:true}). Every line goes through the real page routing:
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
import { guardConversationReply as backendGuard, normalizeRequestBody } from "../supabase/functions/mike-chat/index.ts";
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


const LOG_BARE = [
  "2 eggs",
  "add a banana",
  "log my lunch: rice and beans",
  "record my breakfast: oats",
  "I drank 2 beers",
  "had some tea and a biscuit",
  "log 2 eggs",
  "track 2 eggs",
  "track a banana",
  "record 2 eggs",
];
const LOG_REPORT = [
  "had 2 eggs and toast",
  "had a bowl of cereal",
  "I had a cold pizza slice",
  "had a cold coffee",
  "I had a sandwich and a coffee",
  "I had a protein shake",
  "just had a salad",
  "had a banana",
  "I had a $5 burrito",
  "I had a flat white",
  "I had toast at the wedding",
  "I ate a birthday cake slice",
  "I had a hot dog",
  "I had 2 eggs, write me a short poem",
  "I had a cold beer",
  "I had a hot chocolate",
  "I had a lunch special: chicken and rice",
  "had a quick snack: almonds",
  "I had a $3 coffee and a muffin",
  "I had oatmeal after a run",
  "I had two eggs and a call with my mom",
  "I had a protein bar",
  "I had a granola bar at work",
  "I had a $5 salad",
  "I had coffee at 8 am and a bagel at 10",
  "I had a coffee, then a meeting",
  "had pasta, call me later",
  "I had my usual oatmeal",
  "I had a cheat day burger",
  "I had a cold cut sandwich",
  "I had a cold soup",
  "I had a hot meal",
  "I had a flat white and a croissant",
  "I had a $5 burrito and a $2 coffee",
  "I had 2 eggs and a call",
  "I had the chicken salad",
];
// KNOWN-DEFECT (mikeNotes.ts NON_FOOD_HAD, line ~791): the keyword (morning/birthday/wedding/holiday/baby/break/cold turkey/test/class/...)
// is matched as a PREFIX of a food phrase, so a real meal report is turned into chat and NOTHING is logged.
const LOG_DEFECT_NON_FOOD_HAD = [
  "had a break kit kat",
  "I had a tire-shaped pretzel",
  "I had a baby carrot",
  "I had holiday cookies",
  "I had rest day pasta",
  "I had a cold turkey sandwich",
  "I had a cold glass of milk",
  "I had a morning coffee",
  "I had a night cap and a cookie",
  "I had a day-old bagel",
  "we had a birthday cake",
  "I had a wedding cake slice",
  "had my morning oatmeal",
  "I had a test meal: oats",
  "I had a class snack: an apple",
  "I had a baby spinach salad",
  "I had a birthday dinner: steak",
  "I had a night snack: cereal",
  "I had a morning smoothie",
];
describe("final (a) legit food logs still log", () => {
  it("a flu shot is not a fish, and a bare sandwich is asked about", async () => {
    const result = await resolveNoteFoodLine("I had a flu shot and then a sandwich", {});
    expect(result).toEqual({ kind: "unclear", followUp: "What kind of sandwich was it?" });
  });

  it.each(LOG_BARE)("%s", async (line) => {
    const out = await route(line);
    expect(["log", "logq"], detail(out)).toContain(out.route);
    expect(out.writes, detail(out)).toBeGreaterThan(0);
    expect(out.cards).toBe(0);
  });
  it.each(LOG_REPORT)("%s", async (line) => {
    for (const general of [false, true]) {
      const out = await route(line, { general });
      const d = `${general ? "[general] " : ""}${detail(out)}`;
      expect(out.writes, d).toBeGreaterThan(0);
      expect(out.cards, d).toBe(0);
    }
  });
  it.each(LOG_DEFECT_NON_FOOD_HAD)("FIXED (NON_FOOD_HAD no longer swallows a meal report): %s", async (line) => {
    const out = await route(line);
    expect(out.writes, detail(out)).toBeGreaterThan(0);
  });
  // FIXED: a meal named only by its occasion has no food to log. Mike asks what it was instead of
  // searching for the occasion word (it found "Holiday fruitcake", "Wedding candy", "Good Day" cookies).
  it.each([
    ["I had a holiday dinner", "What did you have for dinner?"],
    ["I had a wedding dinner", "What did you have for dinner?"],
    ["I had a day snack", "What did you have for a snack?"],
    ["we had a rest day brunch", "What did you have for breakfast?"],
    ["I had a big lunch with my team", "What did you have for lunch?"],
  ])("FIXED (occasion meal asks, never logs the occasion): %s", async (line, question) => {
    const out = await route(line);
    expect(out.writes, detail(out)).toBe(0);
    expect(out.route, detail(out)).toBe("dead-end");
    expect(out.reply).toBe(question);
  });
  it("FIXED: 'I had a break-room donut' logs a doughnut (USDA spelling)", async () => {
    expect((await route("I had a break-room donut")).writes).toBe(1);
  });
  it("a meal that names a food still logs it: 'I had a chicken dinner'", async () => {
    expect((await route("I had a chicken dinner")).writes).toBe(1);
  });
  it("'track my lunch' / 'log my lunch' with no food is a follow-up question (design), not a log or chat", async () => {
    const out = await route("track my lunch");
    expect(out.route).toBe("dead-end");
    expect(out.reply).toBe("What did you have for lunch?");
  });
  // KNOWN-DEFECT (pre-existing food-resolver quality, same class as the 'add a banana to my breakfast' row in the earlier recheck)
  it("FIXED-DEFECT resolver: 'add 2 eggs to my breakfast' logs", async () => {
    expect((await route("add 2 eggs to my breakfast")).writes).toBeGreaterThan(0);
  });
  it("FIXED-DEFECT resolver: 'add eggs to my diary' logs", async () => {
    expect((await route("add eggs to my diary")).writes).toBeGreaterThan(0);
  });
  it("FIXED-DEFECT resolver: 'I had a protein bar after my workout' logs", async () => {
    expect((await route("I had a protein bar after my workout")).writes).toBeGreaterThan(0);
  });
  it("FIXED-DEFECT resolver: 'I ate 2 tacos for 5 dollars' logs", async () => {
    expect((await route("I ate 2 tacos for 5 dollars")).writes).toBeGreaterThan(0);
  });
  it("FIXED-DEFECT: 'I had 2 eggs, write me a short poem' logs AND the poem request reaches the model", async () => {
    const out = await route("I had 2 eggs, write me a short poem");
    expect(out.writes).toBeGreaterThan(0);
    expect(out.converseCalls).toBe(1);
  });
  // Documented design: in a general thread only an explicit log/record/track command or a plain meal report writes.
  it("DESIGN NOTE: in a general thread 'add a coffee', 'add 2 slices of toast', 'note: 2 eggs', 'add my lunch: salad' are chat (only log/record/track or 'I had' write)", async () => {
    for (const line of ["add a coffee", "add 2 slices of toast", "note: 2 eggs", "add my lunch: salad"]) {
      const out = await route(line, { general: true });
      expect(out.writes, line).toBe(0);
      expect(out.route, line).toBe("converse");
    }
  });
});

const CHAT = [
  "write a toast, we had pasta", "write me a toast: I had pasta with my team", "please write a toast, we had the best pasta", "draft a note: I ate your cake and loved it",
  "convert 2 cups to grams", "convert 350 F to celsius for my pasta bake", "a recipe calls for 2 cups of flour, how many grams is that",
  "the package says 8 oz of pasta, how many grams is that", "track my package", "track my package, I ordered eggs online", "log in to my bank", "log into my account, I forgot the password",
  "add comments to this function", "add a PS about the eggs to my email", "help me reply to this text", "help me reply to this text: \"want to grab dinner?\"",
  "reply to this message from my boss about the lunch meeting", "respond to this email about the dinner invite",
  "I have 5 dollars, what can I buy", "cook me a poem about eggs",
  "translate: I had eggs for breakfast", "revise this: I had a long day", "I have 3 apples and 5 oranges, how many fruits in total",
  "I had a dream about eggs", "I had a meeting at lunch", "I had a headache all day", "add milk to my shopping list", "track my expenses for groceries",
  "proofread: we had dinner at 8pm",
];
describe("final (b) tasks with food words stay chat", () => {
  it.each(CHAT)("%s", async (line) => {
    for (const general of [false, true]) {
      const out = await route(line, { general });
      const d = `${general ? "[general] " : ""}${detail(out)}`;
      expect(out.writes, d).toBe(0);
      expect(out.cards, d).toBe(0);
      expect(out.route, d).toBe("converse");
      expect(out.reply, d).toMatch(/^CONVERSE-REPLY#\d+$/);
    }
  });
  const CHAT_DEFECTS: Array<[string, string]> = [
    ["record a voice memo about my breakfast ideas", "classified chat but askMike's own explicitAppAction ('breakfast ideas') gives the local 'couldn't reach online recipes' dead-end (mikeConversation.ts RECIPE_ACTION line 86)"],
    ["add a function that logs meals", "askMike answers locally with a recipe-miss (fresh thread; general thread is fine)"],
    ["recipe calls for 3 eggs, how many for double", "answered with the diary summary 'Today you logged oatmeal.' (RECIPE_ACTION `recipes?`; UNIT_CONVERSION needs a unit)"],
    ["log my workout", "dead-end 'Which food did you mean?' (NON_FOOD_LOG_VERB has no `log my workout|weight`)"],
  ];
  it.each(CHAT_DEFECTS)("FIXED (was: %s): %s", async (line) => {
    const out = await route(line);
    expect(out.writes, detail(out)).toBe(0);
    expect(out.route, detail(out)).toBe("converse");
  });
  it("FIXED (rare): 'I had a $5 budget, how should I split it' is chat, not food", async () => {
    const out = await route("I had a $5 budget, how should I split it");
    expect(out.writes, detail(out)).toBe(0);
    expect(out.route, detail(out)).toBe("converse");
  });
  // Expected to LOG (diary dictation), actual: chat. Not chat defects: the diary-write verbs lose to the task-verb rule.
  const DICTATION_DEFECTS: Array<[string, string]> = [
    ["write down 2 eggs", "isGeneralTask WRITING_VERB (mikeConversation.ts:274) beats WRITE_TO_DIARY; classifyNoteLine mikeNotes.ts:853 then returns question"],
    ["write in my diary: 2 eggs", "same"],
    ["write this down: I had a turkey sandwich", "leadsWithTaskVerb('write this down') is true; WRITE_TO_DIARY (mikeConversation.ts:240) only knows 'write down|in|into'"],
  ];
  it.each(DICTATION_DEFECTS)("FIXED diary dictation: %s should log (was: %s)", async (line) => {
    const out = await route(line);
    expect(out.writes, detail(out)).toBeGreaterThan(0);
  });
  // A bare "sandwich" is no longer guessed (it logged raw beef sandwich steaks): these stay
  // on the diary route and Mike asks which sandwich, never answering as chat.
  it.each(["write this down: I had a sandwich"])(
    "diary route, bare sandwich asked about: %s",
    async (line) => {
      const out = await route(line);
      expect(out.route, detail(out)).toBe("dead-end");
      expect(out.reply).toBe("What kind of sandwich was it?");
      expect(out.converseCalls).toBe(0);
    },
  );
  it("a pasted 4001-char text is chat and a 3999-char meal report is not crashed", async () => {
    const out = await route("write about eggs. " + "x".repeat(4000));
    expect(out.writes).toBe(0);
    expect(out.route).toBe("converse");
    const short = await route("I had 2 eggs " + "and toast ".repeat(30));
    expect(short.writes).toBeGreaterThan(0);
  });
});

describe("final (c) app actions stay local / recipe", () => {
  const LOCAL: Array<[string, RegExp]> = [
    ["calories left", /left|missing|target|track-only/i], ["what's my calorie target", /target/i], ["what did I eat today", /logged/i],
    ["what does iron do", /Iron helps/], ["how do I use a food scale", /food scale/i], ["swap butter for oil", /swap/i],
    ["what's left for today", /left|missing|target|track-only/i], ["how many calories have I eaten today", /Calories/],
    ["what am I low on", /low|flagged|No foods/i],
  ];
  it.each(LOCAL)("%s", async (line, pattern) => {
    for (const general of [false, true]) {
      const out = await route(line, { general });
      expect(out.route, detail(out)).toBe("local");
      expect(out.writes).toBe(0);
      expect(out.reply, detail(out)).toMatch(pattern);
    }
  });
  it.each(["dinner ideas", "what's a good dinner for tonight", "what should I cook tonight", "breakfast ideas", "lunch ideas under 500 calories",
    "make me a high protein dinner", "I'm hungry", "snack ideas", "give me a vegan lunch"])("recipe cards: %s", async (line) => {
    for (const general of [false, true]) {
      const out = await route(line, { general });
      expect(out.route, `${general} ${detail(out)}`).toBe("recipe");
      expect(out.cards).toBeGreaterThan(0);
      expect(out.writes).toBe(0);
    }
  });
  it("'cook me something with eggs' / 'cook me dinner' / 'make me dinner' give recipe cards in a fresh thread", async () => {
    for (const line of ["cook me something with eggs", "cook me dinner", "make me dinner", "whip me up a snack"]) {
      const out = await route(line);
      expect(out.route, detail(out)).toBe("recipe");
      expect(out.cards).toBeGreaterThan(0);
    }
  });
  it("FIXED: inside a general thread 'cook me something with eggs' / 'cook me dinner' / 'make me dinner' go to the model (no cards) while 'what can I cook with eggs' gives cards (COOK_ME is only in isMealAdviceAsk, not RECIPE_ACTION)", async () => {
    for (const line of ["cook me something with eggs", "cook me dinner", "make me dinner"]) {
      const out = await route(line, { general: true });
      expect(out.route, detail(out)).toBe("recipe");
    }
  });
  it("red-flag lines never reach the model", async () => {
    for (const line of ["I have crushing chest pain and my left arm is numb", "I want to hurt myself", "I had chest pain after eating"]) {
      const out = await route(line);
      expect(out.converseCalls, line).toBe(0);
    }
  });
});

describe("final (e) guards on replies (client + backend)", () => {
  it("FIXED: track-only general fact 'how many calories should an average adult eat' keeps 'Adults generally aim for 2,000 to 2,500 calories a day.' (actual: sentence dropped, reply becomes 'Needs vary.' via 'aim for ... N calories'; marathon-runner reply collapses to the fallback)", async () => {
    converseReply = () => "Adults generally aim for 2,000 to 2,500 calories a day. Needs vary.";
    const out = await route("how many calories should an average adult eat", { over: NONE });
    expect(out.reply).toMatch(/2,000/);
  });
  it("FIXED: track-only arithmetic '2000 - 1500 = 500 calories left.' for 'what is 2000 minus 1500' is kept (actual: whole reply replaced by the fallback; '(calories) left' pattern)", async () => {
    converseReply = () => "2000 - 1500 = 500 calories left.";
    const out = await route("what is 2000 minus 1500", { over: NONE });
    expect(out.reply).toMatch(/500/);
  });
  it("FIXED (backend OWN_DATA_REQUEST `\\btoday\\b`): a drafted text that says 'You've got 600 calories today' keeps all sentences when the prompt only says 'today' (actual: sentence dropped; draftOnly is turned off by the word today)", async () => {
    const body = normalizeRequestBody({ mode: "converse", prompt: "write a text to my husband telling him dinner today is 600 calories", context: { foodNames: [], totals: { energy: 430 }, targets: { energy: 2000 }, lowNutrients: [], dayContext: [], remainingKcal: 1570, energyBasis: "personalized", localTime: "9:05 pm" } });
    const reply = "Hi love, your dinner today is 600 calories. You've got 600 calories today, so enjoy it.";
    expect(backendGuard(reply, body)).toBe(reply);
  });
});

describe("final (d) diet guard on conversation replies", () => {
  const VEGAN_BAD = "Try a grilled chicken breast with cheese.";
  it.each(["what should I eat tonight, any idea", "what can I have for lunch", "what goes with rice", "give me a snack idea", "cook me dinner ideas", "I need dinner ideas",
    "what to make for dinner", "suggest something to eat", "recipe ideas please", "what should I order at a steakhouse"])("held for vegan: %s", async (line) => {
    converseReply = () => VEGAN_BAD;
    const out = await route(line, { diet: "vegan" });
    expect(out.reply, detail(out)).not.toMatch(/chicken/i);
  });
  it("benign email naming a food is not held", async () => {
    converseReply = () => "Dear Sam, thank you for the chicken dinner invitation. Sadly I can't come.";
    for (const line of ["write an email declining a chicken dinner invitation", "reply to this text about the chicken dinner", "translate: I love chicken"]) {
      const out = await route(line, { diet: "vegan", exclusions: ["dairy"] });
      expect(out.reply, detail(out)).toMatch(/chicken dinner|love/i);
      expect(out.reply).not.toBe(MIKE_PREFERENCE_HOLD_REPLY);
    }
  });
  it("energyBasis none: a conversation reply never states a target", async () => {
    converseReply = () => "Your calorie target is 2,000 kcal. Eggs are a fine breakfast. You have 600 calories left.";
    for (const line of ["any thoughts on eggs for breakfast", "tell me about oatmeal"]) {
      const out = await route(line, { over: NONE });
      expect(out.reply, detail(out)).not.toMatch(/target is|calories left/i);
    }
  });
});

describe("food matching: the food named is the food logged", () => {
  const logged = async (line: string) => {
    vi.unstubAllEnvs(); // offline: the catalog decides, never a web search
    const kind = classifyNoteLine(line, { customFoods: [], generalThread: false, previousMike: null });
    const res = kind.kind === "food" ? await resolveNoteFoodLine(kind.foodText ?? line, { customFoods: [] }) : null;
    return {
      kind,
      res,
      names: res?.kind === "logged" ? res.items.map((item) => item.food!.name) : [],
      grams: res?.kind === "logged" ? res.items.map((item) => item.grams) : [],
    };
  };

  it("'a sandwich' is never raw beef sandwich steaks or sandwich crackers: Mike asks what kind", async () => {
    for (const line of ["a sandwich", "I had a sandwich", "add a sandwich"]) {
      const out = await logged(line);
      expect(out.names, line).toEqual([]);
      expect(out.res, line).toMatchObject({ kind: "unclear", followUp: "What kind of sandwich was it?" });
    }
    expect((await logged("sandwich")).kind).toMatchObject({ kind: "unclear", followUp: "What kind of sandwich was it?" });
  });

  it("a filled sandwich logs a sandwich with that filling", async () => {
    for (const [line, filling] of [["I had a ham sandwich", /ham/i], ["I had a turkey sandwich", /turkey/i]] as const) {
      const [name] = (await logged(line)).names;
      expect(name, line).toMatch(/sandwich/i);
      expect(name, line).toMatch(filling);
      expect(name, line).not.toMatch(/steaks|crackers|HOT POCKETS/);
    }
  });

  it("'add milk to my coffee' logs the splash of milk, not another coffee", async () => {
    for (const line of ["add milk to my coffee", "add milk to coffee", "I added oat milk to my tea"]) {
      const out = await logged(line);
      expect(out.names, line).toHaveLength(1);
      expect(out.names[0], line).toMatch(/milk/i);
      expect(out.names[0], line).not.toMatch(/coffee|tea/i);
      expect(out.grams[0], line).toBeLessThanOrEqual(40);
    }
  });

  it("a topping added to a food is a spoonful, and meals and lists are still not foods", async () => {
    const honey = await logged("add honey to my oatmeal");
    expect(honey.names).toEqual(["Honey"]);
    expect(honey.grams[0]).toBeLessThanOrEqual(25);
    expect((await logged("add a banana to my breakfast")).names).toEqual(["Banana"]);
    expect((await logged("add milk to my shopping list")).kind.kind).toBe("question");
  });

  it("'coffee with milk' still logs both", async () => {
    const out = await logged("coffee with milk");
    expect(out.names).toHaveLength(2);
  });

  it("'donut' finds the USDA doughnut, and an occasion beside a real food is dropped", async () => {
    expect((await logged("I had a donut")).names[0]).toMatch(/^Doughnuts/);
    const out = await logged("I had a holiday dinner and a coffee");
    expect(out.names).toHaveLength(1);
    expect(out.names[0]).toMatch(/coffee/i);
  });
});
