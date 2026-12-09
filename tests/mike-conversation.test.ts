// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { askMike, type MikeChatContext } from "../src/lib/mikeChat";
import {
  askMikeConversation,
  conversationHistory,
  explicitAppAction,
  guardConversationReply,
  isGeneralTask,
  isGeneralThread,
  MIKE_PREFERENCE_HOLD_REPLY,
  MIKE_UNAVAILABLE_REPLY,
} from "../src/lib/mikeConversation";
import { classifyNoteLine } from "../src/lib/mikeNotes";
import { computeTotals } from "../src/lib/nutrition";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const GENERAL: string[] = [
  "write a short email to my landlord about the heating",
  "Draft a quick note to my team that I'm out Friday",
  "rewrite that more politely",
  "summarize this: the cat sat on the mat and then it slept all day",
  "translate hello into French",
  "brainstorm 5 names for a bakery",
  "give me 5 gift ideas for my dad",
  "Write a poem about two eggs and a toast",
  "Write a haiku about breakfast",
  "write a note saying I have 3 days left",
  "write me a python function to reverse a string",
  "```js\nconst a = 1\n```\nwhy does this fail?",
  "debug this regex for me",
  "17*23",
  "what is 15% of 80",
  "what is the square root of 144?",
  "add 5 and 7",
  "If 12 people left a room of 40, how many stayed?",
  "A train travels 60 km in 1.5 hours. How far does it go in 4 hours?",
  "unrelated: what's the capital of Australia?",
  "Why is the sky blue?",
  "How many people live in Tokyo?",
  "tell me a joke",
  "explain how photosynthesis works",
];

const NOT_GENERAL: string[] = [
  "log 2 eggs",
  "I had two eggs",
  "I had two eggs, how much protein is that?",
  "I ate a banana and write a poem",
  "2 eggs",
  "what's left for today",
  "how many calories left",
  "how many calories do I have left?",
  "what is my calorie target",
  "what's my daily calorie goal?",
  "dinner ideas",
  "what should I eat now?",
  "brainstorm dinner ideas",
  "what does iron do",
  "how much protein is in my diary today",
  "What am I low on today?",
  "How do I use a food scale?",
  "I have 3 days left to finish this",
  "make it shorter",
  "thanks",
  "",
];

describe("isGeneralTask", () => {
  it.each(GENERAL)("general: %s", (line) => expect(isGeneralTask(line)).toBe(true));
  it.each(NOT_GENERAL)("not general: %s", (line) => expect(isGeneralTask(line)).toBe(false));
});

describe("explicitAppAction (narrow)", () => {
  const YES = [
    "how much protein is in my diary today",
    "what's left for today",
    "how many calories left",
    "how many calories do I have left?",
    "what is my calorie target",
    "What am I low on today?",
    "what does iron do",
    "how much protein is that?",
    "dinner ideas",
    "what should I eat now?",
    "how do I roast broccoli",
  ];
  const NO = [
    "write a note saying I have 3 days left",
    "If 12 people left a room of 40, how many stayed?",
    "I have 3 days left to finish this",
    "unrelated: what's the capital of Australia?",
    "17*23",
    "thanks",
    "make it shorter",
    "tell me a joke",
  ];
  it.each(YES)("app action: %s", (line) => expect(explicitAppAction(line)).toBe(true));
  it.each(NO)("not an app action: %s", (line) => expect(explicitAppAction(line)).toBe(false));
});

describe("isGeneralThread", () => {
  const user = (text: string) => ({ role: "user" as const, text });
  const mike = (text: string) => ({ role: "mike" as const, text });

  it("keeps terse follow-ups general after a general task", () => {
    const thread = [user("write a short email to my landlord"), mike("Subject: Heating\n\nHi Sam,\nThe heating is out.")];
    expect(isGeneralThread(thread)).toBe(true);
    expect(isGeneralThread([...thread, user("make it shorter"), mike("Shorter draft."), user("thanks"), mike("Anytime.")])).toBe(true);
    expect(isGeneralThread([...thread, user("now in French"), mike("Objet : chauffage")])).toBe(true);
  });

  it("is false for an empty thread and after a recipe, diary or food turn", () => {
    expect(isGeneralThread([])).toBe(false);
    expect(isGeneralThread(undefined)).toBe(false);
    expect(isGeneralThread([user("write a poem"), mike("a poem"), user("dinner ideas"), mike("cards")])).toBe(false);
    expect(isGeneralThread([user("write a poem"), mike("a poem"), user("what's left for today"), mike("1,200 kcal")])).toBe(false);
    expect(isGeneralThread([user("write a poem"), mike("a poem"), user("I had two eggs"), mike("logged")])).toBe(false);
    expect(isGeneralThread([user("write a poem"), mike("a poem"), user("2 eggs"), mike("logged")])).toBe(false);
  });

  it("is general again after a new general task follows a recipe turn", () => {
    expect(isGeneralThread([user("dinner ideas"), mike("cards"), user("what is 17*23"), mike("391"), user("and 18*23?")])).toBe(true);
  });

  it("stays false for a plain food-coaching thread", () => {
    expect(isGeneralThread([user("I keep skipping lunch"), mike("Does it happen most days?"), user("yes")])).toBe(false);
  });
});

