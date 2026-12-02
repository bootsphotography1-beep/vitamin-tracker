import { describe, it, expect } from "vitest";
import { InMemoryAdapter } from "../../backend/src/data-adapter";
import {
  validateDiaryEntryInput,
  validateCustomFoodInput,
  isPositiveFinite,
} from "../../backend/src/validation";

describe("backend validation", () => {
  it("rejects non-positive grams", () => {
    expect(isPositiveFinite(0)).toBe(false);
    expect(isPositiveFinite(-1)).toBe(false);
    expect(isPositiveFinite(NaN)).toBe(false);
    expect(isPositiveFinite(5)).toBe(true);
  });

  it("validates diary entry input", () => {
    const ok = validateDiaryEntryInput({
      clientEntryId: "abc",
      grams: 100,
      meal: "lunch",
      localDate: "2026-11-15",
      timezone: "America/New_York",
    });
    expect(ok).toEqual([]);
  });

  it("flags invalid diary entry", () => {
    const errs = validateDiaryEntryInput({
      clientEntryId: "",
      grams: 0,
      meal: "snack",
      localDate: "nope",
      timezone: "",
    });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("validates custom food input", () => {
    expect(validateCustomFoodInput({ name: "x", servingGrams: 10, servingLabel: "1" })).toEqual([]);
    expect(validateCustomFoodInput({ name: "", servingGrams: 0, servingLabel: "" }).length).toBeGreaterThan(0);
  });
});

describe("in-memory adapter idempotency", () => {
  it("dedupes diary entries by (owner, clientEntryId)", async () => {
    const a = new InMemoryAdapter();
    const day = await a.createDiaryDay("u1", "2026-11-15", "UTC");
    const r1 = await a.upsertDiaryEntry("u1", { clientEntryId: "c1", diaryDayId: day.id, grams: 100 });
    const r2 = await a.upsertDiaryEntry("u1", { clientEntryId: "c1", diaryDayId: day.id, grams: 200 });
    expect(r1.created).toBe(true);
    expect(r2.created).toBe(false);
    expect(r2.id).toBe(r1.id);
  });

  it("isolates custom foods by owner", async () => {
    const a = new InMemoryAdapter();
    await a.createCustomFood("u1", { name: "mine" });
    await a.createCustomFood("u2", { name: "theirs" });
    const u1 = await a.listCustomFoods("u1");
    const u2 = await a.listCustomFoods("u2");
    expect(u1).toHaveLength(1);
    expect(u2).toHaveLength(1);
    expect((u1[0] as any).name).toBe("mine");
  });

  it("soft-delete increments version and repeated calls are idempotent", async () => {
    const a = new InMemoryAdapter();
    const day = await a.createDiaryDay("u1", "2026-11-15", "UTC");
    const { id } = await a.upsertDiaryEntry("u1", { clientEntryId: "c2", diaryDayId: day.id, grams: 50, editVersion: 1 });
    const ok = await a.softDeleteDiaryEntry("u1", id, 1);
    expect(ok.ok).toBe(true);
    // repeated call on already-deleted entry is a no-op success (idempotent)
    const again = await a.softDeleteDiaryEntry("u1", id, 1);
    expect(again.ok).toBe(true);
    // stale expected version on a live entry is a conflict
    const a2 = new InMemoryAdapter();
    const day2 = await a2.createDiaryDay("u1", "2026-11-15", "UTC");
    const { id: id2 } = await a2.upsertDiaryEntry("u1", { clientEntryId: "c3", diaryDayId: day2.id, grams: 50, editVersion: 2 });
    const conflict = await a2.softDeleteDiaryEntry("u1", id2, 1);
    expect(conflict.ok).toBe(false);
    expect(conflict.conflict).toBe(true);
  });

  it("upsert honors expected edit version (stale rejected)", async () => {
    const { StaleEditVersionError } = await import("../../backend/src/data-adapter");
    const a = new InMemoryAdapter();
    const day = await a.createDiaryDay("u1", "2026-11-15", "UTC");
    const { id } = await a.upsertDiaryEntry("u1", { clientEntryId: "c4", diaryDayId: day.id, grams: 50, editVersion: 1 });
    // first update bumps version to 2
    await a.upsertDiaryEntry("u1", { clientEntryId: "c4", diaryDayId: day.id, grams: 60, expectedEditVersion: 1 });
    // stale expected version throws typed error
    let thrown: unknown;
    try {
      await a.upsertDiaryEntry("u1", { clientEntryId: "c4", diaryDayId: day.id, grams: 70, expectedEditVersion: 1 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(StaleEditVersionError);
    expect((thrown as any).currentVersion).toBe(2);
    expect((thrown as any).suppliedVersion).toBe(1);
    void id;
  });

  it("guest migration idempotent", async () => {
    const a = new InMemoryAdapter();
    const r1 = await a.recordGuestMigration("u1", "m1", { entries: 3 });
    const r2 = await a.recordGuestMigration("u1", "m1", { entries: 3 });
    expect(r1.id).toBe(r2.id);
  });
});
describe("in-memory adapter ownership and soft-delete filtering", () => {
  it("rejects upsert when diary day not owned/missing", async () => {
    const a = new InMemoryAdapter();
    await a.createDiaryDay("u2", "2026-11-15", "UTC");
    let thrown: unknown;
    try {
      await a.upsertDiaryEntry("u1", { clientEntryId: "x", diaryDayId: "nonexistent", grams: 10 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
  });

  it("rejects custom food reference owned by another user", async () => {
    const a = new InMemoryAdapter();
    const day = await a.createDiaryDay("u1", "2026-11-15", "UTC");
    const { id: cf } = await a.createCustomFood("u2", { name: "theirs" });
    let thrown: unknown;
    try {
      await a.upsertDiaryEntry("u1", { clientEntryId: "x", diaryDayId: day.id, foodRefType: "custom", foodRefId: cf, grams: 10 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
  });

  it("listDiaryEntries excludes soft-deleted rows", async () => {
    const a = new InMemoryAdapter();
    const day = await a.createDiaryDay("u1", "2026-11-15", "UTC");
    const { id } = await a.upsertDiaryEntry("u1", { clientEntryId: "c9", diaryDayId: day.id, grams: 10, editVersion: 1 });
    await a.softDeleteDiaryEntry("u1", id, 1);
    const rows = await a.listDiaryEntries("u1", day.id);
    expect(rows).toHaveLength(0);
  });
});
