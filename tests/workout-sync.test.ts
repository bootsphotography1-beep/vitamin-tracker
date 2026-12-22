import { beforeEach, describe, expect, it } from "vitest";
import { SyncError, type KeyValueStore } from "../src/lib/sync";
import type { RestRequest } from "../src/lib/sync/client";
import type { CustomPlan } from "../src/lib/train/plans";
import type { WorkoutSession } from "../src/lib/train/types";
import { customExercise, initialTraining, type Training } from "../src/lib/train/workout";
import type { WorkoutItemRow } from "../src/lib/train/workoutItems";
import { createWorkoutSync, WORKOUT_SYNC_KEY } from "../src/lib/train/workoutSync";

const A = "a1000000-0000-4000-8000-000000000001";
const B = "b1000000-0000-4000-8000-000000000002";

/** The rules of 20261222010000_workout_sync.sql, in memory. */
class Account {
  flags = new Map<string, { enabled: boolean; enabled_at: string | null }>();
  rows: WorkoutItemRow[] = [];
  calls: string[] = [];
  down = false;
  missing = false;
  refuse: ((row: WorkoutItemRow) => boolean) | null = null;
  private tick = Date.parse("2026-12-22T10:00:00Z");
  private stamp() { return new Date(this.tick += 1000).toISOString(); }

  as(owner: string): RestRequest {
    return async (method, table, query, body) => {
      this.calls.push(`${method} ${table}`);
      if (this.down) throw new SyncError("network", "offline");
      if (this.missing) throw new SyncError("client", "missing", 404, "PGRST205");
      if (table === "workout_sync") {
        if (method === "GET") return this.flags.has(owner) ? [structuredClone(this.flags.get(owner)!)] : [];
        const { enabled } = body as { enabled: boolean };
        const old = this.flags.get(owner);
        this.flags.set(owner, { enabled, enabled_at: enabled && !old?.enabled ? this.stamp() : old?.enabled_at ?? null });
        if (!enabled) this.rows = this.rows.filter(r => r.owner_id !== owner);
        return [this.flags.get(owner)!];
      }
      if (method === "GET") {
        const from = query.get("updated_at")?.slice(4);
        return structuredClone(this.rows.filter(r => r.owner_id === owner && (!from || r.updated_at! >= from))
          .sort((x, y) => (x.updated_at! < y.updated_at! ? -1 : 1)).slice(0, Number(query.get("limit"))));
      }
      if (!this.flags.get(owner)?.enabled) throw new SyncError("forbidden", "off", 403, "42501");
      const incoming = JSON.parse(JSON.stringify(body)) as WorkoutItemRow[];
      if (incoming.some(r => this.refuse?.(r))) throw new SyncError("client", "check", 400, "23514");
      return incoming.flatMap(row => {
        expect(row.owner_id).toBe(owner);
        expect(Object.keys(row).sort()).toEqual(["body", "deleted_at", "edit_version", "item_id", "kind", "local_date", "owner_id"]);
        if (row.deleted_at) expect(row.body).toEqual({});
        const i = this.rows.findIndex(r => r.owner_id === owner && r.kind === row.kind && r.item_id === row.item_id);
        if (i >= 0 && row.edit_version <= this.rows[i].edit_version) return [];
        const stored = { ...row, updated_at: this.stamp() };
        if (i >= 0) this.rows[i] = stored; else this.rows.push(stored);
        return [stored];
      });
    };
  }
  row(id: string) { return this.rows.find(r => r.item_id === id); }
}

function memory(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: k => void data.delete(k) };
}

/** One phone: its Train data, its storage and its sync. */
function device(account: Account, owner: string | null = A) {
  const store = memory();
  const make = () => createWorkoutSync({ store, read: () => d.data, apply: merge => { d.set(merge(d.data)); }, now: () => Date.parse(d.clock) });
  const d = {
    store, data: initialTraining() as Training, clock: "2026-12-22T10:00:00Z", sync: null as unknown as ReturnType<typeof make>,
    set(next: Training) { const old = d.data; d.data = next; d.sync.observe(old, next); },
    session: (id: string) => d.data.sessions.find(s => s.id === id),
    relaunch() { d.sync = make(); if (owner) d.sync.setAccount({ id: owner, rest: account.as(owner) }); },
  };
  d.relaunch();
  return d;
}

