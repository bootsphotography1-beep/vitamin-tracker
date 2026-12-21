import { describe, expect, it } from "vitest";
import { NoUsableRouteError } from "../src/photoLog";
import { UnreadableLabelError, runLabelScan } from "../src/labelScan";
import type { JsonRequest, JsonResult } from "../src/providers";
import type { ModelRoute } from "../src/shared/policy";
import {
  LABEL_CATEGORIES,
  LABEL_REGIONS,
  LABEL_SCAN_JSON_SCHEMA,
  LABEL_SCAN_RESPONSE_SCHEMA,
  LABEL_SCAN_SYSTEM_PROMPT,
  labelScanUserPrompt,
  validateLabelJson,
  type LabelRegion,
  type LabelScanValidation,
} from "../src/shared/labelScan";

const WARNING_IMPOSSIBLE = "Some values looked wrong and were left out. Check them against the label.";
const WARNING_SERVING_WEIGHT = "Serving weight wasn’t printed. Check it before saving.";
const WARNING_FROM_DV = "Some amounts were worked out from % Daily Value. Check them before saving.";
const WARNING_MACRO_MISMATCH = "Calories don’t match the macros. Check them against the label.";

const base = {
  readable: true,
  name: "Protein Bar",
  brand: "Acme",
  category: "Snacks",
  serving_text: "1 bar (40 g)",
  serving_amount: 1,
  serving_unit: "bar",
  serving_metric_amount: 40,
  serving_metric_unit: "g",
  per_hundred_only: false,
  servings_per_container: 12,
  nutrients: [
    { key: "energy", amount: 180, unit: "kcal", dv_percent: -1 },
    { key: "protein", amount: 10, unit: "g", dv_percent: 20 },
    { key: "carbohydrates", amount: 20, unit: "g", dv_percent: -1 },
    { key: "totalFat", amount: 6, unit: "g", dv_percent: -1 },
  ],
  confidence: 0.9,
};

const validate = (overrides: Record<string, unknown> = {}): LabelScanValidation =>
  validateLabelJson(JSON.stringify({ ...base, ...overrides }));

const validateRegional = (overrides: Record<string, unknown>, fallbackRegion?: LabelRegion): LabelScanValidation =>
  validateLabelJson(JSON.stringify({ ...base, ...overrides }), fallbackRegion);

/** Unwraps a validation that must have succeeded, or fails the test with the reason. */
function ok(v: LabelScanValidation) {
  if (!v.ok) throw new Error(`expected ok, got ${v.reason}`);
  return v.reply;
}

describe("label scan schemas and prompts", () => {
  it("constrains the model reply with enums and property ordering on both providers", () => {
    expect(LABEL_SCAN_RESPONSE_SCHEMA.required).toEqual(LABEL_SCAN_JSON_SCHEMA.required);
    expect(LABEL_SCAN_RESPONSE_SCHEMA.propertyOrdering).toEqual(LABEL_SCAN_RESPONSE_SCHEMA.required);
    expect(LABEL_SCAN_RESPONSE_SCHEMA.properties.category.enum).toEqual([...LABEL_CATEGORIES]);
    expect(LABEL_SCAN_RESPONSE_SCHEMA.properties.region.enum).toEqual([...LABEL_REGIONS, ""]);
    expect(LABEL_SCAN_JSON_SCHEMA.properties.region.enum).toEqual([...LABEL_REGIONS, ""]);
    expect(LABEL_SCAN_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(LABEL_SCAN_JSON_SCHEMA.properties.nutrients.maxItems).toBe(45);
    expect(LABEL_SCAN_JSON_SCHEMA.properties.nutrients.items.additionalProperties).toBe(false);
    expect(LABEL_SCAN_RESPONSE_SCHEMA.properties.nutrients.items.properties.key.enum).toContain("salt");
    expect(LABEL_SCAN_RESPONSE_SCHEMA.properties.nutrients.items.properties.unit.enum).toContain("IU");
  });

  it("tells the model which image is which", () => {
    expect(labelScanUserPrompt(true)).toContain("image 2 is the front of the package");
    expect(labelScanUserPrompt(false)).toContain("no front-of-package photo");
  });

  it("describes regional evidence, bilingual rows and one-column transcription", () => {
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Valeurs nutritives");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Sucres");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Nutrition Information Panels");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Never mix values from different columns");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Printed evidence overrides any fallback region");
    expect(labelScanUserPrompt(false, "CA")).toContain("Fallback region: CA");
  });
});

