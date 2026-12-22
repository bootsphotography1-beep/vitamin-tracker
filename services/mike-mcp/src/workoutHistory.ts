/** Saved workouts in the words an agent needs. Volume and personal records follow the app's own rules (src/lib/train). */
import {
  countedSets,
  epleyE1rm,
  isCompletedWorkingSet,
  isPlanBody,
  isSessionBody,
  LB_TO_KG,
  liveSessions,
  round,
  sessionMinutes,
  sessionPRs,
  sessionVolume,
  toKg,
  TRAIN_EXERCISES,
  type CustomPlan,
  type LiftRecord,
  type LoggedSet,
  type WorkoutSession,
} from "./app";

export interface History {
  /** Finished workouts, oldest first. */
  sessions: WorkoutSession[];
  nameOf(exerciseId: string): string;
}

const CATALOGUE_NAMES = new Map(TRAIN_EXERCISES.map((e) => [e.id, e.name] as const));

/** Bodies as stored; anything Train itself could not read is left out. */
export function historyFrom(sessionBodies: unknown[], exerciseBodies: unknown[]): History {
  const own = new Map<string, string>();
  for (const e of exerciseBodies as { id?: unknown; name?: unknown }[]) if (typeof e?.id === "string" && typeof e.name === "string") own.set(e.id, e.name);
  const sessions = liveSessions(sessionBodies.filter(isSessionBody) as WorkoutSession[]).sort((a, b) => (a.endedAt! < b.endedAt! ? -1 : 1));
  return { sessions, nameOf: (id) => CATALOGUE_NAMES.get(id) ?? own.get(id) ?? "Unknown exercise" };
}

export function plansFrom(bodies: unknown[]): CustomPlan[] {
  return bodies.filter(isPlanBody) as CustomPlan[];
}

const whole = (kg: number) => ({ volume_kg: Math.round(kg), volume_lb: Math.round(kg / LB_TO_KG) });
const weightOf = (set: LoggedSet) => (set.load ? { weight: set.load.amount, unit: set.load.unit } : { weight: null });
/** "60 kg x 8", "bodyweight x 12", with the kind when it isn't a normal working set. */
const setLine = (set: LoggedSet) => `${set.load ? `${set.load.amount} ${set.load.unit}` : "bodyweight"} x ${set.reps}${set.kind === "working" ? "" : ` (${set.kind})`}`;

/** One line per workout: enough to talk about a week without reading every field. */
export function workoutSummary(s: WorkoutSession, h: History) {
  return {
    workout_id: s.id,
    date: s.date,
    name: s.name ?? null,
    minutes: sessionMinutes(s) || null,
    sets: s.exercises.reduce((n, e) => n + countedSets(e.sets).length, 0),
    ...whole(sessionVolume(s, "kg")),
    ...(s.deload ? { lighter_week: true } : {}),
    ...(s.note ? { note: s.note } : {}),
    exercises: s.exercises.map((e) => ({ exercise: h.nameOf(e.exerciseId), sets: e.sets.map(setLine) })),
  };
}

const recordOut = (r: LiftRecord, h: History) => ({
  exercise: h.nameOf(r.exerciseId),
  record: r.kind === "heaviest" ? "heaviest weight" : r.basis === "set" ? "best set volume" : "best session volume",
  value_kg: round(r.value, 1),
  previous_kg: round(r.previous, 1),
  set: setLine(r.set),
});

export function workoutDetail(s: WorkoutSession, h: History) {
  const earlier = h.sessions.filter((x) => x.endedAt! < s.endedAt!);
  return {
    workout_id: s.id,
    date: s.date,
    name: s.name ?? null,
    started_at: s.startedAt,
    ended_at: s.endedAt,
    minutes: sessionMinutes(s) || null,
    ...whole(sessionVolume(s, "kg")),
    ...(s.deload ? { lighter_week: true } : {}),
    ...(s.note ? { note: s.note } : {}),
    exercises: s.exercises.map((e) => ({
      exercise: h.nameOf(e.exerciseId),
      exercise_id: e.exerciseId,
      ...(e.note ? { note: e.note } : {}),
      sets: e.sets.map((set) => ({ kind: set.kind, ...weightOf(set), reps: set.reps, ...(set.rir !== undefined ? { reps_in_reserve: set.rir } : {}), ...(set.pain ? { marked_painful: true } : {}) })),
    })),
    records_set: sessionPRs(s, earlier).map((r) => recordOut(r, h)),
  };
}

