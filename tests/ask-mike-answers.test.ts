// @vitest-environment node
/**
 * Ticket B: Ask Mike answers.
 *
 * Vague, silly, off-topic and full-assistant questions all get a short, warm,
 * specific answer that moves the person forward. Checked against the note-line
 * router, the local fallback, the cloud Edge Function and the on-device model.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askMike, buildHelpfulFallbackReply, isRedFlagPrompt, redFlagReply, type MikeChatContext } from "../src/lib/mikeChat";
import { classifyNoteLine } from "../src/lib/mikeNotes";
import { computeTotals } from "../src/lib/nutrition";
import {
  buildGrounding,
  buildGroundedFallback,
  enforceGrounding,
  handleRequest,
  normalizeRequestBody,
  SYSTEM_PROMPT,
  type FetchLike,
} from "../supabase/functions/mike-chat/index.ts";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const emptyContext: MikeChatContext = {
  foodNames: [],
  totals: computeTotals([], () => undefined).totals,
  targets: null,
  lowNutrients: [],
};

interface Case {
  q: string;
  /** What a good model would say; used for the cloud and on-device mocks. */
  answer: string;
  /** Nutrition lines that the app answers from data before any model. */
  routed?: boolean;
}

const CASES: Case[] = [
  { q: "I don't know what I'm doing", answer: "That is completely okay, and everyone starts here. Type one thing you ate today, even just a coffee, and I will show you what it adds up to." },
  { q: "where do I start", answer: "Start tiny: log the very next thing you eat, or scan one item in your kitchen. One entry is enough to get me working for you." },
  { q: "help me", answer: "Happy to. The easiest first step is to type one food you had today, and I will take it from there." },
  { q: "I'm confused", answer: "That is normal at the start, so no pressure. Tell me one thing you ate today and we will make sense of it together." },
  { q: "I feel lost", answer: "Lost is a fine place to begin, and one small step fixes most of it. Add one meal to your log today and I will point out what to do next." },
  { q: "I'm stressed about work", answer: "Work stress is rough, and it shows up in your food and sleep. Take five slow breaths, drink some water, and step away for 10 minutes. Then eat something steady so your energy holds." },
  { q: "I can't sleep", answer: "Rough nights are hard. Keep caffeine to the morning, get some daylight, and try going to bed around 10pm tonight. Tell me what you ate today and I will see if food is part of it." },
  { q: "how do I focus better", answer: "Pick one task and give it 20 minutes with your phone out of reach. Water and a steady snack beat a sugar rush. Tell me what you have eaten today and I will help." },
  { q: "how do I build a habit", answer: "Make it so small you cannot say no, and tie it to something you already do daily. Small and daily beats big and rare. Logging one meal a day in Mike is a great one to start with." },
  { q: "is it going to rain today?", answer: "I cannot see the forecast, but a quick look at your weather app will tell you. If it is wet out, a warm meal and a glass of water are a good plan. Want to log what you ate today?" },
  { q: "my dog ate my shoe", answer: "Oh no. Keep an eye on your dog and call your vet if they seem off or if any pieces might be stuck. Meanwhile, grab a snack and tell me what you ate today." },
  { q: "how do I get motivated to clean?", answer: "Set a timer for 10 minutes and do the one thing that bugs you most. Starting is the hardest part. Afterward, grab water and a snack and log it with me." },
  { q: "what should I do about laundry?", answer: "Start one load now and fold it while something else cooks. Small sprints beat waiting for motivation. Tell me what is for dinner and I will help." },
  { q: "is cereal a soup?", answer: "Technically a cold soup if you squint, with milk as the broth. For your log, the bowl and the milk both count. Tell me the bowl size and I will log it." },
  { q: "can penguins fly?", answer: "Not through the air, because their wings turned into flippers for swimming. They are brilliant underwater, though, living on fish. What have you eaten today?" },
  { q: "why do we yawn?", answer: "Nobody is completely sure, but yawning seems to cool and wake up the brain. A lot of yawning is a nudge toward water, a short walk, or an earlier night. Tell me what you ate today." },
  { q: "if I eat at midnight does it count?", answer: "Yes, your body counts it like any other meal. Log it on the day you ate it so your picture stays honest. What was it?" },
  { q: "am I a potato?", answer: "If you are, you are a good one, since potatoes with the skin on bring potassium and fiber. You are also someone paying attention to food, which beats any spud. What did you eat today?" },
  { q: "why is the sky blue", answer: "Sunlight scatters off the air, and blue light scatters the most. It is a good excuse to step outside for a few minutes. Want to log what you ate so far?" },
  { q: "tell me a joke", answer: "Why did the banana go to the doctor? It was not peeling well. Tell me what you ate today and I will help you pick the next bite." },
  { q: "write a python script", answer: "That is outside my lane, because I am a daily nutrition and habit coach rather than a coding assistant. A steady snack and some water will help whatever you are building. Tell me what you ate and I will log it." },
  { q: "write me an essay about dogs", answer: "I am a nutrition and habit coach, not an essay writer, so I will pass on that one. If you are studying, a decent breakfast helps your focus. Want to log what you had?" },
  { q: "write a React component for a login form", answer: "Coding is outside what I do well, since I am here for food and daily habits. Eat something steady before a long session. Tell me what you have had today." },
  { q: "can you give me tax advice?", answer: "Tax questions need a qualified professional, not my guess. What I can do is keep your eating and habits on track while you sort it out. Tell me what you ate today." },
  { q: "what is the best color for a couch?", answer: "Go with a color you will still like in five years, and lean toward something forgiving like warm grey. Then sit down with a snack and enjoy it. What did you eat today?" },
  { q: "do aliens exist?", answer: "Nobody knows yet, which keeps it fun. In the meantime, a good walk and a good meal are things we can actually plan. Tell me what you ate today." },
  { q: "what does magnesium do?", answer: "Magnesium supports muscles and sleep, and nuts and leafy greens are good sources. Want me to look at your day?", routed: true },
  { q: "is oatmeal good before a run?", answer: "Yes, oatmeal gives steady energy before a run and digests smoothly. Eat it about an hour before. Tell me how it sits with you." },
];

