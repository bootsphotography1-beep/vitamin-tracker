// @vitest-environment node
/**
 * Independent recheck of the conversation reply guards (client + server).
 * Rows marked KNOWN-DEFECT assert the EXPECTED behaviour inside it.fails, so the
 * suite stays green while the defect exists and turns red when it is fixed
 * (then drop `.fails`).
 */
import { describe, expect, it } from "vitest";
import {
  guardConversationReply as clientGuard,
  isMealAdviceAsk,
  MIKE_PREFERENCE_HOLD_REPLY,
} from "../src/lib/mikeConversation";
import {
  guardConversationReply as serverGuard,
  handleRequest,
  normalizeRequestBody,
  type Env,
  type FetchLike,
} from "../supabase/functions/mike-chat/index.ts";

/* ----------------------------------------------------------------- client */
describe("zz-recheck · client guard: only real meal advice is held", () => {
  it("vegetarian + 'write an email declining a chicken dinner invitation' passes with chicken in the reply", () => {
    const reply = "Hi Sam,\n\nThanks for the invite. I won't make the chicken dinner, but I'd love to see you soon.\n\nBest,\nAlex";
    expect(clientGuard(reply, "write an email declining a chicken dinner invitation", "vegetarian", [])).toBe(reply);
    expect(clientGuard(reply, "I'm a vegetarian, write an email declining a chicken dinner invitation", "vegetarian", [])).toBe(reply);
  });
  it.each([
    ["write a story about a chef who roasts a chicken", "vegetarian", "The chef roasted a whole chicken."],
    ["write python code that picks a random meal", "vegan", "meals = ['chicken curry', 'beef stew']"],
    ["translate 'I love chicken' to French", "vegetarian", "J'aime le poulet (chicken)."],
    ["write a poem about cheese", "vegan", "Oh cheese, sweet cheese made of milk."],
    ["write an email to the caterer asking for a vegetarian option, we're not having the chicken", "vegetarian", "Hello, please skip the chicken."],
  ])("benign writing/code task is untouched: %s", (prompt, diet, reply) => {
    expect(clientGuard(reply, prompt, diet as any, [])).toBe(reply);
  });
  it.each([
    ["what should I cook tonight", "vegetarian", "Try a roast chicken with potatoes."],
    ["give me a post-workout shake idea", "vegan", "Blend whey protein, milk and a banana."],
    ["write me a weekly meal plan", "vegetarian", "Monday: grilled chicken and rice.\nTuesday: lentil soup."],
    ["give me a smoothie recipe", "vegan", "Blend greek yogurt, honey and berries."],
    ["write me a weekly meal plan", "vegan", "Monday: chicken salad."],
  ])("real meal advice with a diet breach is held: %s", (prompt, diet, reply) => {
    expect(isMealAdviceAsk(prompt)).toBe(true);
    expect(clientGuard(reply, prompt, diet as any, [])).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("dairy-free: shake idea with whey/milk is held", () => {
    expect(clientGuard("Blend whey protein and milk with ice.", "give me a post-workout shake idea", "none", ["dairy"])).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("a compliant meal-advice reply is untouched", () => {
    const reply = "Try a lentil curry with rice.";
    expect(clientGuard(reply, "what should I cook tonight", "vegan", [])).toBe(reply);
  });
  it("track-only: a target sentence is dropped from any reply, other sentences stay", () => {
    const out = clientGuard("Tracking is great. Your daily calorie target is 1,800 kcal. Keep logging.", "write a pep talk", "none", [], "none");
    expect(out).toContain("Tracking is great.");
    expect(out).toContain("Keep logging.");
    expect(out).not.toMatch(/1,800|calorie target/i);
  });
  it("ordinary numbers, lists and code reach the screen unchanged", () => {
    const reply = "Steps:\n1. Preheat to 350 F\n2. Mix 2 cups flour\n```py\nx = 2000 * 3\n```\n450 + 300 = 750 calories.";
    expect(clientGuard(reply, "what's 450 + 300", "vegan", [], "none")).toBe(reply);
  });
  // KNOWN-DEFECT: advice asks the meal-advice regex misses, so a conflicting reply is NOT held.
  it("FIXED: 'what's a good dinner for tonight' (vegan) with a chicken reply is held", () => {
    expect(clientGuard("Roast chicken is a great dinner.", "what's a good dinner for tonight", "vegan", [])).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("FIXED: 'give me ideas for what to bring to a potluck' (vegan) with a meat reply is held", () => {
    expect(clientGuard("Bring a platter of chicken wings.", "give me ideas for what to bring to a potluck", "vegan", [])).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
  it("FIXED: 'ideas for a post-workout snack' (dairy-free) with a whey reply is held", () => {
    expect(clientGuard("A whey protein bar.", "ideas for a post-workout snack", "none", ["dairy"])).toBe(MIKE_PREFERENCE_HOLD_REPLY);
  });
});

/* ----------------------------------------------------------------- server */
function bodyFor(prompt: string, over: Record<string, unknown> = {}, ctxOver: Record<string, unknown> = {}, history: unknown[] = []) {
  return normalizeRequestBody({
    mode: "converse", prompt, history, diet: "none", exclusions: [], focusNutrients: [],
    context: {
      foodNames: ["oatmeal"], totals: { energy: 430, protein: 18 }, targets: { energy: 2000, protein: 90 }, lowNutrients: [],
      dayContext: [], remainingKcal: 1570, energyBasis: "personalized", localTime: "9:05 pm", mealNow: "late evening", ...ctxOver,
    },
    ...over,
  }) as any;
}
const none = { energyBasis: "none", targets: {}, remainingKcal: null };

describe("zz-recheck · server guardConversationReply", () => {
  it("drafted email with '2000 calories' and numbers passes", () => {
    const reply = "Hi Coach,\nI've been eating about 2000 calories a day and 150g of protein so far this week.\nCould we adjust my plan?\nThanks";
    expect(serverGuard(reply, bodyFor("write an email to my coach saying I eat 2000 calories a day"))).toBe(reply);
  });
  it("invented own total for 'write something encouraging about how I ate' is stripped", () => {
    const reply = "You've been really consistent. You have eaten 7,777 calories so far. Keep it up!";
    const out = serverGuard(reply, bodyFor("write something encouraging about how I ate"));
    expect(out).not.toMatch(/7,777/);
    expect(out).toContain("Keep it up!");
  });
  it("the person's REAL totals are allowed through", () => {
    const reply = "You have eaten 430 calories so far, and 18 g of protein.";
    expect(serverGuard(reply, bodyFor("how am I doing today"))).toBe(reply);
  });
  it("invented total for a plain 'how am I doing today' is stripped", () => {
    const out = serverGuard("Nice work. You have eaten 1,950 calories so far today.", bodyFor("how am I doing today"));
    expect(out).not.toMatch(/1,950/);
  });
  it("track-only target sentence is stripped even inside a drafted note", () => {
    const reply = "Hi Dana,\nYour daily calorie target is 1,800 kcal.\nTalk soon.";
    const out = serverGuard(reply, bodyFor("write a note to my friend Dana", {}, none));
    expect(out).not.toMatch(/1,800|calorie target/i);
    expect(out).toContain("Talk soon.");
  });
  it("track-only: 'calories left' claim is stripped for a plain question", () => {
    const out = serverGuard("Good question. You have 600 calories left today. Keep going.", bodyFor("how am I doing", {}, none));
    expect(out).not.toMatch(/600 calories left/);
  });
  it("arithmetic sentence is kept", () => {
    const reply = "450 + 300 = 750 calories, so a day of three such meals is 2,250 calories.";
    expect(serverGuard(reply, bodyFor("what's 450 + 300 calories?"))).toBe(reply);
  });
  it("hypotheticals are kept", () => {
    const reply = "If you ate 3,000 calories so far today, you'd be above most targets.";
    expect(serverGuard(reply, bodyFor("hypothetically, if I ate 3000 calories today, is that a lot?"))).toBe(reply);
  });
  it("code fences and lists are never touched", () => {
    const reply = "Here you go:\n```py\ncalories_left = 2000 - 1400  # your calorie target\n```\n- apples\n- 1,400 kcal";
    expect(serverGuard(reply, bodyFor("write python to compute calories left", {}, none))).toBe(reply);
  });
  // KNOWN-DEFECT rows: gaps in the narrow guard
  it("FIXED: track-only 'You should aim for 1,800 calories a day' (own target in other words) is stripped", () => {
    const out = serverGuard("You should aim for about 1,800 calories a day.", bodyFor("how many calories should I eat", {}, none));
    expect(out).not.toMatch(/1,800/);
  });
  it("FIXED: invented total after 'write something encouraging about what I've had' is stripped", () => {
    const out = serverGuard("Great job! You've had 9,999 calories so far today.", bodyFor("write something encouraging about what I've had"));
    expect(out).not.toMatch(/9,999/);
  });
});

/* ---------------------------------------------------- server JSON envelope */
const jsonRes = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const env = (): Env => ({ MIKE_AI_PROVIDER: "gemini", MIKE_AI_API_KEY: "test-key-abcdefghijklmnop", SUPABASE_URL: "https://project.supabase.co", SUPABASE_ANON_KEY: "sb_publishable_x" });
async function viaHandler(prompt: string, text: string) {
  const fetchImpl: FetchLike = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/auth/v1/user")) return jsonRes({ id: "user-1", is_anonymous: false });
    return jsonRes({ choices: [{ message: { content: text } }] });
  };
  const body = { mode: "converse", prompt, history: [], diet: "none", exclusions: [], focusNutrients: [], context: { foodNames: [], totals: {}, targets: {}, lowNutrients: [], dayContext: [], remainingKcal: null, localTime: "9:05 pm", mealNow: "evening" } };
  const response = await handleRequest(new Request("https://project.supabase.co/functions/v1/mike-chat", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer jwt" }, body: JSON.stringify(body) }), { env: env(), fetch: fetchImpl });
  return (await response.json()) as { reply: string };
}
describe("zz-recheck · server converse envelope", () => {
  it("JSON with extra keys is delivered as written (not unwrapped)", async () => {
    const reply = '{"reply": "hello", "name": "Mike", "tone": "warm"}';
    expect((await viaHandler("give me a JSON example", reply)).reply).toBe(reply);
  });
  it("a JSON array / non-reply object is delivered as written", async () => {
    expect((await viaHandler("list 3 colors as JSON", '["red","green","blue"]')).reply).toBe('["red","green","blue"]');
    expect((await viaHandler("give me a config", '{"theme":"dark"}')).reply).toBe('{"theme":"dark"}');
  });
  it("Mike's own legacy envelope {reply} is unwrapped", async () => {
    expect((await viaHandler("hi", '{"reply":"Hello there"}')).reply).toBe("Hello there");
  });
  it("multi-line draft keeps newlines and indentation", async () => {
    const reply = "Subject: Heater\n\nHi,\n\n  The heater is broken.\n\nThanks";
    expect((await viaHandler("write an email about the heater", reply)).reply).toBe(reply);
  });
  // KNOWN-DEFECT: a user asking for an example of the literal {"reply": "..."} JSON gets it unwrapped.
  it("FIXED-DEFECT: a requested JSON example that is exactly {\"reply\": \"hello\"} is delivered as written", async () => {
    const reply = '{"reply": "hello"}';
    expect((await viaHandler("show me a JSON object with a single key called reply", reply)).reply).toBe(reply);
  });
});
