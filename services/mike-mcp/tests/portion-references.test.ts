import { describe, expect, it } from "vitest";
import { referenceImage, referenceLegend, weighedPortions } from "../../../references/food-portions/visualReferences";
import { portionGuidance, portionSources, portionWeightReferences } from "../../../references/food-portions/portionWeightReferences";
import { FOUNDATION_BLOB, SR_LEGACY_BLOB } from "../src/app";
import { decodeUsdaRecord } from "../src/catalog/decode";
import { getFoodById } from "../src/catalogue";
import { harness } from "./support/harness";
import guide from "../docs/agent-instructions.md?raw";

describe("static portion references", () => {
  it("keeps all 24 capture targets tied to actual USDA servings", () => {
    expect(new Set(portionWeightReferences.map(r => r.catalogue_id)).size).toBe(24);
    for (const { catalogue_id, food, measure, grams } of portionWeightReferences) {
      // Curated catalogue entries can show a different measure for the same FDC ID.
      expect(getFoodById(catalogue_id)?.id).toBe(catalogue_id);
      const prefix = catalogue_id.slice(5) + "|";
      const foundation = FOUNDATION_BLOB.includes(prefix);
      const blob = foundation ? FOUNDATION_BLOB : SR_LEGACY_BLOB;
      const start = blob.indexOf(prefix);
      expect(start, food).toBeGreaterThanOrEqual(0);
      const record = decodeUsdaRecord(blob, start, foundation ? "foundation" : "sr-legacy");
      expect(record.servings.map(s => s.grams), food).toContain(grams);
      expect(portionGuidance).toContain(`${food} ${measure}=${grams}g`);
    }
  });

  it("exposes the shared text and citations with one calibration sheet and no diary lookups", async () => {
    const h = await harness();
    const name = "get_portion_references";
    const prompt = await h.client.getPrompt({ name: "log_food_photo" });
    for (const text of [guide, h.client.getInstructions(), JSON.stringify(prompt.messages)]) {
      expect(text).toContain(name);
      expect(text).toContain("Ask before logging");
    }
    const result = await h.client.callTool({ name, arguments: {} });
    expect(result.content).toEqual([
      expect.objectContaining({ type: "text" }),
      { type: "image", mimeType: "image/jpeg", data: referenceImage.base64 },
    ]);
    expect(JSON.parse((result.content as { text: string }[])[0].text)).toEqual({ guidance: portionGuidance, legend: referenceLegend, weighed_portions: weighedPortions, sources: portionSources });
    expect(portionSources.filter(s => "citationOnly" in s)).toHaveLength(5);
    expect(h.mock.requests).toHaveLength(0);
  });

  it("shares public examples with write-only agents and honors the read limit", async () => {
    const writer = await harness({ scopes: ["diary:write"] });
    expect((await writer.call("get_portion_references")).data.weighed_portions).toEqual(weighedPortions);
    expect(writer.mock.requests).toHaveLength(0);
    const limited = await harness({ readLimit: 0 });
    expect((await limited.call("get_portion_references")).data.error).toBe("rate_limited");
  });
});