describe("conversationHistory", () => {
  it("maps mike to assistant, keeps the last 16 turns and keeps newlines and indentation", () => {
    const poem = "Roses are red,\n    violets are blue\n\nDone.";
    const out = conversationHistory([
      { role: "user", text: "write a poem" },
      { role: "mike", text: poem },
    ]);
    expect(out).toEqual([
      { role: "user", text: "write a poem" },
      { role: "assistant", text: poem },
    ]);
    const many = Array.from({ length: 30 }, (_, index) => ({ role: index % 2 ? ("mike" as const) : ("user" as const), text: `turn ${index}` }));
    const last = conversationHistory(many);
    expect(last).toHaveLength(16);
    expect(last[0]!.text).toBe("turn 14");
    expect(last.at(-1)!.text).toBe("turn 29");
    expect(last.map((turn) => turn.role)).toEqual(many.slice(-16).map((turn) => (turn.role === "user" ? "user" : "assistant")));
  });

  it("bounds each turn at 4,000 characters and drops empty turns", () => {
    const out = conversationHistory([
      { role: "user", text: "x".repeat(9000) },
      { role: "mike", text: "   " },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.text).toHaveLength(4000);
  });
});

describe("guardConversationReply", () => {
  it("holds back a reply that breaks the diet for a food-to-eat ask, and nothing else", () => {
    const meaty = "Try a chicken and bacon pasta for dinner.";
    expect(guardConversationReply(meaty, "what should I cook for dinner?", "vegan", [])).toBe(MIKE_PREFERENCE_HOLD_REPLY);
    expect(guardConversationReply(meaty, "write a poem about pasta", "vegan", [])).toBe(meaty);
    expect(guardConversationReply("Eat lentils, 15 minutes, 3 steps.", "what should I cook for dinner?", "vegan", [])).toBe("Eat lentils, 15 minutes, 3 steps.");
  });
});

describe("guardConversationReply · scope of the diet check", () => {
  const chickenReply = "Dear Sam,\n\nThank you for the invitation. I'm vegetarian, so I'll skip the chicken dinner, but I'd love to see you after.\n\nBest,\nAlex";

  it("does not censor a benign writing or code task that merely names a food", () => {
    for (const prompt of [
      "write an email declining a chicken dinner invitation, I'm vegetarian",
      "Draft a reply to my coworker: I can't come to the chicken dinner",
      "write a poem about a bacon sandwich",
      "translate 'I don't eat chicken' into Spanish",
      "write a python function that returns 'chicken dinner' for the winner",
    ]) {
      expect(guardConversationReply(chickenReply, prompt, "vegetarian", ["meat"]), prompt).toBe(chickenReply);
    }
  });

  it("still holds back a real meal recommendation that breaks the diet", () => {
    const meaty = "Try a chicken and bacon pasta.";
    for (const prompt of [
      "what should I cook for dinner?",
      "dinner ideas please",
      "suggest a quick lunch",
      "I'm hungry",
      "what to eat after a workout",
      "plan my meals for the week",
      "write me a weekly meal plan",
      "give me a recipe for tonight",
    ]) {
      expect(guardConversationReply(meaty, prompt, "vegetarian", ["meat"]), prompt).toBe(MIKE_PREFERENCE_HOLD_REPLY);
    }
  });
});

describe("classifyNoteLine · conversation lines", () => {
  it("routes general tasks to Mike instead of food", () => {
    for (const line of [
      "If 12 people left a room of 40, how many stayed?",
      "Write a poem about two eggs and a toast",
      "I have 3 days left to finish this",
      "17*23",
      "write a short email to my landlord",
    ]) {
      expect(classifyNoteLine(line).kind, line).toBe("question");
    }
  });

  it("still logs a meal report and a mixed report plus question", () => {
    expect(classifyNoteLine("I had two eggs").kind).toBe("food");
    const mixed = classifyNoteLine("I had two eggs, how much protein is that?");
    expect(mixed.kind).toBe("food");
    expect(mixed.kind === "food" && mixed.question).toMatch(/how much protein/i);
    expect(classifyNoteLine("2 eggs").kind).toBe("food");
  });

  it("turns a vague follow-up into chat only inside a general thread", () => {
    expect(classifyNoteLine("hmm", { generalThread: true }).kind).toBe("question");
    expect(classifyNoteLine("hmm").kind).toBe("unclear");
  });
});

const context: MikeChatContext = {
  foodNames: [],
  totals: computeTotals([], () => undefined).totals,
  targets: null,
  lowNutrients: [],
};

describe("askMike · conversation mode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function cloud(replies: (body: Record<string, any>) => string | null) {
    vi.stubEnv("VITE_RECIPE_AI_URL", "https://proxy.example.test/mike-chat");
    const bodies: Array<Record<string, any>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const text = replies(body);
      if (text == null) return new Response("{}", { status: 503 });
      return new Response(JSON.stringify({ reply: text, wantsRecipes: false, mode: "converse" }), { status: 200 });
    }));
    return bodies;
  }

  const ask = (prompt: string, extra: Record<string, unknown> = {}) =>
    askMike({ prompt, context, diet: "none", exclusions: [], conversation: true, ...extra });

  it("sends general tasks to the cloud as mode converse and shows the reply verbatim", async () => {
    const bodies = cloud(() => "Here you go:\n\n```py\nprint(1)\n```\n- a\n- b\n42 minutes, 3 steps.");
    const out = await ask("write me a python function to print one");
    expect(out.reply).toBe("Here you go:\n\n```py\nprint(1)\n```\n- a\n- b\n42 minutes, 3 steps.");
    expect(out.usedCloudAi).toBe(true);
    expect(out.suggestions).toEqual([]);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ mode: "converse", prompt: "write me a python function to print one", history: [] });
    expect(bodies[0]).not.toHaveProperty("candidateRecipes");
  });

  it("converses for greetings, thanks and capability lines (no canned menu or diary CTA)", async () => {
    const bodies = cloud((body) => `echo:${body.prompt}`);
    for (const line of ["hi", "thanks", "what can you do?"]) {
      const out = await ask(line);
      expect(out.reply).toBe(`echo:${line}`);
    }
    expect(bodies).toHaveLength(3);
  });

  it("keeps explicit app asks local, even inside a general thread", async () => {
    const bodies = cloud(() => "SHOULD NOT BE CALLED");
    const history = [
      { role: "user" as const, text: "write a short email" },
      { role: "mike" as const, text: "Subject: Hi\n\nHello." },
    ];
    const left = await ask("what's left for today", { history });
    expect(left.reply).toMatch(/Nothing logged today yet/);
    const target = await ask("what is my daily calorie target?", { history });
    expect(target.reply).toMatch(/reference|target/i);
    expect(bodies).toHaveLength(0);
  });

  it("never reads the diary for ordinary 'left' / 'how many' lines", async () => {
    const bodies = cloud((body) => `ok:${body.prompt}`);
    for (const line of ["I have 3 days left to finish this", "If 12 people left a room of 40, how many stayed?"]) {
      const out = await ask(line);
      expect(out.reply).toBe(`ok:${line}`);
      expect(out.suggestions).toEqual([]);
    }
    expect(bodies).toHaveLength(2);
  });

  it("falls back to the plain unavailable reply when no model can answer", async () => {
    cloud(() => null);
    const out = await ask("write a short poem about rain");
    expect(out.reply).toBe(MIKE_UNAVAILABLE_REPLY);
    expect(out.reply).not.toMatch(/tell me one thing you ate|log/i);
    expect(out.suggestions).toEqual([]);
  });

  it("falls back to the unavailable reply when no cloud route is configured", async () => {
    vi.stubEnv("VITE_RECIPE_AI_URL", "");
    const out = await ask("what is 17*23?");
    expect(out.reply).toBe(MIKE_UNAVAILABLE_REPLY);
  });

  it("does not touch the legacy path when conversation is not set", async () => {
    const out = await askMike({ prompt: "hi", context, diet: "none", exclusions: [] });
    expect(out.reply).toMatch(/Tell me one thing you ate today/);
  });

  it("holds back a reply that conflicts with the person's diet for a food ask", async () => {
    cloud(() => "Try a chicken and bacon pasta.");
    const out = await askMikeConversation({ prompt: "what should I cook for dinner?", diet: "vegan", exclusions: [] });
    expect(out).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });

  it("rethrows an abort instead of turning it into a reply", async () => {
    cloud(() => "never");
    const controller = new AbortController();
    controller.abort();
    await expect(askMikeConversation({ prompt: "write a poem", diet: "none", exclusions: [], signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});
