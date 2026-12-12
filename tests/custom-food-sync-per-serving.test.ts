import { describe, expect, it } from "vitest";
import {
  createSyncClient,
  customFoodFromRow,
  customFoodToRow,
  customFromSync,
  customToSync,
  mergeCustomFood,
  sameCustomContent,
  SyncError,
  type CustomFoodRow,
  type SyncCustomFood,
} from "../src/lib/sync";
import type { CustomFood } from "../src/lib/storage";

/* Regression · synced custom foods lost total fat, carbs, potassium, sodium and vitamin A (and would lose every
 * newer nutrient): custom_foods only had 10 nutrient columns. The wire row now also carries a jsonb `per_serving`
 * with the FULL per-serving map. The old columns are still written for old clients, and a server without the
 * column keeps working (the client falls back to the 10 columns). */

const OWNER = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-12-12T12:00:00.000Z";

const FULL_PER_SERVING = {
  energy: 250,
  protein: 12,
  carbohydrates: 30,
  totalFat: 9,
  fiber: 4,
  calcium: 120,
  iron: 2.5,
  magnesium: 40,
  potassium: 410,
  sodium: 330,
  vitaminA: 90,
  vitaminC: 15,
  vitaminD: 2,
  vitaminB12: 0.6,
  folateDfe: 55,
  // nutrients added with the v9.1 custom food form
  saturatedFat: 3.5,
  monounsaturatedFat: 4,
  polyunsaturatedFat: 1.5,
  transFat: 0.2,
  sugar: 7,
  netCarbs: 26,
  cholesterol: 45,
  vitaminE: 3,
  choline: 80,
} as const;

function localFood(perServing: Record<string, number | null> = { ...FULL_PER_SERVING }): CustomFood {
  return {
    id: "cf-1",
    name: "Protein bar",
    brand: "Acme",
    servingGrams: 60,
    servingLabel: "1 bar",
    perServing: perServing as CustomFood["perServing"],
    createdAt: Date.parse("2026-12-01T08:00:00.000Z"),
  };
}

function stamp() {
  return { editVersion: 1, updatedAt: NOW, deletedAt: null };
}

/** What another device sees: the wire row, serialised through JSON like a real PostgREST round trip, and then applied
 *  to a device that has no local copy (so there are no local-only extras to lean on). */
function overTheWire(food: CustomFood): CustomFood {
  const sync = customToSync(food, stamp());
  const row = JSON.parse(JSON.stringify(customFoodToRow(sync, OWNER, NOW))) as CustomFoodRow;
  return customFromSync(customFoodFromRow(row));
}

describe("custom food sync keeps every per-serving nutrient", () => {
  it("round-trips every perServing key through the wire row to a device with no local copy", () => {
    const received = overTheWire(localFood());
    for (const [key, value] of Object.entries(FULL_PER_SERVING)) {
      expect(received.perServing[key as keyof CustomFood["perServing"]], key).toBe(value);
    }
  });

  it("specifically keeps the five that the 10-column schema dropped", () => {
    const received = overTheWire(localFood());
    expect(received.perServing).toMatchObject({ totalFat: 9, carbohydrates: 30, potassium: 410, sodium: 330, vitaminA: 90 });
  });

  it("still writes the original 10 columns for old clients", () => {
    const row = customFoodToRow(customToSync(localFood(), stamp()), OWNER, NOW);
    expect(row).toMatchObject({
      energy: 250,
      protein: 12,
      fiber: 4,
      calcium: 120,
      iron: 2.5,
      magnesium: 40,
      vitamin_c: 15,
      vitamin_d: 2,
      vitamin_b12: 0.6,
      folate_dfe: 55,
    });
  });

  it("writes the full map to per_serving and never writes an unknown amount as a number", () => {
    const row = customFoodToRow(customToSync(localFood({ energy: 100, totalFat: null, potassium: 55 }), stamp()), OWNER, NOW);
    expect(row.per_serving).toEqual({ energy: 100, potassium: 55 });
  });

  it("keeps a blank amount unknown (null), not zero, after the round trip", () => {
    const received = overTheWire(localFood({ energy: 100, totalFat: null, potassium: 0 }));
    expect(received.perServing.totalFat ?? null).toBeNull();
    expect(received.perServing.potassium).toBe(0);
  });

  it("drops non-finite amounts from per_serving", () => {
    const row = customFoodToRow(
      customToSync(localFood({ energy: 100, sodium: Number.NaN, transFat: Number.POSITIVE_INFINITY, sugar: 3 }), stamp()),
      OWNER,
      NOW,
    );
    expect(row.per_serving).toEqual({ energy: 100, sugar: 3 });
  });
});

