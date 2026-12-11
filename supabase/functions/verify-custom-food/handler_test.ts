import { handleVerifyCustomFood, type QuotaResult, type VerifyDb, type VerificationRow } from "./handler.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertEquals<T>(actual: T, expected: T, message?: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message ?? "Mismatch"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function makeFakeDb(options?: { quota?: QuotaResult; providers?: string[] }) {
  const rows = new Map<string, VerificationRow>();
  const published: Array<Record<string, unknown>> = [];
  const counters = new Map<string, number>();

  const db: VerifyDb = {
    async getVerification(ownerId, clientEntryId) {
      return rows.get(`${ownerId}:${clientEntryId}`) ?? null;
    },
    async upsertVerification(row) {
      rows.set(`${row.owner_id}:${row.client_entry_id}`, { ...row });
    },
    async checkQuota() {
      return options?.quota ?? "ok";
    },
    async getSettingsProviders() {
      return options?.providers ?? ["usda", "off"];
    },
    async findExistingSharedFood() {
      return null;
    },
    async publishVerifiedFood(payload) {
      published.push(payload);
      return `shared-${published.length}`;
    },
    async bumpCounter(day, outcome) {
      const key = `${day}:${outcome}`;
      counters.set(key, (counters.get(key) ?? 0) + 1);
    },
  };

  return { db, rows, published, counters };
}

