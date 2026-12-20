/** Per-user rolling minute and UTC day caps, a global daily spend cap and the USDA hourly budget.
 *
 *  Counters live in a Durable Object (`UsageLimiter`): one instance per user
 *  for request counts and one "global" instance for spend and USDA calls, so
 *  every increment is serialized. The ledger logic is plain TypeScript over a
 *  tiny storage interface, which keeps it testable without workerd. */

import type { LimiterNamespace } from "./env";

export type CappedRoute = "photo" | "type" | "coach";

export interface LedgerStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function utcHour(now: number): string {
  return new Date(now).toISOString().slice(0, 13);
}

export const BURST_CAP = { photo: 5, type: 10, coach: 10 } as const;
export type Admission = { ok: true; takenAt: number } |
  { ok: false; window: "minute" | "day"; limit: number; retryAfter: number };

interface DayCounts {
  day: string;
  counts: Partial<Record<CappedRoute, number>>;
  // The previous daily-only ledger has no recent timestamps. Keep its counts on upgrade.
  recent?: Partial<Record<CappedRoute, number[]>>;
}

export function untilMidnight(now: number): number {
  return Math.ceil((86_400_000 - now % 86_400_000) / 1000);
}

interface DaySpend { day: string; micros: number }
interface HourCount { hour: string; count: number }

export class UsageLedger {
  constructor(private readonly storage: LedgerStorage, private readonly clock: () => number = Date.now) {}

  // Serialize the entire read-modify-write even with a storage adapter that
  // doesn't provide Durable Object input gates (including the in-memory one).
  private pending = Promise.resolve();
  private update<T>(change: () => Promise<T>): Promise<T> {
    const result = this.pending.then(change);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  takeUser(route: CappedRoute, cap: number): Promise<Admission> {
    return this.update(async () => {
      const now = this.clock();
      const day = utcDay(now);
      const stored = await this.storage.get<DayCounts>("counts");
      const counts = stored?.day === day ? stored.counts : {};
      const used = counts[route] ?? 0;
      if (used >= cap) return { ok: false, window: "day", limit: cap, retryAfter: untilMidnight(now) };

      // A rolling minute also covers bursts straddling a minute or midnight boundary.
      const recent = stored?.recent ?? {};
      const times = (recent[route] ?? []).filter(t => t > now - 60_000);
      const limit = BURST_CAP[route];
      if (times.length >= limit) {
        return { ok: false, window: "minute", limit, retryAfter: Math.ceil((times[0] + 60_000 - now) / 1000) };
      }
      recent[route] = [...times, now];
      counts[route] = used + 1;
      await this.storage.put("counts", { day, counts, recent });
      return { ok: true, takenAt: now };
    });
  }

  releaseUser(route: CappedRoute, takenAt: number): Promise<void> {
    return this.update(async () => {
      const stored = await this.storage.get<DayCounts>("counts");
      if (!stored) return;
      if (stored.day === utcDay(takenAt) && stored.counts[route]) {
        stored.counts[route] = (stored.counts[route] ?? 0) - 1;
      }
      const times = stored.recent?.[route];
      const index = times?.indexOf(takenAt) ?? -1;
      if (times && index >= 0) times.splice(index, 1);
      await this.storage.put("counts", stored);
    });
  }

  reserveSpend(micros: number, capMicros: number): Promise<boolean> {
    return this.update(async () => {
      const day = utcDay(this.clock());
      const stored = await this.storage.get<DaySpend>("spend");
      const current: DaySpend = stored?.day === day ? stored : { day, micros: 0 };
      if (current.micros + micros > capMicros) return false;
      current.micros += Math.max(0, Math.ceil(micros));
      await this.storage.put("spend", current);
      return true;
    });
  }

  settleSpend(deltaMicros: number): Promise<void> {
    return this.update(async () => {
      const day = utcDay(this.clock());
      const stored = await this.storage.get<DaySpend>("spend");
      const current: DaySpend = stored?.day === day ? stored : { day, micros: 0 };
      current.micros = Math.max(0, current.micros + Math.ceil(deltaMicros));
      await this.storage.put("spend", current);
    });
  }

  takeUsda(cap: number): Promise<boolean> {
    return this.update(async () => {
      const hour = utcHour(this.clock());
      const stored = await this.storage.get<HourCount>("usda");
      const current: HourCount = stored?.hour === hour ? stored : { hour, count: 0 };
      if (current.count >= cap) return false;
      current.count += 1;
      await this.storage.put("usda", current);
      return true;
    });
  }

  async spentMicros(): Promise<number> {
    const stored = await this.storage.get<DaySpend>("spend");
    return stored?.day === utcDay(this.clock()) ? stored.micros : 0;
  }
}

/** What request handlers need. */
export interface Limiter {
  takeUser(userId: string, route: CappedRoute, cap: number): Promise<Admission>;
  releaseUser(userId: string, route: CappedRoute, takenAt: number): Promise<void>;
  reserveSpend(micros: number, capMicros: number): Promise<boolean>;
  settleSpend(deltaMicros: number): Promise<void>;
  takeUsda(cap: number): Promise<boolean>;
}

/** Durable Object: classic fetch interface so it needs no runtime-only imports. */
export class UsageLimiter {
  private readonly ledger: UsageLedger;