const at = (day: string, time = "09:00") => `2026-12-${day}T${time}:00.000Z`;
function session(id: string, day = "20", reps = 8, updatedAt = at(day)): WorkoutSession {
  return { id, name: "Push", startedAt: at(day, "08:00"), endedAt: at(day), date: `2026-12-${day}`, deload: false, updatedAt, editVersion: 1, deletedAt: null,
    exercises: [{ exerciseId: "barbell-bench-press", sets: [{ id: `${id}-1`, kind: "working", load: { amount: 60, unit: "kg" }, reps, completedAt: at(day) }] }] };
}
const plan = (id: string, name = "Upper", updatedAt = at("20")): CustomPlan =>
  ({ id, name, unit: "kg", createdAt: at("20"), updatedAt, exercises: [{ id: "e", exerciseId: "barbell-bench-press", sets: [{ id: "s", weight: "60", reps: "8", rest: 90 }] }] });

let cloud: Account;
beforeEach(() => { cloud = new Account(); });

describe("workout sync is opt-in", () => {
  it("makes no request while it is off, or when nobody is signed in", async () => {
    const phone = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1")] });
    await phone.sync.run();
    const guest = device(cloud, null);
    await guest.sync.turnOn();
    await guest.sync.run();
    expect(cloud.calls).toEqual([]);
    expect(phone.sync.view()).toMatchObject({ available: true, on: false, phase: "off" });
    expect(guest.sync.view()).toMatchObject({ available: false, on: false });
  });

  it("saves finished workouts, routines and custom exercises, but not drafts, settings or Apple Health workouts", async () => {
    const phone = device(cloud);
    const own = customExercise({ name: "Sled push", primary: "quads", equipment: "machine" }, "custom-sled")!;
    phone.set({ ...phone.data, sessions: [session("s1"), { ...session("s2"), endedAt: null }, session("health:123")], plans: [plan("p1")], customExercises: [own] });
    await phone.sync.turnOn();
    expect(cloud.rows.map(r => `${r.kind}:${r.item_id}:${r.edit_version}`).sort()).toEqual(["exercise:custom-sled:1", "routine:p1:1", "session:s1:1"]);
    expect(cloud.row("s1")!.local_date).toBe("2026-12-20");
    expect(JSON.stringify(cloud.rows)).not.toContain("restTimerSound");
    expect(phone.sync.view()).toMatchObject({ on: true, phase: "synced" });
  });

  it("deletes the account copy when turned off, keeps the device copy, and first brings back what only the account had", async () => {
    const phone = device(cloud), tablet = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1")] });
    await phone.sync.turnOn();
    await tablet.sync.turnOn();
    tablet.set({ ...tablet.data, sessions: [...tablet.data.sessions, session("s2", "21")] });
    await tablet.sync.run();
    expect(await phone.sync.turnOff()).toBe(true);
    expect(cloud.rows).toEqual([]);
    expect(phone.data.sessions.map(s => s.id)).toEqual(["s1", "s2"]);
    expect(phone.sync.view()).toMatchObject({ on: false, phase: "off", failed: null });
    // The other device finds out on its next run, keeps its workouts and sends nothing back.
    await tablet.sync.run();
    expect(tablet.sync.view().on).toBe(false);
    expect(tablet.data.sessions).toHaveLength(2);
    expect(cloud.rows).toEqual([]);
  });

  it("stays on and says so when turning it off can't reach the account", async () => {
    const phone = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1")] });
    await phone.sync.turnOn();
    cloud.down = true;
    expect(await phone.sync.turnOff()).toBe(false);
    expect(phone.sync.view()).toMatchObject({ on: true, failed: "off" });
    expect(cloud.rows).toHaveLength(1);
  });

  it("stays off when it can't be turned on, and says when the tables don't exist yet", async () => {
    const phone = device(cloud);
    cloud.down = true;
    await phone.sync.turnOn();
    expect(phone.sync.view()).toMatchObject({ on: false, failed: "on" });
    cloud.down = false; cloud.missing = true;
    await phone.sync.turnOn();
    expect(phone.sync.view()).toMatchObject({ on: false, phase: "unavailable", failed: null });
  });
});

