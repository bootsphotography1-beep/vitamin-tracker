import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOOD_VERIFY_STORAGE_KEY } from "../../src/lib/foodVerification/config";
import {
  buildVerificationPayload,
  dropDeletedCustomFood,
  enqueueCustomFoodVerification,
  flushVerificationOutbox,
  getVerificationStatus,
} from "../../src/lib/foodVerification/outbox";
import type { CustomFood } from "../../src/lib/storage";
import type { AuthSession, SupabaseConfig } from "../../src/lib/supabaseAuth";
import { setFoodVerifyEnabledForTests } from "../../src/lib/foodVerification/config";

// These suites cover the verification-ON path (the mike-151 release build).
// The flag-off path is covered in flag-off.test.tsx.
beforeEach(() => setFoodVerifyEnabledForTests(true));
afterEach(() => setFoodVerifyEnabledForTests(null));

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

const SAMPLE_FOOD: CustomFood = {
  id: "custom-food-1",
  name: "Greek Plain Nonfat Yogurt",
  brand: "Chobani",
  gtinUpc: "0012345678905",
  servingGrams: 170,
  servingLabel: "1 container",
  perServing: {
    energy: 100,
    protein: 17,
    carbohydrates: 6,
    totalFat: 0,
  },
};

const VALID_CONFIG: SupabaseConfig = {
  url: "https://example.supabase.co",
  anonKey: "anon-key",
  configured: true,
};

const VALID_SESSION: AuthSession = {
  accessToken: "jwt-token-123",
  refreshToken: "refresh-123",
  expiresAt: Date.now() + 3600_000,
  user: { id: "user-1", email: "test@example.com" },
};

