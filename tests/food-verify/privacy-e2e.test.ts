import { describe, expect, it } from "vitest";
import { buildVerificationPayload } from "../../src/lib/foodVerification/outbox";
import type { CustomFood } from "../../src/lib/storage";
import { handleVerifyCustomFood, type VerifyDb, type VerificationRow } from "../../supabase/functions/verify-custom-food/handler.ts";

describe("food verification privacy and e2e", () => {
  it("runs client payload -> handler -> publish with zero user-derived fields, clean provider requests, and clean logs", async () => {
    const userFood: CustomFood = {
      id: "client-entry-secret-999",
      name: "Mom's Secret Morning Yogurt",
      brand: "Mom's Kitchen",
      gtinUpc: "0012345678905",
      servingGrams: 170,
      servingLabel: "Mom's blue bowl",
      perServing: {
        energy: 100,
        protein: 17,
        carbohydrates: 6,
        totalFat: 0,
      },
    };

    const clientPayload = buildVerificationPayload(userFood);
    const jwt = "eyJhbGciOiJIUzI1NiJ9.secret-user-jwt-payload.sig";
    const ownerId = "00000000-0000-0000-0000-000000000777";

    const rows = new Map<string, VerificationRow>();
    const publishedPayloads: Array<Record<string, unknown>> = [];
    const outboundRequests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const logs: Array<Record<string, unknown>> = [];

    const db: VerifyDb = {
      async getVerification(owner, entryId) {
        return rows.get(`${owner}:${entryId}`) ?? null;
      },
      async upsertVerification(row) {
        rows.set(`${row.owner_id}:${row.client_entry_id}`, { ...row });
      },
      async checkQuota() {
        return "ok";
      },
      async getSettingsProviders() {
        return ["usda", "off"];
      },
      async findExistingSharedFood() {
        return null;
      },
      async publishVerifiedFood(payload) {
        publishedPayloads.push(payload as unknown as Record<string, unknown>);
        return "shared-uuid-1";
      },
      async bumpCounter() {},
    };

    const request = new Request("https://example.supabase.co/functions/v1/verify-custom-food", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify(clientPayload),
    });

    const response = await handleVerifyCustomFood(request, {
      env: { USDA_API_KEY: "test-usda-secret-key", FOOD_VERIFY_PROVIDERS: "usda,off" },
      db,
      lookupUser: async (token) => (token === jwt ? ownerId : null),
      catalogIds: new Set(),
      log: (fields) => logs.push(fields),
      providerOptions: {
        cache: new Map(),
        sleep: async () => {},
        fetchImpl: async (url, init) => {
          const headers: Record<string, string> = {};
          new Headers(init?.headers).forEach((v, k) => {
            headers[k.toLowerCase()] = v;
          });
          outboundRequests.push({
            url: String(url),
            headers,
            body: typeof init?.body === "string" ? init.body : "",
          });

          if (String(url).includes("api.nal.usda.gov")) {
            return new Response(
              JSON.stringify({
                foods: [
                  {
                    fdcId: 8888881,
                    description: "GREEK PLAIN NONFAT YOGURT",
                    dataType: "Branded",
                    gtinUpc: "0012345678905",
                    brandName: "Chobani",
                    servingSize: 170,
                    servingSizeUnit: "g",
                    householdServingFullText: "1 container",
                    foodNutrients: [
                      { nutrientNumber: "208", unitName: "KCAL", value: 59 },
                      { nutrientNumber: "203", unitName: "G", value: 10 },
                      { nutrientNumber: "204", unitName: "G", value: 0 },
                      { nutrientNumber: "205", unitName: "G", value: 3.6 },
                    ],
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }

          return new Response(JSON.stringify({ status: 0 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "verified", reason: "matched" });
    expect(publishedPayloads).toHaveLength(1);

    // 1. Published shared row contains ONLY source-derived values, never user-typed fields.
    const publishedJson = JSON.stringify(publishedPayloads[0]);
    expect(publishedJson).not.toContain("Mom's Secret Morning Yogurt");
    expect(publishedJson).not.toContain("Mom's Kitchen");
    expect(publishedJson).not.toContain("Mom's blue bowl");
    expect(publishedJson).not.toContain(ownerId);
    expect(publishedJson).not.toContain(userFood.id);
    expect(publishedPayloads[0].name).toBe("GREEK PLAIN NONFAT YOGURT");
    expect(publishedPayloads[0].brand).toBe("Chobani");
    expect(publishedPayloads[0].serving_label).toBe("1 container");

    // 2. Outbound provider requests contain ONLY query terms/GTIN (no user id, JWT, or clientEntryId).
    expect(outboundRequests.length).toBeGreaterThan(0);
    for (const req of outboundRequests) {
      const serialized = JSON.stringify(req);
      expect(serialized).not.toContain(ownerId);
      expect(serialized).not.toContain(jwt);
      expect(serialized).not.toContain(userFood.id);
      expect(req.url).not.toContain("test-usda-secret-key");
    }

    // 3. Logs contain NO food name, brand, GTIN, or user id.
    const logsJson = JSON.stringify(logs);
    expect(logsJson).not.toContain("Mom's Secret Morning Yogurt");
    expect(logsJson).not.toContain("GREEK PLAIN NONFAT YOGURT");
    expect(logsJson).not.toContain("Chobani");
    expect(logsJson).not.toContain("0012345678905");
    expect(logsJson).not.toContain(ownerId);
    expect(logsJson).not.toContain(userFood.id);
  });
});