function makeRequest(body: unknown, token = "valid-jwt"): Request {
  return new Request("https://example.supabase.co/functions/v1/verify-custom-food", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
}

const VALID_BODY = {
  clientEntryId: "custom-1",
  submitted: {
    name: "Greek Plain Nonfat Yogurt",
    brand: "Chobani",
    gtinUpc: "0012345678905",
    servingGrams: 170,
    servingLabel: "1 container",
    perServing: { energy: 100, protein: 17, carbohydrates: 6, totalFat: 0 },
  },
};

const USDA_MATCH_RESPONSE = {
  foods: [
    {
      fdcId: 9999991,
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
};

Deno.test("happy path publishes verified shared food", async () => {
  const { db, published, rows } = makeFakeDb();
  const logs: Array<Record<string, unknown>> = [];
  const response = await handleVerifyCustomFood(makeRequest(VALID_BODY), {
    env: { USDA_API_KEY: "test-key", FOOD_VERIFY_PROVIDERS: "usda,off" },
    db,
    lookupUser: async () => "user-1",
    catalogIds: new Set(),
    log: (fields) => logs.push(fields),
    providerOptions: {
      cache: new Map(),
      sleep: async () => {},
      fetchImpl: async (url) => {
        if (String(url).includes("api.nal.usda.gov")) {
          return new Response(JSON.stringify(USDA_MATCH_RESPONSE), { status: 200 });
        }
        return new Response(JSON.stringify({ status: 0 }), { status: 200 });
      },
    },
  });
  assertEquals(response.status, 200);
  assertEquals(await response.json(), { status: "verified", reason: "matched" });
  assertEquals(published.length, 1);
  assertEquals(rows.get("user-1:custom-1")?.shared_food_id, "shared-1");
  assert(!JSON.stringify(logs).includes("Chobani"), "logs must not contain food brand");
  assert(!JSON.stringify(logs).includes("user-1"), "logs must not contain user id");
});

Deno.test("local_only sets recheck schedule when no candidate matches", async () => {
  const { db, published, rows } = makeFakeDb();
  const response = await handleVerifyCustomFood(makeRequest(VALID_BODY), {
    env: { USDA_API_KEY: "test-key", FOOD_VERIFY_PROVIDERS: "usda" },
    db,
    lookupUser: async () => "user-1",
    catalogIds: new Set(),
    log: () => {},
    providerOptions: {
      cache: new Map(),
      sleep: async () => {},
      fetchImpl: async () => new Response(JSON.stringify({ foods: [] }), { status: 200 }),
    },
  });
  assertEquals(response.status, 200);
  assertEquals(await response.json(), { status: "local_only", reason: "no_candidate" });
  assertEquals(published.length, 0);
  assert(rows.get("user-1:custom-1")?.next_check_at !== null, "local_only should schedule recheck");
});

Deno.test("quota limited returns 429 error_retry", async () => {
  const { db } = makeFakeDb({ quota: "rate_limited_minute" });
  const response = await handleVerifyCustomFood(makeRequest(VALID_BODY), {
    env: { USDA_API_KEY: "test-key" },
    db,
    lookupUser: async () => "user-1",
    log: () => {},
  });
  assertEquals(response.status, 429);
  assertEquals(await response.json(), { status: "error_retry", reason: "rate_limited_minute" });
});

Deno.test("disabled kill switch returns 503", async () => {
  const { db } = makeFakeDb({ quota: "disabled" });
  const response = await handleVerifyCustomFood(makeRequest(VALID_BODY), {
    env: { USDA_API_KEY: "test-key" },
    db,
    lookupUser: async () => "user-1",
    log: () => {},
  });
  assertEquals(response.status, 503);
  assertEquals(await response.json(), { status: "error_retry", reason: "disabled" });
});

Deno.test("quickMacro is rejected with 422 not_eligible", async () => {
  const { db } = makeFakeDb();
  const response = await handleVerifyCustomFood(
    makeRequest({ ...VALID_BODY, quickMacro: true }),
    {
      env: { USDA_API_KEY: "test-key" },
      db,
      lookupUser: async () => "user-1",
      log: () => {},
    },
  );
  assertEquals(response.status, 422);
  assertEquals(await response.json(), { status: "not_eligible", reason: "not_eligible" });
});

Deno.test("idempotent replay returns stored status without calling providers", async () => {
  const { db } = makeFakeDb();
  let fetchCalls = 0;
  const deps = {
    env: { USDA_API_KEY: "test-key", FOOD_VERIFY_PROVIDERS: "usda" },
    db,
    lookupUser: async () => "user-1",
    catalogIds: new Set<string>(),
    log: () => {},
    providerOptions: {
      cache: new Map(),
      sleep: async () => {},
      fetchImpl: async () => {
        fetchCalls++;
        return new Response(JSON.stringify(USDA_MATCH_RESPONSE), { status: 200 });
      },
    },
  };

  const first = await handleVerifyCustomFood(makeRequest(VALID_BODY), deps);
  assertEquals(first.status, 200);
  assertEquals(fetchCalls, 1);

  const second = await handleVerifyCustomFood(makeRequest(VALID_BODY), deps);
  assertEquals(second.status, 200);
  assertEquals(await second.json(), { status: "verified", reason: "matched" });
  assertEquals(fetchCalls, 1);
});

Deno.test("typed food with shareOptOut is rejected with 422 share_opt_out", async () => {
  const { db } = makeFakeDb();
  const typedBody = {
    clientEntryId: "typed-1",
    shareOptOut: true,
    submitted: {
      name: "Homemade Oats",
      servingGrams: 50,
      servingLabel: "1 bowl",
      perServing: { energy: 190, protein: 6, carbohydrates: 34, totalFat: 3 },
    },
  };
  const response = await handleVerifyCustomFood(makeRequest(typedBody), {
    env: { USDA_API_KEY: "test-key" },
    db,
    lookupUser: async () => "user-1",
    log: () => {},
  });
  assertEquals(response.status, 422);
  assertEquals(await response.json(), { status: "not_eligible", reason: "share_opt_out" });
});

Deno.test("barcode food ignores shareOptOut by default, but honors it when FOOD_VERIFY_BARCODE_REQUIRES_CONSENT=true", async () => {
  const { db } = makeFakeDb();
  const barcodeOptOut = { ...VALID_BODY, shareOptOut: true };

  const allowed = await handleVerifyCustomFood(makeRequest(barcodeOptOut), {
    env: { USDA_API_KEY: "test-key", FOOD_VERIFY_PROVIDERS: "usda" },
    db,
    lookupUser: async () => "user-1",
    catalogIds: new Set(),
    log: () => {},
    providerOptions: {
      cache: new Map(),
      sleep: async () => {},
      fetchImpl: async () => new Response(JSON.stringify(USDA_MATCH_RESPONSE), { status: 200 }),
    },
  });
  assertEquals(allowed.status, 200);

  const rejected = await handleVerifyCustomFood(makeRequest(barcodeOptOut), {
    env: { USDA_API_KEY: "test-key", FOOD_VERIFY_BARCODE_REQUIRES_CONSENT: "true" },
    db,
    lookupUser: async () => "user-1",
    log: () => {},
  });
  assertEquals(rejected.status, 422);
  assertEquals(await rejected.json(), { status: "not_eligible", reason: "share_opt_out" });
});

Deno.test("provider list usda-only never calls Open Food Facts", async () => {
  const { db } = makeFakeDb({ providers: ["usda", "off"] });
  const urls: string[] = [];
  const response = await handleVerifyCustomFood(makeRequest(VALID_BODY), {
    env: { USDA_API_KEY: "test-key", FOOD_VERIFY_PROVIDERS: "usda" },
    db,
    lookupUser: async () => "user-1",
    catalogIds: new Set(),
    log: () => {},
    providerOptions: {
      cache: new Map(),
      sleep: async () => {},
      fetchImpl: async (url) => {
        urls.push(String(url));
        return new Response(JSON.stringify(USDA_MATCH_RESPONSE), { status: 200 });
      },
    },
  });
  assertEquals(response.status, 200);
  assertEquals(urls.length, 1);
  assert(!urls.some((u) => u.includes("openfoodfacts")), "OFF must not be called when FOOD_VERIFY_PROVIDERS=usda");
});
