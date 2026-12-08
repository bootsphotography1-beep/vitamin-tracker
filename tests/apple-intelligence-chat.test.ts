// @vitest-environment node
/**
 * On-device general chat route (`MikeFoundationModels.generateChatReply`).
 * The web contract only: the Swift plugin cannot run in Vitest. The plugin
 * bridge is faked on the Capacitor global, like tests/mike-chat.test.ts.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { generateAppleIntelligenceChatReply } from "../src/lib/appleIntelligence";
import type { MikeChatContext } from "../src/lib/mikeChat";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubPlugin(plugin: Record<string, unknown>, platform = "ios") {
  vi.stubGlobal("Capacitor", { getPlatform: () => platform, Plugins: { MikeFoundationModels: plugin } });
}

function amount(sum: number, unit: string) {
  return { sum, complete: true, unit };
}

const context = {
  foodNames: ["oatmeal", "banana", "oatmeal"],
  totals: {
    energy: amount(430, "kcal"),
    protein: amount(18, "g"),
    carbohydrates: amount(70, "g"),
    totalFat: amount(9, "g"),
  },
  targets: null,
  lowNutrients: ["calcium"],
  energyBasis: "none",
} as unknown as MikeChatContext;

describe("generateAppleIntelligenceChatReply", () => {
  it("sends a chat-shaped request and returns the model text with newlines kept", async () => {
    const reply = "Hi Sam,\n\n    Thanks a lot.\n\nBest,\nAlex";
    const generateChatReply = vi.fn(async (_options: unknown) => ({ reply }));
    const generateRecipeReply = vi.fn();
    stubPlugin({ availability: async () => ({ available: true }), generateChatReply, generateRecipeReply });

    const result = await generateAppleIntelligenceChatReply({
      prompt: "Make it shorter.\n- keep it warm\n- 15 minutes of reading max",
      history: [
        { role: "user", text: "Write a thank-you email" },
        { role: "mike", text: "Dear Sam,\r\n\r\n\r\n\r\n  Thank you for 2 things.\n\nAlex" },
      ],
      diet: "vegetarian",
      exclusions: ["peanuts"],
      context,
    });

    expect(result).toBe(reply);
    expect(generateRecipeReply).not.toHaveBeenCalled();
    expect(generateChatReply).toHaveBeenCalledTimes(1);
    const options = generateChatReply.mock.calls[0][0] as Record<string, any>;
    // Newlines, indentation and digits are kept; blank-line runs are normalized.
    expect(options.prompt).toBe("Make it shorter.\n- keep it warm\n- 15 minutes of reading max");
    expect(options.history).toEqual([
      { role: "user", text: "Write a thank-you email" },
      { role: "mike", text: "Dear Sam,\n\n  Thank you for 2 things.\n\nAlex" },
    ]);
    expect(options.diet).toBe("vegetarian");
    expect(options.exclusions).toEqual(["peanuts"]);
    expect(options.context).toMatchObject({
      foodNames: ["oatmeal", "banana"],
      totals: { energy: { sum: 430, complete: true, unit: "kcal" } },
      targets: null,
      lowNutrients: ["calcium"],
      energyBasis: "none",
    });
    // A chat request never carries recipe framing.
    expect(options).not.toHaveProperty("candidateRecipes");
    expect(options).not.toHaveProperty("lookingFor");
  });

  it("passes code and arithmetic through without stripping digits", async () => {
    const reply = "17 x 23 = 391\n\n```python\ndef f(n):\n    return n * 2\n```";
    stubPlugin({ generateChatReply: async () => ({ reply }) });
    expect(await generateAppleIntelligenceChatReply({ prompt: "what is 17 x 23 and a python doubler" })).toBe(reply);
  });

  it("bounds the history to the last 6 turns of 800 characters and the reply to 4000", async () => {
    const generateChatReply = vi.fn(async (_options: unknown) => ({ reply: "w ".repeat(5000) }));
    stubPlugin({ generateChatReply });
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("mike" as const),
      text: `t${i} ` + "x".repeat(2000),
    }));
    const result = await generateAppleIntelligenceChatReply({ prompt: "p".repeat(5000), history });
    const options = generateChatReply.mock.calls[0][0] as Record<string, any>;
    expect(options.history).toHaveLength(6);
    expect(options.history[0].text.startsWith("t4 ")).toBe(true);
    expect(options.history.every((turn: { text: string }) => turn.text.length <= 800)).toBe(true);
    expect(options.prompt).toHaveLength(2000);
    expect(result!.length).toBeLessThanOrEqual(4000);
  });

  it("accepts a plain string reply and ignores non-text replies", async () => {
    stubPlugin({ generateChatReply: async () => "Just text.\nTwo lines." });
    expect(await generateAppleIntelligenceChatReply({ prompt: "hi" })).toBe("Just text.\nTwo lines.");
    stubPlugin({ generateChatReply: async () => ({ reply: 42 }) });
    expect(await generateAppleIntelligenceChatReply({ prompt: "hi" })).toBeNull();
    stubPlugin({ generateChatReply: async () => ({ reply: "   " }) });
    expect(await generateAppleIntelligenceChatReply({ prompt: "hi" })).toBeNull();
  });

  it("returns null when the plugin has no chat method (older native build)", async () => {
    stubPlugin({ availability: async () => ({ available: true }), generateRecipeReply: vi.fn() });
    expect(await generateAppleIntelligenceChatReply({ prompt: "hi" })).toBeNull();
  });

  it("returns null on a native error", async () => {
    stubPlugin({
      generateChatReply: async () => {
        throw Object.assign(new Error("The on-device assistant is not available."), { code: "UNAVAILABLE" });
      },
    });
    expect(await generateAppleIntelligenceChatReply({ prompt: "hi" })).toBeNull();
  });

  it("returns null without a native iOS bridge, and for an empty prompt", async () => {
    vi.stubGlobal("Capacitor", undefined);
    expect(await generateAppleIntelligenceChatReply({ prompt: "hi" })).toBeNull();
    const generateChatReply = vi.fn();
    stubPlugin({ generateChatReply }, "web");
    expect(await generateAppleIntelligenceChatReply({ prompt: "hi" })).toBeNull();
    stubPlugin({ generateChatReply }, "ios");
    expect(await generateAppleIntelligenceChatReply({ prompt: "   \n " })).toBeNull();
    expect(generateChatReply).not.toHaveBeenCalled();
  });

  it("rethrows an AbortError and cancels native generation when aborted mid-flight", async () => {
    const cancelGeneration = vi.fn(async () => ({ cancelled: true }));
    stubPlugin({ generateChatReply: () => new Promise(() => undefined), cancelGeneration });
    const controller = new AbortController();
    const pending = generateAppleIntelligenceChatReply({ prompt: "hi", signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelGeneration).toHaveBeenCalledTimes(1);
  });

  it("rethrows an AbortError when already aborted, before touching the bridge", async () => {
    const generateChatReply = vi.fn();
    stubPlugin({ generateChatReply });
    const controller = new AbortController();
    controller.abort();
    await expect(
      generateAppleIntelligenceChatReply({ prompt: "hi", signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(generateChatReply).not.toHaveBeenCalled();
  });

  it("returns null (and cancels native) when the bridge never answers within the deadline", async () => {
    vi.useFakeTimers();
    try {
      const cancelGeneration = vi.fn(async () => ({ cancelled: true }));
      stubPlugin({ generateChatReply: () => new Promise(() => undefined), cancelGeneration });
      const pending = generateAppleIntelligenceChatReply({ prompt: "hi" });
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(pending).resolves.toBeNull();
      expect(cancelGeneration).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
