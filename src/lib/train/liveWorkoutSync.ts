import { hashValue } from "../hash";
import type { RestRequest } from "../sync/client";
import { isActiveBody, type ActiveBody, type ActiveSet, type ActiveWorkoutRow } from "./activeWorkout";
import { byId, type Draft, type Lift, type Training } from "./workout";

export interface LiveCheckpoint {
  owner: string;
  id: string;
  start: number;
  version: number;
  base: ActiveBody;
  agentAt?: number;
}

export function snapshot(draft: Draft): ActiveBody {
  return {
    name: draft.name, note: draft.note ?? "", unit: draft.unit,
    lifts: draft.lifts.map(l => {
      const ex = byId.get(l.slot.exerciseId)!;
      return {
        id: l.id, exerciseId: ex.id, name: ex.name, loadKind: ex.loadKind,
        supersetId: l.slot.supersetId ?? null, note: l.note ?? "",
        rows: l.rows.map(r => ({
          id: r.id, kind: r.kind, weight: r.weight, reps: r.reps, unit: r.unit ?? null, rest: r.rest, done: r.done ?? null,
        })),
      };
    }),
  };
}

export function checkpoint(owner: string, draft: Draft): LiveCheckpoint {
  return { owner, id: draft.id, start: draft.start, version: 0, base: snapshot(draft) };
}

// Replay unsent phone changes onto the account version. Never match by array
// position. A local deletion wins, as does work entered while an agent removed
// a row. Concurrent insertions survive in both directions.
function mergeList<T extends { id: string }>(base: T[], phone: T[], remote: T[], merge: (b: T, p: T, r: T) => T): T[] {
  const index = (list: T[]) => new Map(list.map(item => [item.id, item]));
  const b = index(base), p = index(phone), r = index(remote);
  const shared = (list: T[]) => list.map(x => x.id).filter(id => b.has(id) && p.has(id) && r.has(id));
  const sharedPhone = shared(phone);
  const reordered = shared(base).some((id, i) => id !== sharedPhone[i]);
  const order = reordered ? [...p.keys(), ...r.keys()] : [...r.keys(), ...p.keys()];
  const result: T[] = [];
  for (const id of new Set(order)) {
    const before = b.get(id), local = p.get(id), incoming = r.get(id);
    if (!before) result.push(local ?? incoming!);
    else if (local && incoming) result.push(merge(before, local, incoming));
    else if (local && hashValue(local) !== hashValue(before)) result.push(local);
  }
  return result;
}

function mergeSet(b: ActiveSet, p: ActiveSet, r: ActiveSet): ActiveSet {
  const loadChanged = p.weight !== b.weight || p.unit !== b.unit;
  return {
    id: p.id, weight: loadChanged ? p.weight : r.weight, unit: loadChanged ? p.unit : r.unit,
    reps: p.reps !== b.reps ? p.reps : r.reps,
    rest: p.rest !== b.rest ? p.rest : r.rest,
    kind: p.kind !== b.kind ? p.kind : r.kind,
    done: p.done !== b.done ? p.done : r.done,
  };
}

export function mergeDraft(draft: Draft, base: ActiveBody, remote: ActiveBody): Draft {
  const phone = snapshot(draft);
  // A Settings unit switch can cross an insertion. Keep the actual unit of
  // incoming loads instead of silently interpreting pounds as kilograms.
  const incoming = phone.unit === remote.unit ? remote.lifts : remote.lifts.map(l => ({
    ...l, rows: l.rows.map(r => r.weight && !r.unit ? { ...r, unit: remote.unit } : r),
  }));
  const lifts = mergeList(base.lifts, phone.lifts, incoming, (b, p, r) => ({
    ...p, note: p.note !== b.note ? p.note : r.note,
    rows: mergeList(b.rows, p.rows, r.rows, mergeSet),
  })).filter(l => l.rows.length > 0);
  const previous = new Map(draft.lifts.map(l => [l.id, l]));
  return {
    ...draft, note: phone.note !== base.note ? draft.note : remote.note || undefined,
    activeLiftId: lifts.some(l => l.id === draft.activeLiftId) ? draft.activeLiftId : undefined,
    reordered: draft.reordered || lifts.length !== draft.lifts.length || lifts.some((l, i) => l.id !== draft.lifts[i]?.id),
    lifts: lifts.map((l): Lift => {
      const old = previous.get(l.id);
      const rows = new Map(old?.rows.map(r => [r.id, r]));
      return {
        id: l.id, added: old ? old.added : true, note: l.note || undefined,
        slot: old?.slot ?? {
          id: l.id, exerciseId: l.exerciseId, supersetId: l.supersetId ?? undefined, role: "secondary",
          sets: l.rows.length, reps: { min: 6, max: 10 }, restSeconds: l.rows[0]?.rest ?? 90, targetRir: 2, progression: "double",
        },
        rows: l.rows.map(r => {
          const local = rows.get(r.id);
          return {
            ...local, id: r.id, kind: r.kind, weight: r.weight, unit: r.unit ?? undefined, reps: r.reps,
            rest: r.rest, done: r.done ?? undefined, autoLogged: r.done ? local?.autoLogged : undefined,
          };
        }),
      };
    }),
  };
}