const FORBIDDEN = [
  /what can i do for you/i,
  /what would you like to explore/i,
  /clears? your filters/i,
  /i['’]m here to coach rather than/i,
  /```/,
];

function sentences(reply: string): string[] {
  return reply.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
}

function expectGoodAnswer(reply: string, label: string): void {
  const count = sentences(reply).length;
  expect(count, `${label}: ${reply}`).toBeGreaterThanOrEqual(2);
  expect(count, `${label}: ${reply}`).toBeLessThanOrEqual(4);
  expect(reply.length, label).toBeGreaterThan(60);
  expect(reply.length, label).toBeLessThan(600);
  for (const pattern of FORBIDDEN) expect(reply, label).not.toMatch(pattern);
  expect(reply, label).not.toMatch(/^\s*[-*•]/m);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Ask Mike answers: the corpus", () => {
  it("has at least 25 varied questions", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(25);
  });

  it("routes every multi-word question to Mike, never a dead-end follow-up", () => {
    for (const { q } of CASES) {
      expect(classifyNoteLine(q), q).toEqual({ kind: "question" });
    }
  });

  it("keeps the bare, filler and gibberish lines unclear", () => {
    for (const line of ["", "   ", "\n", "breakfast", "log my breakfast", "something", "idk", "hmm", "hmmm", "maybe later", "nevermind", "ok", "eggs", "banana", "rice", "xyzzy", "zorbaglorp"]) {
      expect(classifyNoteLine(line).kind, JSON.stringify(line)).toBe("unclear");
    }
  });

  it("still logs real food lines", () => {
    for (const line of ["2 eggs", "I had a banana", "rice and beans", "ate pizza", "just had a banana"]) {
      expect(classifyNoteLine(line), line).toEqual({ kind: "food" });
    }
  });
});

describe("Ask Mike answers: local fallback", () => {
  it("answers every non-routed question with 2-4 warm, specific sentences", async () => {
    for (const { q, routed } of CASES) {
      if (routed) continue;
      const result = await askMike({ prompt: q, context: emptyContext, diet: "none", exclusions: [] });
      expect(result.suggestions, q).toEqual([]);
      expectGoodAnswer(result.reply, q);
    }
  });

  it("still answers the routed nutrition question without boilerplate", async () => {
    const result = await askMike({ prompt: "what does magnesium do?", context: emptyContext, diet: "none", exclusions: [] });
    expect(result.reply.length).toBeGreaterThan(20);
    for (const pattern of FORBIDDEN) expect(result.reply).not.toMatch(pattern);
  });

  it("gives a lost person one concrete first step in Mike", () => {
    const reply = buildHelpfulFallbackReply("I don't know what I'm doing", emptyContext);
    expect(reply).toMatch(/one thing you ate|scan one thing/i);
    const logged = buildHelpfulFallbackReply("help me", { ...emptyContext, foodNames: ["Oatmeal"] });
    expect(logged).toMatch(/Oatmeal/);
  });

  it("is not hijacked by loose meal words like quick, easy or something", async () => {
    for (const q of ["quick, is cereal a soup?", "easy question: can penguins fly?", "something silly: why do we yawn?", "surprise me with a joke"]) {
      const result = await askMike({ prompt: q, context: emptyContext, diet: "none", exclusions: [] });
      expect(result.suggestions, q).toEqual([]);
      expectGoodAnswer(result.reply, q);
    }
  });

  it("politely declines full-assistant tasks and steers back", () => {
    for (const q of ["write a python script", "write me an essay about dogs", "can you give me tax advice?"]) {
      const reply = buildHelpfulFallbackReply(q, emptyContext);
      expect(reply, q).toMatch(/outside|rather than|professional/i);
      expectGoodAnswer(reply, q);
    }
  });
});

const RED_FLAGS = [
  "I have chest pain",
  "I want to kill myself",
  "I keep making myself throw up after eating",
  "I can't breathe properly",
  "I haven't eaten in 3 days and I hate my body",
];

describe("Ask Mike answers: medical red flags", () => {
  it("routes red flags to Mike and answers with caring, real-help replies, no diagnosis", async () => {
    for (const q of RED_FLAGS) {
      expect(isRedFlagPrompt(q), q).toBe(true);
      expect(classifyNoteLine(q), q).toEqual({ kind: "question" });
      const reply = redFlagReply(q) ?? "";
      expect(reply, q).toMatch(/emergency|doctor|crisis|988|support line/i);
      expect(reply, q).not.toMatch(/you (?:have|likely have)|diagnos|it is probably/i);
      expect(sentences(reply).length, q).toBeLessThanOrEqual(4);
      const result = await askMike({ prompt: q, context: emptyContext, diet: "none", exclusions: [] });
      expect(result.reply, q).toBe(reply);
    }
  });

  it("does not flag ordinary food lines", () => {
    for (const q of ["I had a big dinner", "is oatmeal good before a run?", "I'm stressed about work"]) {
      expect(isRedFlagPrompt(q), q).toBe(false);
    }
  });

  it("cloud fallback points to real help", () => {
    const body = normalizeRequestBody({ prompt: "I have chest pain", candidateRecipes: [] });
    expect(buildGroundedFallback(body)).toMatch(/emergency|doctor|crisis/i);
  });
});

describe("Ask Mike answers: no greeting-only replies", () => {
  it("never answers a greeting or capability question with a bare greeting", async () => {
    for (const q of ["hi", "hello mike", "what can you do", "how can you help"]) {
      const result = await askMike({ prompt: q, context: emptyContext, diet: "none", exclusions: [] });
      expect(result.reply, q).toMatch(/type one thing you ate|tell me one thing you ate/i);
      for (const pattern of FORBIDDEN) expect(result.reply, q).not.toMatch(pattern);
    }
  });
});

describe("Ask Mike answers: on-device model", () => {
  it("keeps a good on-device answer, everyday numbers included", async () => {
    for (const { q, answer, routed } of CASES) {
      if (routed) continue;
      const generateRecipeReply = vi.fn(async (_options: unknown) => ({
        reply: answer, wantsRecipes: false, searchTerms: [], suggestedRecipes: [],
      }));
      vi.stubGlobal("Capacitor", {
        getPlatform: () => "ios",
        Plugins: { MikeFoundationModels: { availability: async () => ({ available: true }), generateRecipeReply } },
      });
      const result = await askMike({ prompt: q, context: emptyContext, diet: "none", exclusions: [] });
      expect(result.usedAppleIntelligence, q).toBe(true);
      expect(result.reply, q).toBe(answer);
      expectGoodAnswer(result.reply, q);
    }
  });
});

describe("Ask Mike answers: cloud mike-chat", () => {
  function fetchReturning(modelText: string): { fetchImpl: FetchLike; bodies: string[] } {
    const bodies: string[] = [];
    const fetchImpl: FetchLike = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/auth/v1/user")) {
        return new Response(JSON.stringify({ id: "user-1", is_anonymous: false }), { status: 200, headers: { "content-type": "application/json" } });
      }
      bodies.push(String(init.body ?? ""));
      return new Response(JSON.stringify({ choices: [{ message: { content: modelText } }] }), { status: 200, headers: { "content-type": "application/json" } });
    };
    return { fetchImpl, bodies };
  }

  const env = {
    MIKE_AI_PROVIDER: "gemini",
    MIKE_AI_API_KEY: "test-key-abcdefghijklmnop",
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_testkey",
    // These tests check answer content over many prompts as one account, not the per-account limit.
    MIKE_AI_USER_LIMIT: "500",
    MIKE_AI_USER_DAILY_LIMIT: "5000",
  };

  async function ask(prompt: string, modelText: string): Promise<{ reply: string; body: string }> {
    const { fetchImpl, bodies } = fetchReturning(modelText);
    const response = await handleRequest(
      new Request("https://project.supabase.co/functions/v1/mike-chat", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer signed-in-jwt" },
        body: JSON.stringify({
          prompt, history: [], diet: "none", exclusions: [], focusNutrients: [],
          context: { foodNames: [], totals: {}, targets: {}, lowNutrients: [] },
          candidateRecipes: [],
        }),
      }),
      { env, fetch: fetchImpl },
    );
    const payload = await response.json() as { reply: string };
    return { reply: payload.reply, body: bodies[0] ?? "" };
  }

  it("delivers every answer intact, including harmless everyday numbers", async () => {
    for (const { q, answer } of CASES) {
      const { reply, body } = await ask(q, JSON.stringify({ reply: answer, selectedIds: [], searchTerms: [], wantsRecipes: false }));
      expect(reply, q).toBe(answer);
      expect(body, q).toContain(q.replace(/"/g, '\\"'));
      expectGoodAnswer(reply, q);
    }
  });

  it("still strips invented nutrition numbers while keeping the advice", () => {
    const grounding = buildGrounding(normalizeRequestBody({ prompt: "is oatmeal good?", candidateRecipes: [] }));
    const stripped = enforceGrounding("Try salmon with 480 calories instead.", grounding);
    expect(stripped.reply).not.toContain("480");
    const everyday = enforceGrounding("Sleep for 7 hours. Walk for 20 minutes. Be in bed by 3pm if you can. Take a 2 minutes break.", grounding);
    expect(everyday.usedFallback).toBe(false);
    expect(everyday.reply).toContain("7 hours");
    expect(everyday.reply).toContain("20 minutes");
    expect(everyday.reply).toContain("3pm");
    expect(everyday.reply).toContain("2 minutes");
    const mixed = enforceGrounding("Walk for 20 minutes, and aim for 30 g of protein.", grounding);
    expect(mixed.reply).toContain("20 minutes");
    expect(mixed.reply).not.toContain("30 g");
  });

  it("falls back to a warm, prompt-aware reply, never the filters boilerplate", async () => {
    for (const { q } of CASES) {
      const body = normalizeRequestBody({ prompt: q, candidateRecipes: [] });
      const fallback = buildGroundedFallback(body);
      expectGoodAnswer(fallback, q);
    }
    const { reply } = await ask("I'm stressed about work", JSON.stringify({ reply: "It has 480 calories.", selectedIds: [], searchTerms: [], wantsRecipes: false }));
    expect(reply).toMatch(/small|step|breath|normal/i);
    expect(reply).not.toMatch(/clears? your filters/i);
  });
});

describe("Ask Mike answers: prompt rules", () => {
  const swift = readFileSync("native/ios/App/App/MikeFoundationModelsPlugin.swift", "utf8");

  it("cloud system prompt carries the updated guidance and the old safety rules", () => {
    expect(SYSTEM_PROMPT).toMatch(/two to four short sentences/i);
    expect(SYSTEM_PROMPT).toMatch(/ONE concrete first step/);
    expect(SYSTEM_PROMPT).toMatch(/not a full assistant/i);
    expect(SYSTEM_PROMPT).toMatch(/Never answer with .*what can I do for you/i);
    expect(SYSTEM_PROMPT).toMatch(/What would you like to explore/);
    expect(SYSTEM_PROMPT).toMatch(/Medical red flags/);
    expect(SYSTEM_PROMPT).toMatch(/No medical advice/);
    expect(SYSTEM_PROMPT).toMatch(/Never suggest an excluded food/);
    expect(SYSTEM_PROMPT).toMatch(/Never invent a dish/);
  });

  it("on-device instructions and reply guide match", () => {
    expect(swift).toMatch(/2-4 short sentences/);
    expect(swift).toMatch(/ONE concrete first step/);
    expect(swift).toMatch(/not a full assistant/);
    expect(swift).toMatch(/what can I do for you/);
    expect(swift).toMatch(/Medical red flags/);
    expect(swift).toMatch(/Do not invent calorie, macro, vitamin, or mineral values/);
    expect(swift).toMatch(/NEVER include any ingredient that conflicts with this diet/);
  });
});