describe("two devices", () => {
  async function pair() {
    const phone = device(cloud), tablet = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1")], plans: [plan("p1")] });
    await phone.sync.turnOn();
    await tablet.sync.turnOn();
    return { phone, tablet };
  }

  it("load each other's workouts, and a second run sends nothing", async () => {
    const { phone, tablet } = await pair();
    expect(tablet.data.sessions).toEqual(phone.data.sessions);
    expect(tablet.data.plans).toEqual(phone.data.plans);
    cloud.calls = [];
    await tablet.sync.run();
    await phone.sync.run();
    expect(cloud.calls.filter(c => c.startsWith("POST"))).toEqual([]);
  });

  it("pass on an edit, a removed workout, its undo, and a removed routine", async () => {
    const { phone, tablet } = await pair();
    phone.set({ ...phone.data, sessions: [{ ...session("s1", "20", 10, at("22", "11:00")), editVersion: 2 }] });
    await phone.sync.run(); await tablet.sync.run();
    expect(tablet.session("s1")!.exercises[0].sets[0].reps).toBe(10);

    const gone = at("22", "12:00");
    tablet.set({ ...tablet.data, sessions: tablet.data.sessions.map(s => ({ ...s, deletedAt: gone, updatedAt: gone })), plans: [] });
    tablet.clock = gone;
    await tablet.sync.run(); await phone.sync.run();
    expect(cloud.row("s1")).toMatchObject({ body: {}, deleted_at: gone });
    expect(phone.session("s1")!.deletedAt).toBe(gone);
    expect(phone.data.plans).toEqual([]);

    tablet.set({ ...tablet.data, sessions: tablet.data.sessions.map(s => ({ ...s, deletedAt: null, updatedAt: at("22", "12:01") })), plans: [plan("p1")] });
    await tablet.sync.run(); await phone.sync.run();
    expect(phone.session("s1")!.deletedAt).toBeNull();
    expect(phone.data.plans.map(p => p.id)).toEqual(["p1"]);
  });

  it("keep the later of two edits, whichever device syncs first", async () => {
    for (const phoneFirst of [true, false]) {
      cloud = new Account();
      const { phone, tablet } = await pair();
      phone.set({ ...phone.data, sessions: [session("s1", "20", 11, at("22", "11:00"))] });
      tablet.set({ ...tablet.data, sessions: [session("s1", "20", 12, at("22", "11:30"))] });
      const order = phoneFirst ? [phone, tablet, phone] : [tablet, phone, tablet];
      for (const d of order) await d.sync.run();
      expect(phone.session("s1")!.exercises[0].sets[0].reps, String(phoneFirst)).toBe(12);
      expect(tablet.session("s1")!.exercises[0].sets[0].reps, String(phoneFirst)).toBe(12);
      expect(cloud.row("s1")!.body).toEqual(phone.session("s1"));
    }
  });

  it("start over when it was turned off and on again elsewhere, so nothing is left out", async () => {
    const { phone, tablet } = await pair();
    tablet.set({ ...tablet.data, sessions: [...tablet.data.sessions, session("s2", "21")] });
    await tablet.sync.run();
    cloud.flags.set(A, { enabled: true, enabled_at: "2026-12-23T00:00:00Z" });
    cloud.rows = [];
    await phone.sync.run(); await tablet.sync.run();
    expect(cloud.rows.map(r => r.item_id).sort()).toEqual(["p1", "s1", "s2"]);
  });
});

