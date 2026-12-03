import { beforeEach, describe, expect, it, vi } from "vitest";
import { FOODS } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";
import { fetchJson } from "../src/lib/mikeRecipeAssistant";
import {
  implausibleAmount,
  parseAndResolveVoiceLog,
  parseFoodLogLocally,
  resolveVoiceFoodItems,
  type VoiceLogParseItem,
} from "../src/lib/voiceFoodLog";
import { resolveNoteFoodLine } from "../src/lib/mikeNotes";

// The cloud parser is only reached when a route is configured; the default
// mock returns nothing so the local parser handles every line.
vi.mock("../src/lib/mikeRecipeAssistant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mikeRecipeAssistant")>();
  return {
    ...actual,
    cloudRoute: () => ({ url: "https://example.test/mike-chat", headers: {} }),
    fetchJson: vi.fn(async () => null),
  };
});

/** A food whose only serving is 100 g: the shape that turned 76 eggs into 7600 g. */
const hundredGramServing: Food = {
  id: "test-egg-100g-serving",
  name: "Egg, test serving",
  source: "usda",
  per100g: { energy: 143, protein: 12.6, totalFat: 9.5, carbohydrates: 0.7, fiber: 0 },
  servings: [{ label: "1 large egg (100 g)", grams: 100 }],
  tags: ["eggs"],
} as unknown as Food;

const offline = { offlineOnly: true } as const;
const NOW = new Date("2026-12-03T08:00:00");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("absurd amounts are asked about, not logged (table)", () => {
  // [line, expected plan intent]. "unclear" = the line is refused with a follow-up.
  const TABLE: Array<[string, "log_food" | "unclear"]> = [
    // normal amounts pass
    ["2 eggs", "log_food"],
    ["1.5 cups pasta", "log_food"],
    ["500 g chicken for meal prep", "log_food"],
    ["2 eggs and a banana for breakfast", "log_food"],
    ["24 eggs", "log_food"],
    ["1 cup of rice", "log_food"],
    ["2 slices of toast", "log_food"],
    ["3 tbsp olive oil", "log_food"],
    ["a bowl of oatmeal", "log_food"],
    ["150g chicken and 200g rice", "log_food"],
    ["2 protein bars", "log_food"],
    ["a banana", "log_food"],
    // absurd amounts are refused
    ["100 eggs", "unclear"],
    ["76 eggs", "unclear"],
    ["25 eggs", "unclear"],
    ["30 bananas", "unclear"],
    ["26 slices of toast", "unclear"],
    ["40 protein bars", "unclear"],
    ["3000 g of rice", "unclear"],
    ["3000 ml of water", "unclear"],
    ["2 eggs and 80 eggs", "unclear"],
  ];

  it.each(TABLE)("%s -> %s", async (line, expected) => {
    const plan = await parseAndResolveVoiceLog(line, { ...offline, now: NOW });
    expect(plan.intent).toBe(expected);
    if (expected === "unclear") {
      expect(plan.items).toEqual([]);
      expect(plan.reply.length).toBeGreaterThan(0);
    }
  });

  it("echoes the amount in the follow-up", async () => {
    const plan = await parseAndResolveVoiceLog("76 eggs", { ...offline, now: NOW });
    expect(plan.intent).toBe("unclear");
    expect(plan.reply).toBe("76 eggs is about 3.8 kg. How many did you have?");
  });

  it("asks how much for a weight or volume that is too large", async () => {
    const plan = await parseAndResolveVoiceLog("3000 g of rice", { ...offline, now: NOW });
    expect(plan.reply).toBe("3000 g of rice is about 3 kg. How much did you have?");
  });

  it("a resolved item above 3,000 kcal is refused even when the grams are under 2.5 kg", async () => {
    const oil: Food = {
      id: "test-oil",
      name: "Olive oil",
      source: "usda",
      per100g: { energy: 884, protein: 0, totalFat: 100, carbohydrates: 0, fiber: 0 },
      servings: [],
      tags: [],
    } as unknown as Food;
    const plan = await parseAndResolveVoiceLog("2000 g of olive oil", {
      ...offline,
      now: NOW,
      catalogFoods: [oil],
    });
    expect(plan.intent).toBe("unclear");
    expect(plan.reply).toMatch(/comes to about 17,700 kcal\. How much did you have\?$/);
  });

  it("refuses a whole line when one item is absurd", async () => {
    const plan = await parseAndResolveVoiceLog("2 eggs and 80 eggs", { ...offline, now: NOW });
    expect(plan.intent).toBe("unclear");
    expect(plan.items).toEqual([]);
  });

  it("the notes page routes an absurd line to a follow-up with nothing logged", async () => {
    const result = await resolveNoteFoodLine("76 eggs", { ...offline, now: NOW, catalogFoods: FOODS });
    expect(result.kind).toBe("unclear");
    if (result.kind === "unclear") expect(result.followUp).toBe("76 eggs is about 3.8 kg. How many did you have?");
  });

  it("the implausible check applies to a cloud parse too", async () => {
    vi.mocked(fetchJson).mockResolvedValueOnce({
      intent: "log_food",
      mealSlot: "breakfast",
      reply: "Got it",
      items: [
        {
          spoken: "76 eggs",
          query: "eggs",
          quantity: 76,
          unit: "large egg",
          estimatedGrams: 3800,
          confidence: 0.9,
        },
      ],
    } as never);
    const plan = await parseAndResolveVoiceLog("I had 76 eggs", { now: NOW, catalogFoods: FOODS });
    expect(plan.intent).toBe("unclear");
    expect(plan.reply).toBe("76 eggs is about 3.8 kg. How many did you have?");
    expect(plan.items).toEqual([]);
  });
});