  constructor(state: { storage: LedgerStorage }) {
    this.ledger = new UsageLedger(state.storage);
  }

  async fetch(request: Request): Promise<Response> {
    const op = new URL(request.url).pathname.slice(1);
    const body = (await request.json().catch(() => ({}))) as { route?: CappedRoute; cap?: number; micros?: number; takenAt?: number };
    const cap = Number(body.cap ?? 0);
    const route = body.route === "photo" || body.route === "type" || body.route === "coach" ? body.route : null;
    let ok = true;
    if (op === "take-user" && route) return Response.json(await this.ledger.takeUser(route, cap));
    if (op === "release-user" && route && typeof body.takenAt === "number") await this.ledger.releaseUser(route, body.takenAt);
    else if (op === "reserve-spend") ok = await this.ledger.reserveSpend(Number(body.micros ?? 0), cap);
    else if (op === "settle-spend") await this.ledger.settleSpend(Number(body.micros ?? 0));
    else if (op === "take-usda") ok = await this.ledger.takeUsda(cap);
    else return new Response(null, { status: 404 });
    return Response.json({ ok });
  }
}

export function durableLimiter(namespace: LimiterNamespace): Limiter {
  const call = async <T>(name: string, op: string, body: Record<string, unknown>): Promise<T> => {
    const stub = namespace.get(namespace.idFromName(name));
    const response = await stub.fetch(`https://limiter/${op}`, { method: "POST", body: JSON.stringify(body) });
    if (!response.ok) throw new Error("Usage limiter unavailable");
    return await response.json() as T;
  };
  return {
    takeUser: (userId, route, cap) => call<Admission>(`user:${userId}`, "take-user", { route, cap }),
    releaseUser: async (userId, route, takenAt) => { await call(`user:${userId}`, "release-user", { route, takenAt }); },
    reserveSpend: (micros, cap) => call<{ ok: boolean }>("global", "reserve-spend", { micros, cap }).then(r => r.ok === true),
    settleSpend: async (micros) => { await call("global", "settle-spend", { micros }); },
    takeUsda: (cap) => call<{ ok: boolean }>("global", "take-usda", { cap }).then(r => r.ok === true),
  };
}

/** In-memory storage, for tests and the harness. */
export function memoryStorage(): LedgerStorage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T>(key: string) { return structuredClone(data.get(key)) as T | undefined; },
    async put<T>(key: string, value: T) { data.set(key, structuredClone(value)); },
  };
}

export function memoryLimiter(clock: () => number = Date.now): Limiter & { ledgers: Map<string, UsageLedger> } {
  const ledgers = new Map<string, UsageLedger>();
  const ledger = (name: string) => {
    let found = ledgers.get(name);
    if (!found) {
      found = new UsageLedger(memoryStorage(), clock);
      ledgers.set(name, found);
    }
    return found;
  };
  return {
    ledgers,
    takeUser: (userId, route, cap) => ledger(`user:${userId}`).takeUser(route, cap),
    releaseUser: (userId, route, takenAt) => ledger(`user:${userId}`).releaseUser(route, takenAt),
    reserveSpend: (micros, cap) => ledger("global").reserveSpend(micros, cap),
    settleSpend: (micros) => ledger("global").settleSpend(micros),
    takeUsda: (cap) => ledger("global").takeUsda(cap),
  };
}
