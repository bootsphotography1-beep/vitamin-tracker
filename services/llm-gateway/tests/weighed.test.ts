import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { DEFAULTS } from "../src/env";
import { runPhotoPipeline } from "../src/photoLog";
import { offlineGrounder } from "../bench/weighed/catalog";

it("uses the winning weighed prompt and schema before the call without a second meal image", async () => {
  const result = await runPhotoPipeline(
    { image: { mime: "image/jpeg", base64: "test" }, framed: true, mealSlot: "Lunch" },
    { primary: DEFAULTS.visionPrimary },
    {
      routeUsable: () => true,
      callModel: async (route, req) => {
        expect(req.images).toBeUndefined();
        expect(req.system).toContain("Before estimating grams");
        expect(req.system).toContain("chicken 167g, white rice 75g, scrambled eggs 112g, broccoli 112g");
        expect(req.system).toContain("raw spinach 30g");
        // Identical to the public benchmark, excluding the query image. Re-evaluate intentional changes.
        expect(createHash("sha256").update(JSON.stringify({ ...req, image: undefined })).digest("hex"))
          .toBe("035a7825f06ffc140cf978865991aed6974a00440ddbc61216ddf5f6442901f8");
        return { model: route.model, provider: "gemini", ms: 1, usage: { inputTokens: 1, outputTokens: 1 },
          text: JSON.stringify([{ name: "Spinach", preparation: "raw", count: 0, main: true, confidence: 0.95,
            portion_hint: "loose half cup", portion_uncertain: true, estimated_grams: 15, usda_query: "spinach raw" }]) };
      },
      ground: offlineGrounder(),
    },
  );
  expect(result.items[0]).toMatchObject({ estimated_grams: 15, portion_uncertain: true, confidence: 0.95,
    food: { id: "usda-168462" } });
  expect(result.totals.kcal).toBe(3);
});

it("uses the oatmeal household reference rather than an oatmeal cookie in the offline search", async () => {
  expect(await offlineGrounder()("oatmeal cooked in water")).toMatchObject({ id: "usda-173905", per100g: { kcal: 71 } });
});
