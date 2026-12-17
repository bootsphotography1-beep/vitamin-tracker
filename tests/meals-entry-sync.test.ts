import { describe, expect, it } from "vitest";
import { applyRemoteBatch, emptyShadow, observeLocal, type AdapterContext, type LocalSnapshot } from "../src/lib/sync/adapter";
import { entryFromRow, entryToRow } from "../src/lib/sync/client";
import type { RemoteBatch } from "../src/lib/sync/engine";
import type { SyncEntry } from "../src/lib/sync/types";
import type { DiaryEntry } from "../src/lib/storage";
import { getFoodResolver } from "../src/lib/foods";

/** An entry in a meal the person added keeps its meal id (a lowercase uuid) through every hop, and a pulled entry in a meal
 *  this device does not know is applied as it came: never dropped, never rewritten to a default. */

const NOW = Date.parse("2026-12-12T14:00:00.000Z");
const ctx: AdapterContext = { lookupFor: getFoodResolver, now: NOW };
const OWNER = "11111111-1111-4111-8111-111111111111";
const ADDED = "5f2b6a3c-1d4e-4f60-8a9b-0c1d2e3f4a5b";
const UNKNOWN = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const EMPTY: LocalSnapshot = { diary: [], customFoods: [] };

const local: DiaryEntry = { id: "e1", date: "2026-12-12", foodId: "usda-173904", grams: 80, name: "Rolled oats, dry", meal: ADDED, addedAt: NOW - 1000 };
const snapshot = (diary: DiaryEntry[]): LocalSnapshot => ({ diary, customFoods: [] });
const batch = (entries: SyncEntry[]): RemoteBatch => ({ customFoods: [], days: [], entries });

describe("added-meal entries through sync", () => {
  it("local -> SyncEntry -> EntryRow -> SyncEntry keeps the meal uuid", () => {
    const shadow = emptyShadow();
    const [sync] = observeLocal(shadow, null, snapshot([local]), ctx).entries;
    expect(sync.meal).toBe(ADDED);
    const row = entryToRow(sync, "owner", "day", null, sync.updatedAt);
    expect(row.meal).toBe(ADDED);
    expect(entryFromRow({ ...row, id: "r1" } as never, sync.date, null).meal).toBe(ADDED);
  });

  it("moving an entry into an added meal edits the meal column and PATCH carries it", async () => {
    const shadow = emptyShadow();
    const before = snapshot([{ ...local, meal: "snacks" }]);
    observeLocal(shadow, null, before, ctx);
    const [edit] = observeLocal(shadow, before, snapshot([local]), { ...ctx, now: NOW + 1 }).entries;
    expect(edit.meal).toBe(ADDED);
    expect(edit.editVersion).toBe(2);

    // The real client's PATCH body, against a recording fetch.
    const { createSyncClient } = await import("../src/lib/sync");
    const calls: { method: string; body: Record<string, unknown> | null }[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      calls.push({ method: String(init?.method), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify([{ ...entryToRow(edit, "owner", "day", null, edit.updatedAt), id: "r1" }]), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const client = createSyncClient({
      baseUrl: "https://sync-test.invalid", anonKey: "k", ownerId: OWNER, fetchImpl: fetchFn,
      getCredentials: async () => ({ userId: OWNER, accessToken: "token" }),
    });
    await client.patchEntry(entryToRow(edit, "owner", "day", null, edit.updatedAt), 1);
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toMatchObject({ meal: ADDED, edit_version: 2 });
  });

  it("a pulled entry in an added meal lands locally with that meal id", () => {
    const shadow = emptyShadow();
    const remote: SyncEntry = {
      clientEntryId: "srv-1", date: "2026-12-12", refType: "catalogue", customFoodClientId: null, name: "Rolled oats, dry", qualifier: null,
      source: "usda", fdcId: 173904, catalogueVersion: null, per100gSnapshot: { energy: 379 }, servingsSnapshot: null, grams: 80,
      meal: ADDED, addedAt: "2026-12-12T13:00:00.000Z", updatedAt: "2026-12-12T13:00:00.000Z", editVersion: 1, deletedAt: null,
    };
    const result = applyRemoteBatch(shadow, EMPTY, batch([remote]), ctx);
    expect(result.local.diary).toHaveLength(1);
    expect(result.local.diary[0].meal).toBe(ADDED);
  });

  it("a pulled entry with a meal id this device does not know is kept unchanged, and a later local edit does not rewrite it", () => {
    const shadow = emptyShadow();
    const remote: SyncEntry = {
      clientEntryId: "srv-2", date: "2026-12-12", refType: "catalogue", customFoodClientId: null, name: "Rolled oats, dry", qualifier: null,
      source: "usda", fdcId: 173904, catalogueVersion: null, per100gSnapshot: { energy: 379 }, servingsSnapshot: null, grams: 80,
      meal: UNKNOWN, addedAt: "2026-12-12T13:00:00.000Z", updatedAt: "2026-12-12T13:00:00.000Z", editVersion: 1, deletedAt: null,
    };
    const pulled = applyRemoteBatch(shadow, EMPTY, batch([remote]), ctx);
    expect(pulled.changed).toBe(true);
    expect(pulled.local.diary.map((e) => e.meal)).toEqual([UNKNOWN]);
    // Re-applying the same batch changes nothing and keeps the id.
    const again = applyRemoteBatch(shadow, pulled.local, batch([remote]), ctx);
    expect(again.local.diary.map((e) => e.meal)).toEqual([UNKNOWN]);
    // Observing the unchanged local state afterwards queues nothing (no rewrite to a default).
    expect(observeLocal(shadow, pulled.local, pulled.local, { ...ctx, now: NOW + 5 }).entries).toEqual([]);
  });
});
