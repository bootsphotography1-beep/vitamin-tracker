import { describe, expect, it } from "vitest";
import { LOG_FOOD_PHOTO_PROMPT, SERVER_INSTRUCTIONS } from "../src/instructions";
import agentGuide from "../docs/agent-instructions.md?raw";
import { harness } from "./support/harness";

/** The rules every agent must follow. Each phrase is a rule that the instructions, the tools and the prompt must all state. */
const RULES = [
  "ONE log_meal call", // one call per meal, every item in it
  "Do not call search_foods before logging", // log_meal resolves names itself
  "Always send a request_id", // every meal has an id
  "retry ONCE with the SAME request_id", // one retry, same id
  "Do not call get_day after a log", // no read after every write
  "Call get_targets at most once per conversation", // targets are read rarely
  "about 5 tool calls per user message", // a call budget per message
  "No polling and no loops", // no loops
  'error "rate_limited"', // stop on a rate limit
  "retry_after seconds", // honour the wait
  "Send names and grams only. Never send the image", // photos stay with the agent
];

describe("agent rules in the server instructions", () => {
  it("are sent at initialize, short, and contain every rule", async () => {
    const h = await harness();
    const sent = h.client.getInstructions() ?? "";
    expect(sent).toBe(SERVER_INSTRUCTIONS);
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(3600);
    for (const rule of RULES) expect(SERVER_INSTRUCTIONS, rule).toContain(rule);
  });

  it("numbers its rules so an agent can refer to them", () => {
    const numbered = SERVER_INSTRUCTIONS.split("\n").filter((line) => /^\d+\. /.test(line));
    expect(numbered.length).toBeGreaterThanOrEqual(8);
  });
});

describe("agent rules in the tool descriptions", () => {
  it("publishes a false default and asks about a picture only for explicit saves", async () => {
    const h = await harness();
    const tools = (await h.client.listTools()).tools;
    for (const name of ["log_meal", "quick_log"]) {
      const tool = tools.find((t) => t.name === name)!;
      const fields = tool.inputSchema.properties as any;
      const flag = (name === "log_meal" ? fields.items.items.properties : fields).save_as_custom_food;
      expect(flag).toMatchObject({ type: "boolean", default: false });
      expect(tool.description).toMatch(/save_as_custom_food.*explicit/i);
    }
    for (const guidance of [SERVER_INSTRUCTIONS, LOG_FOOD_PHOTO_PROMPT({}), agentGuide]) {
      expect(guidance).toMatch(/save_as_custom_food.*explicit.*take a picture/i);
    }
  });

  it("log_meal says one call per meal, the request_id retry and the undo", async () => {
    const h = await harness();
    const tools = new Map((await h.client.listTools()).tools.map((t) => [t.name, t.description ?? ""] as const));
    const logMeal = tools.get("log_meal") ?? "";
    expect(logMeal).toMatch(/WHOLE meal in one call/);
    expect(logMeal).toMatch(/SAME request_id/);
    expect(logMeal).toMatch(/do not search first/);
    expect(tools.get("search_foods")).toMatch(/ONLY when log_meal returns unresolved_items/);
    expect(tools.get("get_targets")).toMatch(/at most once per conversation/);
    expect(tools.get("get_day")).toMatch(/Do not call it after each log/);
    expect(tools.get("undo_last")).toMatch(/whole most recent log_meal/);
    expect(tools.get("quick_log")).toMatch(/SAME request_id/);
    expect(tools.get("get_nutrition_history")).toMatch(/ONE call/);
    expect(tools.get("delete_entry")).toMatch(/ONE food/);
  });
});

describe("agent rules in the photo prompt", () => {
  it("logs once, with a request_id, without searching first", () => {
    const text = LOG_FOOD_PHOTO_PROMPT({ meal: "dinner" });
    expect(text).toMatch(/call log_meal once/);
    expect(text).toMatch(/always pass a request_id/);
    expect(text).toMatch(/Do not search for each food first/);
    expect(text).toMatch(/unresolved_items/);
    expect(text).toMatch(/source set to photo/);
    expect(text).not.toMatch(/send (it|the image|the photo)/i);
  });
});

describe("agent guide in docs/agent-instructions.md", () => {
  it("states the same rules", () => {
    for (const phrase of ["ONE `log_meal` call", "Do not call `search_foods` before logging", "retry **once** with the **same** `request_id`", "at most once per conversation", "`rate_limited`", "5 tool calls"]) {
      expect(agentGuide, phrase).toContain(phrase);
    }
  });
});
