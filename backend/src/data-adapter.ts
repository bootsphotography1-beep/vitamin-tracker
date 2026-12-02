// Data adapter interface. Implementations: Supabase (server-side, service_role) and
// in-memory (tests). Frontend NEVER calls these directly; it goes through the
// API layer which enforces auth + ownership.

export interface DataAdapter {
  // foods (read-only catalogue)
  listPublishedFoods(): Promise<unknown[]>;
  getFoodByExternalId(externalId: string): Promise<unknown | null>;

  // diary
  createDiaryDay(ownerId: string, localDate: string, timezone: string): Promise<{ id: string }>;
  upsertDiaryEntry(ownerId: string, input: Record<string, unknown>): Promise<{ created: boolean; id: string }>;
  listDiaryEntries(ownerId: string, diaryDayId: string): Promise<unknown[]>;
  softDeleteDiaryEntry(ownerId: string, entryId: string, expectedVersion: number): Promise<{ ok: boolean; conflict?: boolean }>;

  // custom foods
  createCustomFood(ownerId: string, input: Record<string, unknown>): Promise<{ id: string }>;
  listCustomFoods(ownerId: string): Promise<unknown[]>;

  // guest migration (explicit, confirmed)
  recordGuestMigration(ownerId: string, clientMigrationId: string, counts: Record<string, number>): Promise<{ id: string }>;
}


export class StaleEditVersionError extends Error {
  public readonly currentVersion: number;
  public readonly suppliedVersion: number;
  constructor(currentVersion: number, suppliedVersion: number) {
    super(`Stale edit version: supplied ${suppliedVersion}, current ${currentVersion}`);
    this.name = "StaleEditVersionError";
    this.currentVersion = currentVersion;
    this.suppliedVersion = suppliedVersion;
  }
}

export class InMemoryAdapter implements DataAdapter {
  private foods: unknown[] = [];
  private days = new Map<string, { id: string; ownerId: string; localDate: string; timezone: string }>();
  private daysById = new Map<string, { id: string; ownerId: string; localDate: string; timezone: string }>();
  private entries = new Map<string, Record<string, unknown>>();
  private customFoods = new Map<string, Record<string, unknown>>();
  private migrations = new Map<string, { id: string }>();

  async listPublishedFoods() { return this.foods; }
  async getFoodByExternalId() { return null; }
  async createDiaryDay(ownerId: string, localDate: string, timezone: string) {
    const key = ownerId + ":" + localDate;
    if (this.days.has(key)) return { id: this.days.get(key)!.id };
    const id = crypto.randomUUID();
    const day = { id, ownerId, localDate, timezone };
    this.days.set(key, day);
    this.daysById.set(id, day);
    return { id };
  }

  private getDay(dayId: string) {
    return this.daysById.get(dayId) ?? null;
  }

  private getCustomFood(id: string) {
    return this.customFoods.get(id) ?? null;
  }

  async upsertDiaryEntry(ownerId: string, input: Record<string, unknown>) {
    // Validate diary-day ownership.
    const diaryDayId = String(input.diaryDayId ?? "");
    const day = this.getDay(diaryDayId);
    if (!day || day.ownerId !== ownerId) {
      throw new Error("Diary day not found or not owned by user");
    }

    // Validate custom food reference ownership.
    const refType = String(input.foodRefType ?? "");
    if (refType === "custom") {
      const refId = String(input.foodRefId ?? "");
      const cf = this.getCustomFood(refId);
      if (!cf || cf.ownerId !== ownerId) {
        throw new Error("Custom food not found or not owned by user");
      }
    }

    const clientEntryId = String(input.clientEntryId);
    const key = ownerId + ":" + clientEntryId;
    const existing = this.entries.get(key);
    const expected = input.expectedEditVersion !== undefined ? Number(input.expectedEditVersion) : undefined;
    if (existing) {
      if (expected !== undefined && Number(existing.editVersion ?? 0) !== expected) {
        throw new StaleEditVersionError(Number(existing.editVersion ?? 0), expected);
      }
      const nextVersion = Number(existing.editVersion ?? 0) + 1;
      this.entries.set(key, { ...existing, ...input, id: existing.id, ownerId, diaryDayId, editVersion: nextVersion, deletedAt: existing.deletedAt ?? null });
      return { created: false, id: String(existing.id) };
    }
    const id = crypto.randomUUID();
    const initialVersion = input.editVersion !== undefined ? Number(input.editVersion) : 1;
    this.entries.set(key, { ...input, id, ownerId, diaryDayId, editVersion: initialVersion, deletedAt: null });
    return { created: true, id };
  }
  async listDiaryEntries(ownerId: string, diaryDayId: string) {
    return [...this.entries.values()].filter(e => e.ownerId === ownerId && e.diaryDayId === diaryDayId && !e.deletedAt);
  }
  async softDeleteDiaryEntry(ownerId: string, entryId: string, expectedVersion: number) {
    for (const [, v] of this.entries) {
      if (v.id === entryId && v.ownerId === ownerId) {
        // Idempotent: an already-deleted entry is a no-op success (no version bump).
        if (v.deletedAt) return { ok: true };
        if (Number(v.editVersion ?? 0) !== expectedVersion) return { ok: false, conflict: true };
        v.deletedAt = new Date().toISOString();
        v.editVersion = Number(v.editVersion ?? 0) + 1;
        return { ok: true };
      }
    }
    return { ok: false };
  }
  async createCustomFood(ownerId: string, input: Record<string, unknown>) {
    const id = crypto.randomUUID();
    this.customFoods.set(id, { ...input, id, ownerId });
    return { id };
  }
  async listCustomFoods(ownerId: string) {
    return [...this.customFoods.values()].filter(c => c.ownerId === ownerId);
  }
  async recordGuestMigration(ownerId: string, clientMigrationId: string, counts: Record<string, number>) {
    const key = ownerId + ":" + clientMigrationId;
    if (this.migrations.has(key)) return this.migrations.get(key)!;
    const id = crypto.randomUUID();
    const v = { id };
    void counts;
    this.migrations.set(key, v);
    return v;
  }
}