const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The exercises in this history that a name or id could mean. One exact match wins over partial ones. */
export function matchExercise(query: string, h: History): string[] {
  const done = [...new Set(h.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)))];
  if (done.includes(query)) return [query];
  const wanted = plain(query);
  const exact = done.filter((id) => plain(h.nameOf(id)) === wanted);
  if (exact.length) return exact;
  const words = wanted.split(" ").filter(Boolean);
  return words.length ? done.filter((id) => words.every((w) => ` ${plain(h.nameOf(id))}`.includes(` ${w}`))) : [];
}

const workingSets = (s: WorkoutSession, id: string) => s.exercises.filter((e) => e.exerciseId === id).flatMap((e) => e.sets).filter(isCompletedWorkingSet);

/** Best working sets of one exercise over the whole history. Loads compare in kg, as in the app. */
export function recordsFor(id: string, h: History) {
  type Best = { value: number; set: LoggedSet; session: WorkoutSession };
  let heaviest = null as Best | null, oneRep = null as Best | null, volume = null as Best | null, reps = null as Best | null;
  let last = "", times = 0;
  for (const session of h.sessions) {
    const sets = workingSets(session, id);
    if (!sets.length) continue;
    times += 1;
    last = session.date > last ? session.date : last;
    for (const set of sets) {
      const kg = set.load && set.load.amount > 0 ? toKg(set.load) : 0;
      if (!kg) {
        if (set.reps > (reps?.value ?? 0)) reps = { value: set.reps, set, session };
        continue;
      }
      if (kg > (heaviest?.value ?? 0) || (kg === heaviest?.value && set.reps > heaviest.set.reps)) heaviest = { value: kg, set, session };
      const e1rm = epleyE1rm(kg, set.reps) ?? 0;
      if (e1rm > (oneRep?.value ?? 0)) oneRep = { value: e1rm, set, session };
      if (kg * set.reps > (volume?.value ?? 0)) volume = { value: kg * set.reps, set, session };
    }
  }
  const out = (b: Best | null) => b && { set: setLine(b.set), date: b.session.date, workout_id: b.session.id };
  const kgAndLb = (b: Best | null) => b && { value_kg: round(b.value, 1), value_lb: round(b.value / LB_TO_KG, 1), ...out(b) };
  return {
    exercise: h.nameOf(id),
    exercise_id: id,
    workouts: times,
    last_done: last || null,
    heaviest_weight: kgAndLb(heaviest),
    estimated_one_rep_max: kgAndLb(oneRep),
    best_set_volume: kgAndLb(volume),
    ...(reps ? { most_bodyweight_reps: { value: reps.value, ...out(reps) } } : {}),
  };
}

/** Records of every exercise in the history, most recently done first. */
export function allRecords(h: History) {
  const ids = [...new Set(h.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)))];
  return ids.map((id) => recordsFor(id, h)).filter((r) => r.workouts > 0).sort((a, b) => (a.last_done! < b.last_done! ? 1 : a.last_done! > b.last_done! ? -1 : 0));
}

/** One exercise, workout by workout, newest first. */
export function exerciseSessions(id: string, h: History, limit: number) {
  return h.sessions.filter((s) => s.exercises.some((e) => e.exerciseId === id && e.sets.length)).slice(-limit).reverse().map((s) => {
    const mine = s.exercises.filter((e) => e.exerciseId === id);
    const best = Math.max(0, ...workingSets(s, id).map((set) => (set.load ? epleyE1rm(toKg(set.load), set.reps) ?? 0 : 0)));
    const notes = mine.map((e) => e.note).filter(Boolean);
    return {
      date: s.date,
      workout_id: s.id,
      sets: mine.flatMap((e) => e.sets.map(setLine)),
      ...whole(sessionVolume({ ...s, exercises: mine }, "kg")),
      estimated_one_rep_max_kg: best ? round(best, 1) : null,
      ...(notes.length ? { note: notes.join(" / ") } : {}),
    };
  });
}

export function planOut(p: CustomPlan, h: History) {
  return {
    routine_id: p.id,
    name: p.name,
    ...(p.note ? { note: p.note } : {}),
    updated_at: p.updatedAt,
    exercises: p.exercises.map((e) => ({
      exercise: h.nameOf(e.exerciseId),
      ...(e.note ? { note: e.note } : {}),
      // planned amounts are typed text and may be left blank
      sets: e.sets.map((s) => ({ weight: s.weight.trim() ? `${s.weight.trim()} ${p.unit}` : null, reps: s.reps.trim() || null, rest_seconds: s.rest })),
    })),
  };
}
