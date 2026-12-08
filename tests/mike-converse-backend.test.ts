// @vitest-environment node
/**
 * Converse mode of the Mike cloud chat Edge Function: Mike answers like a
 * general-purpose assistant (drafts, math, code, brainstorming) while keeping
 * the coach persona. The legacy recipe path (no `mode`) is covered by
 * mike-cloud-chat-contract.test.ts; a few regression checks live here too.
 *
 * Provider replies in these tests deliberately differ from anything in the
 * prompt so a function that merely echoed its input could not pass.
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  CONVERSE_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  guardConversationReply,
  handleRequest,
  normalizeRequestBody,
  resetGuestRateLimiter,
  resetUserRateLimiter,
  type Env,
  type FetchLike,
} from "../supabase/functions/mike-chat/index.ts";

const API_KEY = "test-key-abcdefghijklmnop";
const PUBLIC_KEY = "sb_publishable_testkey";
const SUPABASE_URL = "https://project.supabase.co";

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeFetch(options: { modelText?: string; authStatus?: number; emptyProvider?: boolean } = {}) {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    if (url.endsWith("/auth/v1/user")) {
      if (options.authStatus && options.authStatus !== 200) {
        return jsonResponse({ message: "invalid token" }, options.authStatus);
      }
      return jsonResponse({ id: "user-123", is_anonymous: false });
    }
    if (options.emptyProvider) return jsonResponse({ choices: [{ message: { content: "   " } }] });
    return jsonResponse({ choices: [{ message: { content: options.modelText ?? "Sure thing." } }] });
  };
  return { fetchImpl, calls };
}

function baseEnv(overrides: Env = {}): Env {
  return {
    MIKE_AI_PROVIDER: "gemini",
    MIKE_AI_API_KEY: API_KEY,
    SUPABASE_URL,
    SUPABASE_ANON_KEY: PUBLIC_KEY,
    ...overrides,
  };
}

function postRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://project.supabase.co/functions/v1/mike-chat", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer signed-in-jwt",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function converseBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    mode: "converse",
    prompt: "Write a short thank-you email to my landlord.",
    history: [],
    diet: "vegetarian",
    exclusions: ["peanut"],
    focusNutrients: [],
    context: {
      foodNames: ["oatmeal", "banana"],
      totals: { energy: 430, protein: 18 },
      targets: { energy: 2000, protein: 90 },
      lowNutrients: ["calcium"],
      dayContext: [],
      remainingKcal: 1570,
      energyBasis: "personalized",
      localTime: "9:05 pm",
      mealNow: "late evening",
    },
    ...overrides,
  };
}

async function converse(
  body: Record<string, unknown>,
  fetchOptions: Parameters<typeof makeFetch>[0] = {},
  env: Env = baseEnv(),
) {
  const { fetchImpl, calls } = makeFetch(fetchOptions);
  const response = await handleRequest(postRequest(body), { env, fetch: fetchImpl });
  const providerCall = calls.find((call) => !call.url.endsWith("/auth/v1/user"));
  const payload = providerCall ? (JSON.parse(String(providerCall.init.body)) as Record<string, any>) : null;
  const json = (await response.json()) as Record<string, any>;
  return { response, json, payload, calls };
}

beforeEach(() => {
  resetGuestRateLimiter();
  resetUserRateLimiter();
});

/* -------------------------------------------------------------------------- */