describe("resolved grams follow the parsed portion", () => {
  it("2 eggs is about 100 g, not a count times a serving", async () => {
    const plan = await parseAndResolveVoiceLog("2 eggs", { ...offline, now: NOW, catalogFoods: FOODS });
    expect(plan.intent).toBe("log_food");
    const [item] = plan.items;
    expect(item.grams).toBeGreaterThanOrEqual(90);
    expect(item.grams).toBeLessThanOrEqual(110);
  });

  it("does not multiply a count by a 100 g serving (the 7600 g bug)", async () => {
    // 76 eggs estimated at 3,800 g must stay 3,800 g; the 100 g serving gives 7,600 g.
    const parsed: VoiceLogParseItem = {
      spoken: "76 eggs",
      query: "egg",
      quantity: 76,
      unit: "large egg",
      estimatedGrams: 3800,
      confidence: 0.72,
    };
    const [item] = await resolveVoiceFoodItems([parsed], { ...offline, catalogFoods: [hundredGramServing] });
    expect(item.checked).toBe(true);
    expect(item.grams).toBe(3800);
    expect(item.grams).not.toBe(7600);
  });

  it("a small count still follows the parsed grams when a 100 g serving matches", async () => {
    const parsed: VoiceLogParseItem = {
      spoken: "2 eggs",
      query: "egg",
      quantity: 2,
      unit: "large egg",
      estimatedGrams: 100,
      confidence: 0.72,
    };
    const [item] = await resolveVoiceFoodItems([parsed], { ...offline, catalogFoods: [hundredGramServing] });
    expect(item.grams).toBe(100);
  });

  it("parsing keeps the true size of an absurd amount instead of capping it", () => {
    const [item] = parseFoodLogLocally("100 eggs", NOW).items;
    expect(item.quantity).toBe(100);
    expect(item.estimatedGrams).toBe(5000);
    const [big] = parseFoodLogLocally("76 eggs", NOW).items;
    expect(big.estimatedGrams).toBe(3800);
  });
});

describe("implausibleAmount", () => {
  const base = { query: "eggs", unit: "large egg" };
  it("flags counts above 24 and passes 24", () => {
    expect(implausibleAmount({ ...base, quantity: 24, grams: 1200 })).toBeNull();
    expect(implausibleAmount({ ...base, quantity: 25, grams: 1250 })?.reason).toBe("count");
  });
  it("flags more than 2,500 g and passes exactly 2,500", () => {
    expect(implausibleAmount({ query: "rice", unit: "g", quantity: 2500, grams: 2500 })).toBeNull();
    expect(implausibleAmount({ query: "rice", unit: "g", quantity: 2501, grams: 2501 })?.reason).toBe("grams");
  });
  it("flags more than 3,000 kcal for one item", () => {
    expect(implausibleAmount({ query: "oil", unit: "tbsp", quantity: 2, grams: 28, kcal: 3000 })).toBeNull();
    expect(implausibleAmount({ query: "oil", unit: "tbsp", quantity: 2, grams: 28, kcal: 3100 })?.reason).toBe("kcal");
  });
  it("uses the spoken words in the follow-up when they are short", () => {
    expect(implausibleAmount({ spoken: "100 eggs", ...base, quantity: 100, grams: 5000 })?.followUp).toBe(
      "100 eggs is about 5 kg. How many did you have?",
    );
  });
});

describe("normal amounts are untouched", () => {
  it.each([
    ["2 eggs", 2, "large egg", 100],
    ["1.5 cups pasta", 1.5, "cup", 360],
    ["500 g chicken for meal prep", 500, "g", 500],
  ])("%s keeps its quantity and grams", (line, quantity, unit, grams) => {
    const [item] = parseFoodLogLocally(line, NOW).items;
    expect(item.quantity).toBe(quantity);
    expect(item.unit).toBe(unit);
    expect(item.estimatedGrams).toBe(grams);
    expect(implausibleAmount(item)).toBeNull();
  });
});
