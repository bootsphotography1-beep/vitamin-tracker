import { describe, expect, it } from "vitest";
import { agentMarkerFromSnapshot, agentSourceOf } from "../src/lib/agentSource";
import { applyRemoteBatch, emptyShadow, observeLocal, type AdapterContext, type LocalSnapshot } from "../src/lib/sync/adapter";
import type { RemoteBatch } from "../src/lib/sync/engine";
import type { SyncEntry } from "../src/lib/sync/types";
import type { DiaryEntry } from "../src/lib/storage";

const NOW = Date.parse("2026-12-08T14:00:00.000Z");
const ctx: AdapterContext = { lookupFor: () => () => undefined, now: NOW };

function remoteEntry(over: Partial<SyncEntry> = {}): SyncEntry {
  return {
    clientEntryId: "srv-1",
    date: "2026-12-08",
    refType: "catalogue",
    customFoodClientId: null,
    name: "Rolled oats, dry",
    qualifier: null,
    source: "usda",
    fdcId: 173904,
    catalogueVersion: null,
    per100gSnapshot: { energy: 379 },
    servingsSnapshot: null,
    grams: 80,
    meal: "breakfast",
    addedAt: "2026-12-08T13:00:00.000Z",
    updatedAt: "2026-12-08T13:00:00.000Z",
    editVersion: 1,
    deletedAt: null,
    ...over,
  };
}

function batch(entries: SyncEntry[]): RemoteBatch {
  return { customFoods: [], days: [], entries };
}

const EMPTY: LocalSnapshot = { diary: [], customFoods: [] };

describe("agentMarkerFromSnapshot", () => {
  it("reads the agent marker out of a servings snapshot, next to the app's own keys", () => {
    expect(
      agentMarkerFromSnapshot({ mike: { foodId: "usda-173904" }, servings: null, agent: { client: "Claude", grantId: "grant-1" } }),
    ).toEqual({ client: "Claude", grantId: "grant-1" });
  });

  it("is null for an entry without the marker, and for anything malformed", () => {
    expect(agentMarkerFromSnapshot(null)).toBeNull();
    expect(agentMarkerFromSnapshot("claude")).toBeNull();
    expect(agentMarkerFromSnapshot([{ agent: { client: "Claude" } }])).toBeNull();
    expect(agentMarkerFromSnapshot({ mike: { foodId: "usda-1" } })).toBeNull();
    expect(agentMarkerFromSnapshot({ agent: "Claude" })).toBeNull();
    expect(agentMarkerFromSnapshot({ agent: { client: "   " } })).toBeNull();
  });

  it("keeps the client name trimmed and tolerates a missing grant id", () => {
    expect(agentMarkerFromSnapshot({ agent: { client: "  ChatGPT " } })).toEqual({ client: "ChatGPT", grantId: "" });
  });
});

describe("agentSourceOf", () => {
  const base: DiaryEntry = { id: "e1", date: "2026-12-08", foodId: "usda-173904", grams: 80, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 };

  it("names the agent that logged an entry", () => {
    expect(agentSourceOf({ ...base, agent: { client: "Claude", grantId: "grant-1" } })).toBe("Claude");
  });

  it("is null for an entry the person logged in the app", () => {
    expect(agentSourceOf(base)).toBeNull();
    expect(agentSourceOf(null)).toBeNull();
    expect(agentSourceOf({ ...base, agent: { client: " ", grantId: "" } })).toBeNull();
  });
});

describe("pull keeps the agent marker on the local entry", () => {
  it("copies the marker from the synced servings snapshot onto the diary entry", () => {
    const shadow = emptyShadow();
    const snapshot = { mike: { foodId: "usda-173904" }, servings: null, agent: { client: "Claude", grantId: "grant-1" } };
    const result = applyRemoteBatch(shadow, EMPTY, batch([remoteEntry({ servingsSnapshot: snapshot })]), ctx);

    expect(result.local.diary).toHaveLength(1);
    const entry = result.local.diary[0];
    expect(entry.agent).toEqual({ client: "Claude", grantId: "grant-1" });
    expect(agentSourceOf(entry)).toBe("Claude");
    expect(entry.name).toBe("Rolled oats, dry");
    expect(entry.grams).toBe(80);
  });

  it("leaves the entry without an agent field when the snapshot has no marker", () => {
    const shadow = emptyShadow();
    const result = applyRemoteBatch(shadow, EMPTY, batch([remoteEntry({ servingsSnapshot: { mike: { foodId: "usda-173904" }, servings: null } })]), ctx);
    const entry = result.local.diary[0];
    expect(entry).toBeDefined();
    expect("agent" in entry).toBe(false);
  });

  it("does not turn the pulled marker into a local edit that would be pushed back", () => {
    const shadow = emptyShadow();
    const snapshot = { mike: { foodId: "usda-173904" }, servings: null, agent: { client: "Claude", grantId: "grant-1" } };
    const pulled = applyRemoteBatch(shadow, EMPTY, batch([remoteEntry({ servingsSnapshot: snapshot })]), ctx);
    const changes = observeLocal(shadow, EMPTY, pulled.local, ctx);
    expect(changes.entries).toEqual([]);
    expect(changes.customFoods).toEqual([]);
  });
});