describe("converse mode — normalization", () => {
  it("only turns on for mode === 'converse'", () => {
    expect(normalizeRequestBody({ prompt: "hi", mode: "converse" }).mode).toBe("converse");
    expect(normalizeRequestBody({ prompt: "hi", mode: "recipes" }).mode).toBe("recipes");
    expect(normalizeRequestBody({ prompt: "hi" }).mode).toBe("recipes");
  });

  it("keeps newlines and indentation, normalizes CRLF and blank-line runs", () => {
    const body = normalizeRequestBody({
      mode: "converse",
      prompt: "  def f():\r\n    return 1\r\n\r\n\r\n\r\nnext\u0007line  ",
    });
    expect(body.prompt).toBe("def f():\n    return 1\n\nnextline");
  });

  it("allows 6000-char prompts and 16 turns x 4000 chars in converse, with correct roles", () => {
    const history = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "mike",
      text: `turn ${i} ` + "x".repeat(5000),
    }));
    const body = normalizeRequestBody({ mode: "converse", prompt: "p".repeat(9000), history });
    expect(body.prompt).toHaveLength(6000);
    expect(body.history).toHaveLength(16);
    expect(body.history[0].text.startsWith("turn 4 ")).toBe(true);
    expect(body.history.every((turn) => turn.text.length <= 4000)).toBe(true);
    expect(body.history[0].role).toBe("user");
    expect(body.history[1].role).toBe("assistant");
  });

  it("maps mike/model/assistant to assistant and unknown to user", () => {
    const body = normalizeRequestBody({
      mode: "converse",
      prompt: "x",
      history: [
        { role: "mike", text: "a" },
        { role: "model", text: "b" },
        { role: "assistant", text: "c" },
        { role: "system", text: "d" },
      ],
    });
    expect(body.history.map((turn) => turn.role)).toEqual(["assistant", "assistant", "assistant", "user"]);
  });

  it("recipes mode keeps the old prompt trim/cap and history whitespace collapse", () => {
    const body = normalizeRequestBody({
      prompt: "a\n\n   b\tc " + "z".repeat(3000),
      history: [{ role: "user", text: "line1\n  line2" }],
    });
    expect(body.prompt.startsWith("a\n\n   b\tc ")).toBe(true);
    expect(body.prompt).toHaveLength(2000);
    expect(body.history[0].text).toBe("line1 line2");
  });
});

/* -------------------------------------------------------------------------- */