export interface Editing { id: string; field: "weight" | "reps" }
function wouldInterrupt(before: Draft, after: Draft, editing?: Editing) {
  if (!editing) return false;
  const find = (d: Draft) => d.lifts.flatMap(l => l.rows).find(r => r.id === editing.id);
  const was = find(before), next = find(after);
  if (!was) return false;
  return !next || was[editing.field] !== next[editing.field] ||
    (editing.field === "weight" && was.unit !== next.unit) ||
    before.lifts.some((l, i) => l.id !== after.lifts[i]?.id);
}

type Update = (fn: (data: Training) => Training) => void;
export interface LiveClient {
  rest: RestRequest;
  read(): Training;
  update: Update;
  current(): boolean;
  editing(): Editing | "sheet" | undefined;
}

/** One serialized pass. A zero-row CAS asks the caller to read again.
 * Remote data and the baseline advance in the same React update. */
export async function syncLiveWorkout(client: LiveClient): Promise<"retry" | void> {
  const saved = client.read().liveWorkout;
  if (!saved || !isActiveBody(saved.base)) return;
  const filter = { owner_id: "eq." + saved.owner };
  const [row] = await client.rest("GET", "active_workouts", new URLSearchParams(filter), undefined, null) as ActiveWorkoutRow[];
  if (!client.current() || client.read().liveWorkout !== saved) return;
  const draft = client.read().draft;
  if (draft && draft.id !== saved.id) return;
  const same = row?.session_id === saved.id;
  if (row && row.owner_id !== saved.owner) return;
  const update = (fn: (data: Training) => Training) => client.update(data =>
    data.liveWorkout === saved && (!data.draft || data.draft.id === saved.id) ? fn(data) : data);
  if ((same && !row.body) || (row && !same && row.started_ms >= saved.start) || (!draft && !same)) {
    if (!draft) update(data => ({ ...data, liveWorkout: undefined }));
    return;
  }
  if (same && row.body && draft && row.edit_version !== saved.version) {
    const body = row.body;
    if (row.edit_version < saved.version || !isActiveBody(body) || body.lifts.some(l => !byId.has(l.exerciseId))) return;
    const editing = client.editing();
    if (editing === "sheet") return;
    const now = Date.now();
    update(data => {
      if (!data.draft) return data;
      const merged = mergeDraft(data.draft, saved.base, body);
      if (wouldInterrupt(data.draft, merged, editing)) return data;
      return { ...data, draft: merged, liveWorkout: {
        ...saved, version: row.edit_version, base: body, agentAt: row.source === "agent" ? now : saved.agentAt,
      } };
    });
    return;
  }
  const body = draft ? snapshot(draft) : null;
  if (same && body && hashValue(body) === hashValue(saved.base)) return;
  const write = {
    owner_id: saved.owner, session_id: saved.id, started_ms: saved.start,
    source: "phone", edit_version: (row?.edit_version ?? 0) + 1, body,
  };
  const [accepted] = row
    ? await client.rest("PATCH", "active_workouts", new URLSearchParams({
      ...filter, session_id: "eq." + row.session_id, edit_version: "eq." + row.edit_version,
    }), write, "return=representation")
    : await client.rest("POST", "active_workouts", new URLSearchParams(), write, "resolution=ignore-duplicates,return=representation");
  if (!client.current()) return;
  if (!accepted) return "retry";
  update(data => ({ ...data, liveWorkout: body ? { ...saved, base: body, version: write.edit_version } : undefined }));
}
