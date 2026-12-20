import { describe, expect, it } from "vitest";
import { readConfig } from "../src/env";
import { durableLimiter, memoryLimiter, memoryStorage, UsageLedger, UsageLimiter } from "../src/limits";

const caps = readConfig({ SUPABASE_URL: "" }).caps;
const noon = Date.parse("2026-12-19T12:00:00Z");

describe("per-user admission", () => {
  it.each([
    ["photo", 20, 5], ["type", 50, 10], ["coach", 40, 10],
  ] as const)("enforces the exact %s minute and day caps independently", async (route, daily, burst) => {
    let now = noon;
    const limiter = memoryLimiter(() => now);
    expect(caps[route]).toBe(daily);
    const take = (id = "a") => limiter.takeUser(id, route, caps[route]);
    for (let i = 0; i < daily; i++) {
      if (i && i % burst === 0) {
        now += 59_001;
        expect(await take()).toEqual({ ok: false, window: "minute", limit: burst, retryAfter: 1 });
        now += 999;
      }
      expect((await take()).ok).toBe(true);
    }
    expect(await take()).toEqual({ ok: false, window: "day", limit: daily, retryAfter: 43_200 - (now - noon) / 1000 });
    expect((await take("b")).ok).toBe(true);
    expect((await limiter.takeUser("a", route === "coach" ? "type" : "coach", 1)).ok).toBe(true);
    now = Date.parse("2026-12-20T00:00:00Z");
    expect((await take()).ok).toBe(true);
  });

  it("admits at most one burst and one spend budget under concurrent requests", async () => {
    const limiter = memoryLimiter(() => noon);
    const photos = await Promise.all(Array.from({ length: 30 }, () => limiter.takeUser("a", "photo", 20)));
    expect(photos.filter(result => result.ok)).toHaveLength(5);
    const reservations = await Promise.all(Array.from({ length: 30 }, () => limiter.reserveSpend(250_000, caps.globalSpendMicros)));
    expect(reservations.filter(Boolean)).toHaveLength(20);
  });

  it("keeps rolling timestamps across UTC midnight and releases only the original day", async () => {
    let now = Date.parse("2026-12-19T23:59:59.100Z");
    const ledger = new UsageLedger(memoryStorage(), () => now);
    const previous = now;
    for (let i = 0; i < 5; i++) await ledger.takeUser("photo", 20);
    now += 1000;
    expect(await ledger.takeUser("photo", 1)).toMatchObject({ ok: false, retryAfter: 59 });
    await ledger.releaseUser("photo", previous);
    expect((await ledger.takeUser("photo", 1)).ok).toBe(true);
    await ledger.releaseUser("photo", previous);
    expect(await ledger.takeUser("photo", 1)).toMatchObject({ ok: false, window: "day" });
  });

  it("preserves counts from the previous daily-only storage format", async () => {
    const storage = memoryStorage();
    await storage.put("counts", { day: "2026-12-19", counts: { type: 49 } });
    const ledger = new UsageLedger(storage, () => noon);
    expect((await ledger.takeUser("type", 50)).ok).toBe(true);
    expect(await ledger.takeUser("type", 50)).toMatchObject({ ok: false, window: "day" });
  });

  it("round-trips admission, denial, release and global spend through the Durable Object", async () => {
    const objects = new Map<string, UsageLimiter>();
    const limiter = durableLimiter({
      idFromName: name => name,
      get(id) {
        const name = String(id);
        if (!objects.has(name)) objects.set(name, new UsageLimiter({ storage: memoryStorage() }));
        return { fetch: (url, init) => objects.get(name)!.fetch(new Request(url, init)) };
      },
    });
    const taken = await limiter.takeUser("a", "photo", 20);
    if (!taken.ok) throw new Error("unexpected denial");
    for (let i = 1; i < 5; i++) await limiter.takeUser("a", "photo", 20);
    expect(await limiter.takeUser("a", "photo", 20)).toMatchObject({ ok: false, window: "minute", limit: 5 });
    await limiter.releaseUser("a", "photo", taken.takenAt);
    expect((await limiter.takeUser("a", "photo", 20)).ok).toBe(true);
    expect(caps.globalSpendMicros).toBe(5_000_000);
    expect(await limiter.reserveSpend(5_000_000, caps.globalSpendMicros)).toBe(true);
    expect(await limiter.reserveSpend(1, caps.globalSpendMicros)).toBe(false);
    await limiter.settleSpend(-10);
    expect(await limiter.reserveSpend(10, caps.globalSpendMicros)).toBe(true);
  });
});