describe("converse mode — provider request", () => {
  it("sends the converse system prompt, ordered turns, preserved whitespace, no response_format", async () => {
    const draft = "Hi Sam,\n\n  Thanks for fixing the sink.\n\nBest,\nAlex";
    const { payload, json, response } = await converse(
      converseBody({
        prompt: "Make it shorter.\n- keep it warm\n- two lines max",
        history: [
          { role: "user", text: "Write a thank-you email to my landlord." },
          { role: "mike", text: draft },
          { role: "user", text: "Add a line about the garden." },
          { role: "assistant", text: "Hi Sam,\n\n\n\n\nThanks!\n\tBest,\nAlex" },
        ],
      }),
      { modelText: "Hello Sam, thanks a lot.\nCheers,\nAlex" },
    );
    expect(response.status).toBe(200);
    expect(json).toEqual({ reply: "Hello Sam, thanks a lot.\nCheers,\nAlex", wantsRecipes: false, mode: "converse" });

    const messages = payload!.messages as Array<{ role: string; content: string }>;
    expect(messages[0]).toEqual({ role: "system", content: CONVERSE_SYSTEM_PROMPT });
    expect(messages[0].content).not.toBe(SYSTEM_PROMPT);
    expect(messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
    expect(messages[2].content).toBe(draft);
    expect(messages[4].content).toBe("Hi Sam,\n\nThanks!\n\tBest,\nAlex");
    const last = messages[messages.length - 1].content;
    expect(last).toContain("Make it shorter.\n- keep it warm\n- two lines max");
    expect(last).toContain("Eating pattern: vegetarian");
    expect(last).toContain("Exclusions: peanut");
    expect(last).toContain("Foods logged today: oatmeal, banana");
    expect(last).not.toContain("SCREENED CANDIDATE RECIPES");
    expect(payload).not.toHaveProperty("response_format");
  });

  it("asks for at least 1200 tokens and about 0.6 temperature", async () => {
    const { payload } = await converse(converseBody());
    expect(payload!.max_tokens).toBeGreaterThanOrEqual(1200);
    expect(payload!.max_tokens).toBeLessThanOrEqual(2500);
    expect(payload!.temperature).toBe(0.6);
    expect(payload).not.toHaveProperty("max_completion_tokens");
  });

  it("uses max_completion_tokens for gpt-5 style models and honors a larger env cap", async () => {
    const { payload } = await converse(
      converseBody(),
      {},
      baseEnv({ MIKE_AI_PROVIDER: "openai", MIKE_AI_MODEL: "gpt-5-nano", MIKE_AI_MAX_OUTPUT_TOKENS: "1900" }),
    );
    expect(payload!.max_completion_tokens).toBe(1900);
    expect(payload).not.toHaveProperty("max_tokens");
    expect(payload).not.toHaveProperty("temperature");
  });

  it("ignores candidateRecipes in converse mode", async () => {
    const { payload } = await converse(
      converseBody({ candidateRecipes: [{ id: "usda-1", title: "Greek Yogurt Bowl", calories: 420 }] }),
    );
    const last = payload!.messages[payload!.messages.length - 1].content as string;
    expect(last).not.toContain("usda-1");
    expect(last).not.toContain("Greek Yogurt Bowl");
  });

  it("carries the track-only rule into the DATA block", async () => {
    const { payload } = await converse(
      converseBody({
        context: { foodNames: [], totals: {}, targets: {}, lowNutrients: [], remainingKcal: null, energyBasis: "none" },
      }),
    );
    const last = payload!.messages[payload!.messages.length - 1].content as string;
    expect(last).toContain("track-only");
  });
});

/* -------------------------------------------------------------------------- */

describe("converse mode — replies survive verbatim", () => {
  const cases: Array<[string, string, string]> = [
    ["bullet list", "Give me three breakfast ideas", "Here you go:\n\n- Overnight oats with berries\n- Scrambled eggs on toast\n- Greek yogurt with honey and walnuts"],
    ["indented fenced code", "Write a python function that doubles a number", "Sure:\n\n```python\ndef double(n):\n    if n < 0:\n        return n * 2\n    return n * 2\n```\n\nCall it with `double(21)`."],
    ["arithmetic", "What is 17 times 23?", "17 x 23 = 391. (17 x 20 = 340, plus 17 x 3 = 51.)"],
    ["minutes", "How long should I rest dough?", "Let it rest for 15 minutes, then roll it out."],
    ["food names with general numbers", "Which has more protein, chicken or tofu?", "Chicken breast has about 31 g protein per 100 g, tofu about 8 g. Salmon, lentils and eggs are solid too."],
    ["three-paragraph email", "Draft an email to my boss about Friday off", "Subject: Friday off\n\nHi Priya,\n\nI would like to take this Friday off for a family event.\n\nI have handed over the Q3 report to Dan and will be reachable by phone if anything urgent comes up.\n\nThanks for considering it,\nJordan"],
  ];

  for (const [name, prompt, reply] of cases) {
    it(`keeps a ${name} untouched`, async () => {
      const { json, response } = await converse(converseBody({ prompt }), { modelText: reply });
      expect(response.status).toBe(200);
      expect(json.reply).toBe(reply);
      expect(json.wantsRecipes).toBe(false);
      expect(json.mode).toBe("converse");
    });
  }

  it("unwraps a legacy JSON envelope reply", async () => {
    const { json } = await converse(converseBody(), {
      modelText: JSON.stringify({ reply: "Plain words\nwith a break.", selectedIds: [], wantsRecipes: true }),
    });
    expect(json).toEqual({ reply: "Plain words\nwith a break.", wantsRecipes: false, mode: "converse" });
  });

  it("caps very long replies at 8000 characters", async () => {
    const { json } = await converse(converseBody(), { modelText: "word ".repeat(4000) });
    expect(json.reply.length).toBeLessThanOrEqual(8000);
    expect(json.reply.length).toBeGreaterThan(7000);
  });

  it("revision turn: the provider receives the earlier draft intact", async () => {
    const draft = "Dear Ms Lopez,\n\nThank you for the interview on Tuesday.\n\n  I enjoyed learning about the team.\n\nKind regards,\nMo";
    const { payload, json } = await converse(
      converseBody({
        prompt: "Make that more formal and cut the last paragraph.",
        history: [
          { role: "user", text: "write a thank-you note after my interview" },
          { role: "mike", text: draft },
        ],
      }),
      { modelText: "Dear Ms Lopez,\n\nI am grateful for Tuesday's interview.\n\nSincerely,\nMo" },
    );
    const assistantTurn = payload!.messages.find((message: { role: string }) => message.role === "assistant");
    expect(assistantTurn.content).toBe(draft);
    expect(json.reply).toContain("Sincerely");
    expect(json.reply).not.toBe(draft);
  });
});

/* -------------------------------------------------------------------------- */

describe("guardConversationReply", () => {
  const trackOnly = normalizeRequestBody({
    mode: "converse",
    prompt: "x",
    context: { foodNames: ["toast"], totals: { energy: 430 }, targets: {}, remainingKcal: null, energyBasis: "none" },
  });
  const personalized = normalizeRequestBody({
    mode: "converse",
    prompt: "x",
    context: {
      foodNames: ["oatmeal"],
      totals: { energy: 430, protein: 18 },
      targets: { energy: 2000, protein: 90 },
      remainingKcal: 1570,
      energyBasis: "personalized",
    },
  });

  it("drops a calorie-target sentence in track-only mode", () => {
    const out = guardConversationReply(
      "Nice breakfast. Your daily calorie target is a good thing to watch. Want a snack idea?",
      trackOnly,
    );
    expect(out).toBe("Nice breakfast. Want a snack idea?");
  });

  it("drops calories-left in track-only mode but keeps the rest of the lines", () => {
    const out = guardConversationReply("You have plenty of calories left today.\nFiber helps with fullness.", trackOnly);
    expect(out).toBe("Fiber helps with fullness.");
  });

  it("drops an invented own-total claim", () => {
    const out = guardConversationReply(
      "You've eaten 1,850 calories today. Hydration matters too.",
      personalized,
    );
    expect(out).toBe("Hydration matters too.");
  });

  it("drops an invented target and invented calories left", () => {
    expect(guardConversationReply("Your protein target is 140 g. Keep going!", personalized)).toBe("Keep going!");
    expect(guardConversationReply("You have 900 calories left. Fine.", personalized)).toBe("Fine.");
  });

  it("keeps own numbers that match the data (±1)", () => {
    const text = "You've eaten 431 calories today and you have 1570 calories left. Your target is 2000.";
    expect(guardConversationReply(text, personalized)).toBe(text);
  });

  it("keeps general food facts, durations and arithmetic", () => {
    const text = "An egg has about 70 calories and 6 g protein. Boil it for 15 minutes. 2+2=4.";
    expect(guardConversationReply(text, trackOnly)).toBe(text);
    expect(guardConversationReply(text, personalized)).toBe(text);
  });

  it("never touches fenced code, even when it looks like a claim", () => {
    const text = "Here:\n\n```js\n// you've eaten 5000 calories today\nconst left = 'calories left';\n```\n\nDone.";
    expect(guardConversationReply(text, trackOnly)).toBe(text);
  });

  it("returns a short plain sentence when nothing remains", () => {
    const out = guardConversationReply("You've eaten 9999 calories today.", personalized);
    expect(out).toBe("I can't confirm your numbers from here, so I'd rather not guess them.");
  });

  it("leaves the numbers of a drafted email or script alone", () => {
    const email = "Hi Coach,\n\nYour target is 150 g of protein for the team. You've eaten 2000 calories of pasta today at the party, so please plan.\n\nThanks";
    expect(guardConversationReply(email, { ...personalized, prompt: "write an email to my coach about the team dinner" })).toBe(email);
    // A short follow-up inherits the writing task of the last real request.
    expect(
      guardConversationReply(email, {
        ...personalized,
        prompt: "make it shorter",
        history: [{ role: "user", text: "draft an email to the team about the dinner" }, { role: "assistant", text: "Hi team..." }],
      }),
    ).toBe(email);
  });

  it("still keeps a calorie target out of a draft for a track-only person", () => {
    const out = guardConversationReply("Hi Sam,\n\nYour calorie goal is 2000 calories. See you Friday.", {
      ...trackOnly,
      prompt: "write an email to my friend Sam about Friday",
    });
    expect(out).not.toMatch(/calorie goal/);
    expect(out).toMatch(/See you Friday/);
  });

  it("does not strip arithmetic or hypotheticals", () => {
    const text = "You have 3 meals today, so that is 3 × 300 = 900 calories.";
    expect(guardConversationReply(text, { ...personalized, prompt: "how many calories in 3 meals of 300 each?" })).toBe(text);
  });

  it("only unwraps Mike's own reply envelope, never other JSON the person asked for", async () => {
    const example = '{"reply": "hi", "status": "ok"}';
    const { json } = await converse(converseBody({ prompt: "show me a JSON example with a reply key" }), { modelText: example });
    expect(json.reply).toBe(example);
  });

  it("still guards a writing task that is about the person's own numbers", () => {
    const out = guardConversationReply("Summary: you have 900 calories left. Great job.", {
      ...personalized,
      prompt: "write a summary of my calories today",
    });
    expect(out).toBe("Great job.");
  });

  it("is applied by the handler on the wire", async () => {
    const { json } = await converse(
      converseBody({
        prompt: "is toast ok for breakfast?",
        context: { foodNames: ["toast"], totals: {}, targets: {}, remainingKcal: null, energyBasis: "none" },
      }),
      { modelText: "Toast is fine. Your calorie goal is 2000 calories." },
    );
    expect(json.reply).toBe("Toast is fine.");
  });
});

/* -------------------------------------------------------------------------- */

describe("converse mode — failures and unchanged behavior", () => {
  it("returns 502 provider_error on an empty provider reply (no canned answer)", async () => {
    const { response, json } = await converse(converseBody(), { emptyProvider: true });
    expect(response.status).toBe(502);
    expect(json.error).toBe("provider_error");
    expect(json.reply).toBeUndefined();
  });

  it("returns 502 when the provider only sends an empty reply field", async () => {
    const { response, json } = await converse(converseBody(), { modelText: '{"reply": "   "}' });
    expect(response.status).toBe(502);
    expect(json.error).toBe("provider_error");
  });

  it("auth failure is unchanged and never reaches the provider", async () => {
    const { response, json, calls } = await converse(converseBody(), { authStatus: 401 });
    expect(response.status).toBe(401);
    expect(json.error).toBe("unauthorized");
    expect(calls.filter((call) => !call.url.endsWith("/auth/v1/user"))).toHaveLength(0);
  });

  it("requires a prompt in converse mode too", async () => {
    const { response } = await converse(converseBody({ prompt: "   " }));
    expect(response.status).toBe(400);
  });

  it("legacy path (no mode) still sends the JSON envelope request and still grounds", async () => {
    const { fetchImpl, calls } = makeFetch({
      modelText: JSON.stringify({
        reply: "Try the Greek Yogurt Bowl, about 999 calories, with salmon.",
        selectedIds: ["usda-101"],
        searchTerms: [],
        wantsRecipes: false,
      }),
    });
    const response = await handleRequest(
      postRequest({
        prompt: "something for breakfast",
        history: [],
        candidateRecipes: [{ id: "usda-101", title: "Greek Yogurt Bowl", calories: 420, proteinGrams: 24 }],
      }),
      { env: baseEnv(), fetch: fetchImpl },
    );
    const json = (await response.json()) as Record<string, unknown>;
    const providerCall = calls.find((call) => !call.url.endsWith("/auth/v1/user"))!;
    const payload = JSON.parse(String(providerCall.init.body)) as Record<string, any>;
    expect(payload.response_format).toEqual({ type: "json_object" });
    expect(payload.max_tokens).toBe(400);
    expect(payload.temperature).toBe(0.3);
    expect(payload.messages[0].content).toBe(SYSTEM_PROMPT);
    expect(payload.messages[payload.messages.length - 1].content).toContain("SCREENED CANDIDATE RECIPES");
    expect(json.reply).not.toContain("999");
    expect(json.reply).not.toContain("salmon");
    expect(json).not.toHaveProperty("mode");
    expect(json.selectedIds).toEqual(["usda-101"]);
  });
});