describe("the account copy is safe", () => {
  it("a wiped or replaced store is filled back from the account, never read as a removal", async () => {
    const phone = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1"), session("s2", "21")], plans: [plan("p1")] });
    await phone.sync.turnOn();
    phone.data = initialTraining();
    phone.relaunch();
    await phone.sync.run();
    expect(phone.data.sessions.map(s => s.id).sort()).toEqual(["s1", "s2"]);
    expect(phone.data.plans).toHaveLength(1);
    expect(cloud.rows.every(r => r.deleted_at === null && r.edit_version === 1)).toBe(true);
  });

  it("an older copy here never replaces a newer one there", async () => {
    const phone = device(cloud);
    const old = session("s1");
    phone.set({ ...phone.data, sessions: [old] });
    await phone.sync.turnOn();
    phone.set({ ...phone.data, sessions: [session("s1", "20", 12, at("22"))] });
    await phone.sync.run();
    phone.data = { ...phone.data, sessions: [old] }; // e.g. another tab wrote its stale copy
    await phone.sync.run();
    expect(phone.session("s1")!.exercises[0].sets[0].reps).toBe(12);
    expect(cloud.row("s1")!.edit_version).toBe(2);
  });

  it("a second person on the same device never receives the first person's workouts", async () => {
    const phone = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1")] });
    await phone.sync.turnOn();
    phone.sync.setAccount({ id: B, rest: cloud.as(B) });
    expect(phone.sync.view()).toMatchObject({ available: true, on: false });
    await phone.sync.run();
    phone.set({ ...phone.data, sessions: [...phone.data.sessions, session("s2", "21")] });
    await phone.sync.turnOn();
    expect(cloud.rows.filter(r => r.owner_id === B).map(r => r.item_id)).toEqual(["s2"]);
    // …and the first person's copy is as it was, and still theirs to continue.
    phone.sync.setAccount({ id: A, rest: cloud.as(A) });
    await phone.sync.turnOn();
    expect(cloud.rows.filter(r => r.owner_id === A).map(r => r.item_id)).toEqual(["s1"]);
  });

  it("a change made while a run is under way is kept and sent", async () => {
    const phone = device(cloud), tablet = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1")] });
    await phone.sync.turnOn(); await tablet.sync.turnOn();
    phone.set({ ...phone.data, sessions: [session("s1", "20", 9, at("22", "11:00"))] });
    await phone.sync.run();
    const running = tablet.sync.run();
    tablet.set({ ...tablet.data, sessions: [session("s1", "20", 15, at("22", "13:00"))] });
    await running;
    await tablet.sync.run();
    expect(cloud.row("s1")!.body).toMatchObject({ exercises: [{ sets: [{ reps: 15 }] }] });
  });

  it("one workout the account refuses doesn't hold back the others, and unreadable rows are ignored", async () => {
    const phone = device(cloud);
    cloud.refuse = row => row.item_id === "s2";
    phone.set({ ...phone.data, sessions: [session("s1"), session("s2"), session("s3")] });
    await phone.sync.turnOn();
    expect(cloud.rows.map(r => r.item_id).sort()).toEqual(["s1", "s3"]);
    cloud.rows.push({ ...cloud.rows[0], item_id: "bad", body: { id: "bad", exercises: "?" }, updated_at: "2026-12-22T12:00:00Z" });
    await phone.sync.run();
    expect(phone.data.sessions.map(s => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(phone.sync.view().phase).toBe("synced");
  });

  it("offline keeps everything and catches up; more than one page and one batch arrive whole", async () => {
    const phone = device(cloud);
    await phone.sync.turnOn();
    cloud.down = true;
    phone.set({ ...phone.data, sessions: Array.from({ length: 1203 }, (_, i) => session(`s${i}`)) });
    await phone.sync.run();
    expect(phone.sync.view().phase).toBe("waiting");
    cloud.down = false;
    await phone.sync.run();
    const tablet = device(cloud);
    await tablet.sync.turnOn();
    expect(tablet.data.sessions).toHaveLength(1203);
  });

  it("erasing the device forgets the baseline and stops", async () => {
    const phone = device(cloud);
    phone.set({ ...phone.data, sessions: [session("s1")], plans: [plan("p1")] });
    await phone.sync.turnOn();
    phone.store.data.clear();
    phone.sync.reset();
    phone.set(initialTraining());
    cloud.calls = [];
    await phone.sync.run();
    expect(cloud.calls).toEqual([]);
    expect(phone.store.data.has(WORKOUT_SYNC_KEY)).toBe(false);
  });
});