describe("food verification outbox", () => {
  it("never enqueues quickMacro foods", () => {
    const storage = createMemoryStorage();
    const status = enqueueCustomFoodVerification(
      { ...SAMPLE_FOOD, id: "qm-1", quickMacro: true },
      { storage, autoFlush: false },
    );
    expect(status).toBe("not_eligible");
    expect(getVerificationStatus("qm-1", storage)).toBeNull();
    expect(storage.getItem(FOOD_VERIFY_STORAGE_KEY)).toBeNull();
  });

  it("does not flush while signed out, and flushes after sign-in", async () => {
    const storage = createMemoryStorage();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: "verified", reason: "matched" }), { status: 200 }),
    );

    enqueueCustomFoodVerification(SAMPLE_FOOD, { storage, autoFlush: false });
    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)?.status).toBe("pending");

    // Signed out -> no fetch
    await flushVerificationOutbox({
      storage,
      fetchImpl,
      readSession: () => null,
      readConfig: () => VALID_CONFIG,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)?.status).toBe("pending");

    // Signed in -> flushes and records verified
    await flushVerificationOutbox({
      storage,
      fetchImpl,
      readSession: () => VALID_SESSION,
      readConfig: () => VALID_CONFIG,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)?.status).toBe("verified");
  });

  it("enforces per-food shareOptOut and barcodeFoodsRequireConsent flag", () => {
    const storage = createMemoryStorage();
    const typedFood: CustomFood = { ...SAMPLE_FOOD, id: "typed-1", gtinUpc: undefined };

    // Typed food default (no opt-out) -> enqueued
    expect(enqueueCustomFoodVerification(typedFood, { storage, autoFlush: false })).toBe("pending");

    // Typed food with shareOptOut=true -> not enqueued
    expect(
      enqueueCustomFoodVerification({ ...typedFood, id: "typed-optout", shareOptOut: true }, { storage, autoFlush: false }),
    ).toBe("not_eligible");
    expect(getVerificationStatus("typed-optout", storage)).toBeNull();

    // Barcode food with shareOptOut=true -> still enqueued by default
    expect(
      enqueueCustomFoodVerification({ ...SAMPLE_FOOD, id: "barcode-optout", shareOptOut: true }, { storage, autoFlush: false }),
    ).toBe("pending");

    // When barcodeFoodsRequireConsent=true, barcode food honors shareOptOut
    expect(
      enqueueCustomFoodVerification(
        { ...SAMPLE_FOOD, id: "barcode-optout-flag", shareOptOut: true },
        { storage, autoFlush: false, barcodeFoodsRequireConsent: true },
      ),
    ).toBe("not_eligible");
    expect(getVerificationStatus("barcode-optout-flag", storage)).toBeNull();
  });

  it("never throws when network fails during enqueue/flush and stores under its own key", async () => {
    const storage = createMemoryStorage();
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));

    expect(() =>
      enqueueCustomFoodVerification(SAMPLE_FOOD, {
        storage,
        autoFlush: false,
      }),
    ).not.toThrow();

    await expect(
      flushVerificationOutbox({
        storage,
        fetchImpl,
        readSession: () => VALID_SESSION,
        readConfig: () => VALID_CONFIG,
      }),
    ).resolves.toBeUndefined();

    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)?.status).toBe("error_retry");
    expect(storage.getItem(FOOD_VERIFY_STORAGE_KEY)).not.toBeNull();
    expect(storage.getItem("bloom:v1")).toBeNull();
  });

  it("drops deleted custom food from outbox and status store", () => {
    const storage = createMemoryStorage();
    enqueueCustomFoodVerification(SAMPLE_FOOD, { storage, autoFlush: false });
    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)).not.toBeNull();

    dropDeletedCustomFood(SAMPLE_FOOD.id, storage);
    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)).toBeNull();
  });

  it("builds payload with only food fields and clientEntryId", () => {
    const foodWithExtra = {
      ...SAMPLE_FOOD,
      sourceLabelPhotoScanned: true,
      diaryContext: "breakfast",
      userId: "user-secret-id",
    } as unknown as CustomFood;

    const payload = buildVerificationPayload(foodWithExtra);
    expect(Object.keys(payload).sort()).toEqual(["clientEntryId", "submitted"]);
    expect(Object.keys(payload.submitted).sort()).toEqual([
      "brand",
      "gtinUpc",
      "name",
      "perServing",
      "servingGrams",
      "servingLabel",
    ]);
    expect(JSON.stringify(payload)).not.toContain("user-secret-id");
    expect(JSON.stringify(payload)).not.toContain("breakfast");
  });

  it("double enqueue with identical payload triggers only one fetch", async () => {
    const storage = createMemoryStorage();
    let resolveFetch!: (value: Response) => void;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
      () => new Promise<Response>((resolve) => { resolveFetch = resolve; }),
    );
    const flushOptions = {
      storage,
      fetchImpl,
      readSession: () => VALID_SESSION,
      readConfig: () => VALID_CONFIG,
    };

    enqueueCustomFoodVerification(SAMPLE_FOOD, { storage, autoFlush: true, flushOptions });
    enqueueCustomFoodVerification(SAMPLE_FOOD, { storage, autoFlush: true, flushOptions });

    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    resolveFetch(new Response(JSON.stringify({ status: "verified", reason: "matched" }), { status: 200 }));
    await flushVerificationOutbox(flushOptions);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)?.status).toBe("verified");
  });

  it("concurrent flushVerificationOutbox calls share one in-flight run (one fetch per item)", async () => {
    const storage = createMemoryStorage();
    enqueueCustomFoodVerification(SAMPLE_FOOD, { storage, autoFlush: false });

    let resolveFetch!: (value: Response) => void;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
      () => new Promise<Response>((resolve) => { resolveFetch = resolve; }),
    );
    const flushOptions = {
      storage,
      fetchImpl,
      readSession: () => VALID_SESSION,
      readConfig: () => VALID_CONFIG,
    };

    const p1 = flushVerificationOutbox(flushOptions);
    const p2 = flushVerificationOutbox(flushOptions);
    expect(p1).toBe(p2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    resolveFetch(new Response(JSON.stringify({ status: "verified", reason: "matched" }), { status: 200 }));
    await Promise.all([p1, p2]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getVerificationStatus(SAMPLE_FOOD.id, storage)?.status).toBe("verified");
  });

  it("static check: no food verification file imports analytics or posthog", () => {
    const root = process.cwd();
    const dirs = [
      path.join(root, "src/lib/foodVerification"),
      path.join(root, "supabase/functions/_shared/food-verify"),
      path.join(root, "supabase/functions/verify-custom-food"),
    ];

    function walk(dir: string): string[] {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) files.push(full);
      }
      return files;
    }

    const allFiles = dirs.flatMap(walk);
    expect(allFiles.length).toBeGreaterThan(0);
    for (const file of allFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `${file} must not import analytics`).not.toMatch(/from\s+["'].*analytics/);
      expect(content, `${file} must not import posthog`).not.toMatch(/posthog/i);
    }
  });
});