describe("custom food sync stays compatible with servers and clients that predate per_serving", () => {
  it("reads a legacy row (no per_serving) from its 10 columns only", () => {
    const legacy: CustomFoodRow = {
      owner_id: OWNER,
      client_entry_id: "cf-1",
      name: "Protein bar",
      serving_grams: 60,
      serving_label: "1 bar",
      energy: 250,
      protein: 12,
      fiber: 4,
      calcium: 120,
      iron: 2.5,
      magnesium: 40,
      vitamin_c: 15,
      vitamin_d: 2,
      vitamin_b12: 0.6,
      folate_dfe: 55,
      created_at: NOW,
      updated_at: NOW,
      edit_version: 1,
      deleted_at: null,
    };
    const food = customFromSync(customFoodFromRow(legacy));
    expect(food.perServing).toMatchObject({ energy: 250, protein: 12, fiber: 4, calcium: 120, folateDfe: 55 });
    expect(food.perServing.totalFat ?? null).toBeNull();
    expect(food.perServing.saturatedFat ?? null).toBeNull();
  });

  it("lets the column win for the original 10 nutrients when an old client edited the row after a new client", () => {
    const sync = customToSync(localFood(), stamp());
    const row = customFoodToRow(sync, OWNER, NOW);
    // An old client changes energy and clears protein, but leaves per_serving untouched.
    const edited: CustomFoodRow = { ...row, energy: 300, protein: null };
    const food = customFromSync(customFoodFromRow(edited));
    expect(food.perServing.energy).toBe(300);
    expect(food.perServing.protein ?? null).toBeNull();
    // The nutrients old clients cannot see keep the jsonb value.
    expect(food.perServing.potassium).toBe(410);
    expect(food.perServing.saturatedFat).toBe(3.5);
  });

  it("keeps local-only amounts across a remote update from a server without the column (merge keeps the local extra)", () => {
    const local = customToSync(localFood(), { editVersion: 1, updatedAt: NOW, deletedAt: null });
    const remoteRow = customFoodToRow(customToSync(localFood({ energy: 999 }), { editVersion: 2, updatedAt: "2026-12-12T13:00:00.000Z", deletedAt: null }), OWNER, "2026-12-12T13:00:00.000Z");
    delete (remoteRow as { per_serving?: unknown }).per_serving;
    const merged = mergeCustomFood(local, customFoodFromRow(remoteRow));
    expect(merged.source).toBe("remote");
    const food = customFromSync(merged.value);
    expect(food.perServing.energy).toBe(999);
    expect(food.perServing.totalFat).toBe(9);
    expect(food.perServing.potassium).toBe(410);
  });

  it("compares the whole map only when both sides carry it", () => {
    const a = customToSync(localFood(), stamp());
    const b = customToSync(localFood({ ...FULL_PER_SERVING, potassium: 999 }), stamp());
    expect(sameCustomContent(a, b)).toBe(false);
    const legacyB: SyncCustomFood = { ...b };
    delete legacyB.fullPerServing;
    expect(sameCustomContent(a, legacyB)).toBe(true);
  });
});

describe("the sync client tolerates a custom_foods table without the per_serving column", () => {
  type Seen = { method: string; hasPerServing: boolean };

  function clientAgainst(options: { columnExists: boolean }) {
    const seen: Seen[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const hasPerServing = "per_serving" in body;
      seen.push({ method: String(init?.method), hasPerServing });
      if (hasPerServing && !options.columnExists) {
        return new Response(JSON.stringify({ code: "PGRST204", message: "Could not find the 'per_serving' column of 'custom_foods' in the schema cache" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([{ ...body, id: "22222222-2222-4222-8222-222222222222" }]), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const client = createSyncClient({
      baseUrl: "https://example.test",
      anonKey: "anon",
      ownerId: OWNER,
      fetchImpl,
      getCredentials: async () => ({ userId: OWNER, accessToken: "token" }) as never,
    });
    return { client, seen };
  }

  const row = () => customFoodToRow(customToSync(localFood(), stamp()), OWNER, NOW);

  it("sends per_serving when the server has the column", async () => {
    const { client, seen } = clientAgainst({ columnExists: true });
    const written = await client.insertCustomFood(row());
    expect(written?.id).toBeTruthy();
    expect(seen).toEqual([{ method: "POST", hasPerServing: true }]);
  });

  it("retries once without per_serving when the column is missing, then stops sending it", async () => {
    const { client, seen } = clientAgainst({ columnExists: false });
    const first = await client.insertCustomFood(row());
    expect(first?.energy).toBe(250);
    expect(first && "per_serving" in first).toBe(false);
    expect(seen).toEqual([
      { method: "POST", hasPerServing: true },
      { method: "POST", hasPerServing: false },
    ]);
    await client.patchCustomFood({ ...row(), edit_version: 2 }, 1);
    expect(seen.at(-1)).toEqual({ method: "PATCH", hasPerServing: false });
    expect(seen).toHaveLength(3);
  });

  it("does not hide other errors", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ code: "23514", message: "check violation" }), { status: 400 })) as typeof fetch;
    const client = createSyncClient({
      baseUrl: "https://example.test",
      anonKey: "anon",
      ownerId: OWNER,
      fetchImpl,
      getCredentials: async () => ({ userId: OWNER, accessToken: "token" }) as never,
    });
    await expect(client.insertCustomFood(row())).rejects.toBeInstanceOf(SyncError);
  });
});