describe("validateLabelJson", () => {
  it("converts a US label with printed amounts into Mike's units", () => {
    expect(validate()).toEqual({
      ok: true,
      reply: {
        name: "Protein Bar",
        brand: "Acme",
        category: "Snacks",
        serving: { text: "1 bar (40 g)", amount: 1, unit: "bar", metricAmount: 40, metricUnit: "g", perHundred: false },
        servingsPerContainer: 12,
        perServing: { energy: 180, protein: 10, carbohydrates: 20, totalFat: 6 },
        convertedFromDv: [],
        confidence: 0.9,
        warnings: [],
      },
    });
  });

  it("works a row printed only as % Daily Value out from the FDA daily values", () => {
    const reply = ok(validate({
      nutrients: [
        { key: "vitaminD", amount: -1, unit: "", dv_percent: 25 },
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "iron", amount: -1, unit: "", dv_percent: 10 },
      ],
    }));
    expect(reply.perServing).toEqual({ vitaminD: 5, energy: 200, iron: 1.8 });
    expect(reply.convertedFromDv).toEqual(["vitaminD", "iron"]);
    expect(reply.warnings).toContain(WARNING_FROM_DV);
  });

  it("converts kJ to kcal only when no kcal value was read", () => {
    const kjOnly = ok(validate({ nutrients: [{ key: "energy", amount: 800, unit: "kJ", dv_percent: -1 }, { key: "protein", amount: 10, unit: "g", dv_percent: -1 }] }));
    expect(kjOnly.perServing.energy).toBe(191); // 800 / 4.184
    const both = ok(validate({
      nutrients: [
        { key: "energy", amount: 800, unit: "kJ", dv_percent: -1 },
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(both.perServing.energy).toBe(200);
  });

  it("converts IU for vitamin D, A and E, and drops IU for anything else", () => {
    const reply = ok(validate({
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "vitaminD", amount: 400, unit: "IU", dv_percent: -1 },
        { key: "vitaminA", amount: 500, unit: "IU", dv_percent: -1 },
        { key: "vitaminE", amount: 30, unit: "IU", dv_percent: -1 },
        { key: "vitaminC", amount: 100, unit: "IU", dv_percent: -1 },
      ],
    }));
    expect(reply.perServing.vitaminD).toBe(10); // 400 / 40
    expect(reply.perServing.vitaminA).toBe(150); // 500 * 0.3
    expect(reply.perServing.vitaminE).toBe(20.1); // 30 * 0.67
    expect(reply.perServing.vitaminC).toBeUndefined();
    expect(reply.warnings).not.toContain(WARNING_IMPOSSIBLE);
  });

  it("turns EU salt into sodium only when no sodium value was read, and never returns salt", () => {
    const saltOnly = ok(validate({
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "salt", amount: 2, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(saltOnly.perServing.sodium).toBe(800);
    expect(saltOnly.perServing).not.toHaveProperty("salt");
    const withSodium = ok(validate({
      nutrients: [
        { key: "salt", amount: 2, unit: "g", dv_percent: -1 },
        { key: "sodium", amount: 500, unit: "mg", dv_percent: -1 },
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
      ],
    }));
    expect(withSodium.perServing.sodium).toBe(500);
  });

  it("treats -1 as not printed and keeps a printed 0", () => {
    const reply = ok(validate({
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: -1, unit: "g", dv_percent: -1 },
        { key: "transFat", amount: 0, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(reply.perServing.protein).toBeUndefined();
    expect(reply.perServing.transFat).toBe(0);
  });

  it("keeps the first duplicate key that yields a value", () => {
    const reply = ok(validate({
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "protein", amount: 20, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: -1, unit: "", dv_percent: -1 },
        { key: "carbohydrates", amount: 12, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(reply.perServing.protein).toBe(10);
    expect(reply.perServing.carbohydrates).toBe(12);
  });

  it("scales g, mg and mcg into Mike's unit and rounds to display precision", () => {
    const reply = ok(validate({
      nutrients: [
        { key: "energy", amount: 191.4, unit: "kcal", dv_percent: -1 },
        { key: "sodium", amount: 1, unit: "g", dv_percent: -1 },
        { key: "calcium", amount: 500000, unit: "mcg", dv_percent: -1 },
        { key: "vitaminC", amount: 0.06, unit: "g", dv_percent: -1 },
        { key: "vitaminD", amount: 0.05, unit: "mcg", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(reply.perServing.energy).toBe(191);
    expect(reply.perServing.sodium).toBe(1000);
    expect(reply.perServing.calcium).toBe(500);
    expect(reply.perServing.vitaminC).toBe(60);
    expect(reply.perServing.vitaminD).toBe(0.05); // tiny real value keeps 2 significant digits
  });

  it("drops impossible rows with one warning", () => {
    const tooManyCalories = ok(validate({
      nutrients: [
        { key: "energy", amount: 5000, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 20, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(tooManyCalories.perServing.energy).toBeUndefined();
    expect(tooManyCalories.warnings.filter((w) => w === WARNING_IMPOSSIBLE)).toHaveLength(1);

    const heavierThanServing = ok(validate({
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 50, unit: "g", dv_percent: -1 }, // serving is 40 g
        { key: "carbohydrates", amount: 20, unit: "g", dv_percent: -1 },
        { key: "totalFat", amount: 2000, unit: "g", dv_percent: -1 },
        { key: "fiber", amount: -5, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(heavierThanServing.perServing.protein).toBeUndefined();
    expect(heavierThanServing.perServing.totalFat).toBeUndefined();
    expect(heavierThanServing.perServing.fiber).toBeUndefined();
    expect(heavierThanServing.warnings.filter((w) => w === WARNING_IMPOSSIBLE)).toHaveLength(1);
  });

  it("warns when the calories do not match the 4/4/9 macro estimate", () => {
    const mismatch = ok(validate({
      nutrients: [
        { key: "energy", amount: 500, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 10, unit: "g", dv_percent: -1 },
        { key: "totalFat", amount: 10, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(mismatch.warnings).toContain(WARNING_MACRO_MISMATCH);
    expect(ok(validate()).warnings).not.toContain(WARNING_MACRO_MISMATCH);
  });

  it("matches the category case-insensitively and falls back to Other", () => {
    expect(ok(validate({ category: "snacks" })).category).toBe("Snacks");
    expect(ok(validate({ category: "BREAKFAST CEREAL" })).category).toBe("Breakfast cereal");
    expect(ok(validate({ category: "Space food" })).category).toBe("Other");
    expect(ok(validate({ category: "" })).category).toBe("Other");
  });

  it("cleans the name and brand and strips a brand prefix at a word boundary", () => {
    expect(ok(validate({ name: "Acme Protein Bar" })).name).toBe("Protein Bar");
    expect(ok(validate({ name: "Acme" })).name).toBe("Acme"); // nothing left after the brand
    expect(ok(validate({ name: "AcmeProtein Bar" })).name).toBe("AcmeProtein Bar"); // no word boundary
    expect(ok(validate({ name: "  Protein\u0007Bar  " })).name).toBe("Protein Bar");
    expect(ok(validate({ brand: "" })).brand).toBeNull();
    expect(ok(validate({ name: "x".repeat(200) })).name).toHaveLength(80);
    expect(ok(validate({ brand: "y".repeat(200) })).brand).toHaveLength(60);
  });

  it("clamps confidence and rounds servings per container", () => {
    expect(ok(validate({ confidence: 1.7 })).confidence).toBe(1);
    expect(ok(validate({ confidence: -0.5 })).confidence).toBe(0);
    expect(ok(validate({ confidence: 0.456 })).confidence).toBe(0.46);
    expect(ok(validate({ servings_per_container: 12.34 })).servingsPerContainer).toBe(12.3);
    expect(ok(validate({ servings_per_container: -1 })).servingsPerContainer).toBeNull();
  });

  it("warns when no serving weight is printed, unless the label is per 100 g/ml", () => {
    const noWeight = ok(validate({ serving_metric_amount: -1, serving_metric_unit: "" }));
    expect(noWeight.serving.metricAmount).toBeNull();
    expect(noWeight.serving.metricUnit).toBeNull();
    expect(noWeight.warnings).toContain(WARNING_SERVING_WEIGHT);

    const perHundred = ok(validate({ per_hundred_only: true, serving_metric_amount: -1, serving_metric_unit: "", serving_unit: "" }));
    expect(perHundred.serving).toMatchObject({ metricAmount: 100, metricUnit: "g", perHundred: true });
    expect(perHundred.warnings).not.toContain(WARNING_SERVING_WEIGHT);

    const perHundredMl = ok(validate({ per_hundred_only: true, serving_metric_amount: -1, serving_metric_unit: "", serving_unit: "ml" }));
    expect(perHundredMl.serving.metricUnit).toBe("ml");

    // The assumed 100 g serving still bounds gram nutrients.
    const tooHeavy = ok(validate({
      per_hundred_only: true,
      serving_metric_amount: -1,
      serving_metric_unit: "",
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 120, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 20, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(tooHeavy.perServing.protein).toBeUndefined();
    expect(tooHeavy.warnings).toContain(WARNING_IMPOSSIBLE);
  });

  it("tolerates a json fence and rejects prose, non-objects and bad shapes", () => {
    expect(validateLabelJson(`\`\`\`json\n${JSON.stringify(base)}\n\`\`\``).ok).toBe(true);
    expect(validateLabelJson("Here is your label!")).toEqual({ ok: false, reason: "not_json" });
    expect(validateLabelJson("[1, 2]")).toEqual({ ok: false, reason: "not_object" });
    expect(validateLabelJson("42")).toEqual({ ok: false, reason: "not_object" });
    expect(validate({ readable: "yes" })).toEqual({ ok: false, reason: "bad_shape" });
    expect(validate({ nutrients: {} })).toEqual({ ok: false, reason: "bad_shape" });
    expect(validate({ serving_amount: "1" })).toEqual({ ok: false, reason: "bad_shape" });
    expect(validate({ name: 42 })).toEqual({ ok: false, reason: "bad_shape" });
    expect(validate({ region: "UK" })).toEqual({ ok: false, reason: "bad_shape" });
    expect(validate({ region: 42 })).toEqual({ ok: false, reason: "bad_shape" });
  });

  it("answers unreadable when no panel is legible", () => {
    expect(validate({ readable: false })).toEqual({ ok: false, reason: "unreadable" });
  });

  it("answers empty when there is no energy and fewer than 2 nutrients", () => {
    expect(validate({ nutrients: [] })).toEqual({ ok: false, reason: "empty" });
    expect(validate({ nutrients: [{ key: "protein", amount: 10, unit: "g", dv_percent: -1 }] })).toEqual({ ok: false, reason: "empty" });
    // Energy alone is enough; two non-energy nutrients are too.
    expect(validate({ nutrients: [{ key: "energy", amount: 200, unit: "kcal", dv_percent: -1 }] }).ok).toBe(true);
    expect(validate({
      nutrients: [
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 20, unit: "g", dv_percent: -1 },
      ],
    }).ok).toBe(true);
  });
});

describe("regional label scans", () => {
  it("uses printed EU evidence over the fallback and converts dual energy, salt and available carbs", () => {
    const reply = ok(validateRegional({
      region: "EU",
      nutrients: [
        { key: "energy", amount: 800, unit: "kJ", dv_percent: -1 },
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 10, unit: "g", dv_percent: -1 },
        { key: "fiber", amount: 2, unit: "g", dv_percent: -1 },
        { key: "totalFat", amount: 10, unit: "g", dv_percent: -1 },
        { key: "salt", amount: 0.5, unit: "g", dv_percent: -1 },
      ],
    }, "US"));
    expect(reply.region).toBe("EU");
    expect(reply.perServing).toMatchObject({ energy: 200, carbohydrates: 12, fiber: 2, sodium: 200 });
    expect(reply.perServing).not.toHaveProperty("salt");
  });

  it("uses an AU fallback for an inconclusive NIP and does not apply FDA %DV", () => {
    const reply = ok(validateRegional({
      region: "",
      nutrients: [
        { key: "energy", amount: 840, unit: "kJ", dv_percent: -1 },
        { key: "carbohydrates", amount: 8, unit: "g", dv_percent: -1 },
        { key: "fiber", amount: 3, unit: "g", dv_percent: -1 },
        { key: "sodium", amount: 50, unit: "mg", dv_percent: -1 },
        { key: "vitaminD", amount: -1, unit: "", dv_percent: 25 },
      ],
    }, "AU"));
    expect(reply.region).toBe("AU");
    expect(reply.perServing).toMatchObject({ energy: 201, carbohydrates: 11, fiber: 3, sodium: 50 });
    expect(reply.perServing.vitaminD).toBeUndefined();
    expect(reply.convertedFromDv).toEqual([]);
  });

  it("keeps Canadian sugars and zero while avoiding FDA, EU fiber and salt assumptions", () => {
    const reply = ok(validateRegional({
      region: "CA",
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 10, unit: "g", dv_percent: -1 },
        { key: "fiber", amount: 2, unit: "g", dv_percent: -1 },
        { key: "totalFat", amount: 6, unit: "g", dv_percent: -1 },
        { key: "sugar", amount: 0, unit: "g", dv_percent: -1 },
        { key: "salt", amount: 1, unit: "g", dv_percent: -1 },
        { key: "vitaminD", amount: -1, unit: "", dv_percent: 25 },
      ],
    }));
    expect(reply.region).toBe("CA");
    expect(reply.perServing).toMatchObject({ carbohydrates: 10, fiber: 2, sugar: 0 });
    expect(reply.perServing.sodium).toBeUndefined();
    expect(reply.perServing.vitaminD).toBeUndefined();
    expect(reply.convertedFromDv).toEqual([]);
  });

  it("adds known EU/AU fiber once and preserves zero and absence", () => {
    const zero = ok(validateRegional({
      region: "EU",
      nutrients: [
        { key: "energy", amount: 100, unit: "kcal", dv_percent: -1 },
        { key: "carbohydrates", amount: 0, unit: "g", dv_percent: -1 },
        { key: "fiber", amount: 0, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(zero.perServing).toMatchObject({ carbohydrates: 0, fiber: 0 });

    const noCarbs = ok(validateRegional({
      region: "AU",
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "fiber", amount: 2, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(noCarbs.perServing.carbohydrates).toBeUndefined();
    expect(noCarbs.perServing.fiber).toBe(2);

    const noFiber = ok(validateRegional({
      region: "EU",
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 10, unit: "g", dv_percent: -1 },
      ],
    }));
    expect(noFiber.perServing.carbohydrates).toBe(10);
    expect(noFiber.perServing.fiber).toBeUndefined();
  });

  it("allows printed US evidence to override a non-US fallback for FDA %DV", () => {
    const reply = ok(validateRegional({
      region: "US",
      nutrients: [
        { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
        { key: "vitaminD", amount: -1, unit: "", dv_percent: 25 },
        { key: "carbohydrates", amount: 10, unit: "g", dv_percent: -1 },
        { key: "fiber", amount: 2, unit: "g", dv_percent: -1 },
      ],
    }, "EU"));
    expect(reply.region).toBe("US");
    expect(reply.perServing.vitaminD).toBe(5);
    expect(reply.perServing.carbohydrates).toBe(10);
    expect(reply.convertedFromDv).toEqual(["vitaminD"]);
  });
});

/* ------------------------------ runLabelScan ------------------------------ */

const PRIMARY: ModelRoute = { provider: "gemini", model: "gemini-2.5-flash-lite" };

const input = { label: { mime: "image/jpeg", base64: "bGFiZWw=" }, front: { mime: "image/jpeg", base64: "ZnJvbnQ=" } };

const labelReply = (overrides: Record<string, unknown> = {}) => JSON.stringify({ ...base, ...overrides });

function harness(
  handler: (route: ModelRoute, request: JsonRequest) => Promise<JsonResult> | JsonResult,
  usable: (route: ModelRoute) => boolean = () => true,
) {
  const calls: Array<{ route: ModelRoute; request: JsonRequest }> = [];
  const deps = {
    callModel: async (route: ModelRoute, request: JsonRequest): Promise<JsonResult> => {
      calls.push({ route, request });
      return handler(route, request);
    },
    routeUsable: usable,
  };
  return { calls, deps };
}

const resultFor = (route: ModelRoute, text: string): JsonResult => ({
  text,
  usage: { inputTokens: 100, outputTokens: 50 },
  model: route.model,
  provider: route.provider as "gemini" | "workers-ai",
  ms: 10,
});

describe("runLabelScan", () => {
  it("sends both images label-first at high resolution with a fixed low temperature", async () => {
    const { calls, deps } = harness((route) => resultFor(route, labelReply()));
    const out = await runLabelScan(input, { primary: PRIMARY }, deps);
    expect(calls).toHaveLength(1); // confident reply with energy: no escalation
    expect(calls[0].request.images).toEqual([input.label, input.front]);
    expect(calls[0].request.resolution).toBe("high");
    expect(calls[0].request.maxOutputTokens).toBe(1200);
    expect(calls[0].request.temperature).toBe(0);
    expect(calls[0].request.text).toContain("image 2 is the front of the package");
    expect(out.escalated).toBe(false);
    expect(out.model).toBe(PRIMARY.model);

    const noFront = await runLabelScan({ label: input.label }, { primary: PRIMARY }, deps);
    expect(noFront.reply.name).toBe("Protein Bar");
    expect(calls[1].request.images).toEqual([input.label]);
    expect(calls[1].request.text).toContain("no front-of-package photo");
  });

  it("passes the fallback region through the pipeline while printed evidence wins", async () => {
    const regionalReply = labelReply({
      region: "EU",
      nutrients: [...base.nutrients, { key: "fiber", amount: 2, unit: "g", dv_percent: -1 }],
    });
    const { calls, deps } = harness((route) => resultFor(route, regionalReply));
    const out = await runLabelScan({ ...input, region: "US" }, { primary: PRIMARY }, deps);
    expect(calls[0].request.text).toContain("Fallback region: US");
    expect(out.reply.region).toBe("EU");
    expect(out.reply.perServing.carbohydrates).toBe(22);
  });

  it("keeps a low-confidence reading without a second model call", async () => {
    const { calls, deps } = harness((route) => resultFor(route, labelReply({ confidence: 0.5 })));
    const out = await runLabelScan(input, { primary: PRIMARY }, deps);
    expect(calls).toHaveLength(1);
    expect(out.reply.confidence).toBe(0.5);
    expect(out.escalated).toBe(false);
  });

  it("returns a partial reading when the energy row is missing", async () => {
    const noEnergy = labelReply({
      nutrients: [
        { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        { key: "carbohydrates", amount: 20, unit: "g", dv_percent: -1 },
      ],
    });
    const { calls, deps } = harness((route) => resultFor(route, noEnergy));
    const out = await runLabelScan(input, { primary: PRIMARY }, deps);
    expect(calls).toHaveLength(1);
    expect(out.reply.perServing.energy).toBeUndefined();
    expect(out.model).toBe(PRIMARY.model);
    expect(out.escalated).toBe(false);
  });

  it("throws UnreadableLabelError with the attempts when no route reads the label", async () => {
    const { deps } = harness((route) => resultFor(route, "not json at all"));
    const error = await runLabelScan(input, { primary: PRIMARY }, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnreadableLabelError);
    expect((error as UnreadableLabelError).attempts).toHaveLength(1);
  });

  it("throws NoUsableRouteError when no route passes the policy", async () => {
    const { calls, deps } = harness((route) => resultFor(route, labelReply()), () => false);
    await expect(runLabelScan(input, { primary: PRIMARY }, deps))
      .rejects.toBeInstanceOf(NoUsableRouteError);
    expect(calls).toHaveLength(0);
  });
});
