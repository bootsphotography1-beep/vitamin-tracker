import type {
  ExerciseSlot,
  Exposure,
  LoggedSet,
  NextTarget,
  ProgressState,
  TypedLoad,
  WeightUnit,
  WorkoutSession,
} from "./types";

export const LB_TO_KG = 0.45359237;
const EPS = 1e-9;

export interface LiftRecord {
  exerciseId: string;
  kind: "heaviest" | "volume";
  basis: "load" | "set" | "session";
  value: number;
  previous: number;
  set: LoggedSet;
}

interface ExposureRecord {
  exposure: Exposure;
  session: WorkoutSession;
  workingSets: LoggedSet[];
  topLoad: TypedLoad | null;
  historyIndex: number;
}

function roundClean(value: number): number {
  return Math.round(value * 1e8) / 1e8;
}

export function toKg(load: TypedLoad): number {
  return load.unit === "kg" ? load.amount : load.amount * LB_TO_KG;
}

function loadInUnit(load: TypedLoad, unit: WeightUnit): number {
  if (load.unit === unit) return load.amount;
  return unit === "kg" ? load.amount * LB_TO_KG : load.amount / LB_TO_KG;
}

function roundToIncrement(value: number, increment: number): number {
  if (increment <= 0) return roundClean(value);
  return roundClean(Math.round(value / increment) * increment);
}

function addIncrement(amount: number, increment: number): number {
  return roundClean(amount + increment);
}

function resetLoadAmount(amount: number, increment: number): number {
  if (amount <= 0) return 0;
  const raw = amount * 0.9;
  if (increment <= 0) return roundClean(raw);
  let rounded = roundToIncrement(raw, increment);
  if (rounded >= amount && amount >= increment) {
    rounded = roundClean(amount - increment);
  }
  return Math.max(0, rounded);
}

function formatTargetLoad(
  topLoad: TypedLoad | null,
  unit: WeightUnit,
  increment: number,
): TypedLoad | null {
  if (!topLoad) return null;
  if (topLoad.unit === unit) {
    return { amount: roundClean(topLoad.amount), unit };
  }
  const converted = loadInUnit(topLoad, unit);
  return {
    amount: increment > 0 ? roundToIncrement(converted, increment) : roundClean(converted),
    unit,
  };
}

function isValidSession(session: WorkoutSession): boolean {
  return session.deletedAt === null && session.endedAt !== null && session.endedAt.trim().length > 0;
}

export function isCompletedWorkingSet(set: LoggedSet): boolean {
  return set.kind === "working" && set.completedAt.trim().length > 0 && set.reps > 0;
}

function isCompletedLoadedWorkingSet(set: LoggedSet): boolean {
  return (
    isCompletedWorkingSet(set) &&
    set.load !== null &&
    Number.isFinite(set.load.amount) &&
    set.load.amount > 0
  );
}

function getExerciseSets(session: Pick<WorkoutSession, "exercises">, exerciseId: string): LoggedSet[] {
  const sets: LoggedSet[] = [];
  for (const ex of session.exercises) {
    if (ex.exerciseId === exerciseId) {
      for (const s of ex.sets) {
        sets.push(s);
      }
    }
  }
  return sets;
}

/** Epley estimated 1RM for <= 12 reps; returns null above 12 reps or for invalid input. */
export function epleyE1rm(loadKg: number, reps: number): number | null {
  if (!Number.isFinite(loadKg) || loadKg <= 0 || !Number.isFinite(reps) || reps <= 0 || reps > 12) {
    return null;
  }
  if (reps === 1) return loadKg;
  return loadKg * (1 + reps / 30);
}

function daysBetween(dateA: string, dateB: string): number {
  const toUtcDays = (date: string): number => {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
    if (match) {
      return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000;
    }
    const parsed = Date.parse(date);
    return Number.isNaN(parsed) ? 0 : parsed / 86_400_000;
  };
  return Math.round(toUtcDays(dateB) - toUtcDays(dateA));
}

function exerciseBests(exerciseId: string, validHistory: readonly WorkoutSession[]) {
  let prevBestLoadKg = 0;
  let prevBestSetVolKg = 0;
  let prevBestSessionVolKg = 0;

  for (const past of validHistory) {
    const pastSets = getExerciseSets(past, exerciseId).filter(isCompletedLoadedWorkingSet);
    if (pastSets.length === 0) continue;

    let pastSessionVol = 0;
    for (const s of pastSets) {
      const kg = toKg(s.load!);
      const vol = kg * s.reps;
      pastSessionVol += vol;
      if (kg > prevBestLoadKg) prevBestLoadKg = kg;
      if (vol > prevBestSetVolKg) prevBestSetVolKg = vol;
    }
    if (pastSessionVol > prevBestSessionVolKg) {
      prevBestSessionVolKg = pastSessionVol;
    }
  }

  return { load: prevBestLoadKg, set: prevBestSetVolKg, session: prevBestSessionVolKg };
}

/** Replay completed rows in logging order, irrespective of card order. Load
 * and set volume can be beaten repeatedly. Total volume crosses its previous
 * best once. As in sessionPRs, a first workout establishes the baseline. */
export function liveSetRecords(draftId: string, history: readonly WorkoutSession[], exercises: WorkoutSession["exercises"]) {
  const validHistory = history.filter(h => isValidSession(h) && h.id !== draftId);
  const records = new Map<string, LiftRecord["basis"]>();
  const current = { exercises };
  for (const id of new Set(exercises.map(e => e.exerciseId))) {
    const sets = getExerciseSets(current, id).filter(isCompletedLoadedWorkingSet);
    if (!sets.length) continue;
    const best = exerciseBests(id, validHistory);
    if (!best.load) continue;
    let volume = 0;
    sets.sort((a, b) => a.completedAt.localeCompare(b.completedAt) || a.id.localeCompare(b.id));
    for (const set of sets) {
      const kg = toKg(set.load!);
      const work = kg * set.reps;
      if (kg > best.load + EPS) records.set(set.id, "load");
      else if (work > best.set + EPS) records.set(set.id, "set");
      else if (volume <= best.session + EPS && volume + work > best.session + EPS) records.set(set.id, "session");
      best.load = Math.max(best.load, kg);
      best.set = Math.max(best.set, work);
      volume += work;
    }
  }
  return records;
}

function exerciseRecordsAgainstHistory(
  exerciseId: string,
  session: WorkoutSession,
  validHistory: WorkoutSession[],
): LiftRecord[] {
  const currSets = getExerciseSets(session, exerciseId).filter(isCompletedLoadedWorkingSet);
  if (currSets.length === 0) return [];

  let bestLoadKg = -1;
  let bestLoadSet = currSets[0]!;
  let bestSetVolKg = -1;
  let bestSetVolSet = currSets[0]!;
  let sessionVolKg = 0;

  for (const s of currSets) {
    const kg = toKg(s.load!);
    const vol = kg * s.reps;
    sessionVolKg += vol;

    if (
      kg > bestLoadKg + EPS ||
      (Math.abs(kg - bestLoadKg) <= EPS && s.reps > bestLoadSet.reps)
    ) {
      bestLoadKg = kg;
      bestLoadSet = s;
    }

    if (
      vol > bestSetVolKg + EPS ||
      (Math.abs(vol - bestSetVolKg) <= EPS && kg > toKg(bestSetVolSet.load!) + EPS)
    ) {
      bestSetVolKg = vol;
      bestSetVolSet = s;
    }
  }

  const sessionVolSet = currSets[currSets.length - 1]!;

  const { load: prevBestLoadKg, set: prevBestSetVolKg, session: prevBestSessionVolKg } =
    exerciseBests(exerciseId, validHistory);

  const records: LiftRecord[] = [];

  if (bestLoadKg > prevBestLoadKg + EPS) {
    records.push({
      exerciseId,
      kind: "heaviest",
      basis: "load",
      value: roundClean(bestLoadKg),
      previous: roundClean(prevBestLoadKg),
      set: bestLoadSet,
    });
  }

  if (bestSetVolKg > prevBestSetVolKg + EPS) {
    records.push({
      exerciseId,
      kind: "volume",
      basis: "set",
      value: roundClean(bestSetVolKg),
      previous: roundClean(prevBestSetVolKg),
      set: bestSetVolSet,
    });
  }

  if (sessionVolKg > prevBestSessionVolKg + EPS) {
    records.push({
      exerciseId,
      kind: "volume",
      basis: "session",
      value: roundClean(sessionVolKg),
      previous: roundClean(prevBestSessionVolKg),
      set: sessionVolSet,
    });
  }

  return records;
}

export function newRecords(session: WorkoutSession, history: WorkoutSession[]): LiftRecord[] {
  if (!isValidSession(session)) return [];

  const validHistory = history.filter((h) => isValidSession(h) && h.id !== session.id);
  const seenExercises = new Set<string>();
  const records: LiftRecord[] = [];

  for (const ex of session.exercises) {
    if (seenExercises.has(ex.exerciseId)) continue;
    seenExercises.add(ex.exerciseId);
    const exerciseRecords = exerciseRecordsAgainstHistory(ex.exerciseId, session, validHistory);
    for (const rec of exerciseRecords) {
      records.push(rec);
    }
  }

  return records;
}

function collectActiveExposures(
  exerciseId: string,
  history: WorkoutSession[],
  plannedSets: number,
): ExposureRecord[] {
  const active: ExposureRecord[] = [];

  for (let idx = 0; idx < history.length; idx++) {
    const session = history[idx]!;
    if (!isValidSession(session) || session.deload) continue;

    const allSets = getExerciseSets(session, exerciseId);
    if (allSets.length === 0) continue;

    const workingSets = allSets.filter(isCompletedWorkingSet);
    if (workingSets.length === 0) continue;

    const completion = plannedSets > 0 ? Math.min(1, workingSets.length / plannedSets) : 1;
    if (completion < 0.5 - EPS) continue;

    const loadedWorkingSets = workingSets.filter(isCompletedLoadedWorkingSet);
    let topSetE1rmKg = 0;
    let bestLoadKg = 0;
    let topLoad: TypedLoad | null = null;
    let totalWorkingReps = 0;

    for (const s of workingSets) {
      totalWorkingReps += s.reps;
    }

    for (const s of loadedWorkingSets) {
      const kg = toKg(s.load!);
      if (kg > bestLoadKg + EPS) {
        bestLoadKg = kg;
        topLoad = s.load;
      }
      const e1rm = epleyE1rm(kg, s.reps);
      if (e1rm !== null && e1rm > topSetE1rmKg) {
        topSetE1rmKg = e1rm;
      }
    }

    const exposure: Exposure = {
      sessionId: session.id,
      date: session.date,
      exerciseId,
      topSetE1rmKg,
      bestLoadKg,
      totalWorkingReps,
      hitTopOfRange: false,
      deload: session.deload,
      pain: allSets.some((s) => s.pain === true),
      completion,
    };

    const rec: ExposureRecord = {
      exposure,
      session,
      workingSets,
      topLoad,
      historyIndex: idx,
    };

    if (active.length > 0 && daysBetween(active[active.length - 1]!.exposure.date, session.date) > 14) {
      active.length = 0;
    }
    active.push(rec);
  }

  return active;
}

function isRegressing(exposures: Exposure[]): boolean {
  const n = exposures.length;
  if (n < 3) return false;

  const curr = exposures[n - 1]!.topSetE1rmKg;
  const prev = exposures[n - 2]!.topSetE1rmKg;
  const base = exposures[n - 3]!.topSetE1rmKg;
  if (curr <= 0 || prev <= 0 || base <= 0) return false;

  if (prev < base - EPS && curr <= prev + EPS) {
    let peakIdx = n - 3;
    while (
      peakIdx > 0 &&
      exposures[peakIdx - 1]!.topSetE1rmKg > 0 &&
      exposures[peakIdx]!.topSetE1rmKg < exposures[peakIdx - 1]!.topSetE1rmKg - EPS
    ) {
      peakIdx--;
    }
    const peak = exposures[peakIdx]!.topSetE1rmKg;
    if ((peak - curr) / peak >= 0.05 - EPS) {
      return true;
    }
  }

  return false;
}

function hasProgress(curr: Exposure, baseline: Exposure, hadPR: boolean): boolean {
  if (hadPR) return true;
  if (curr.bestLoadKg > baseline.bestLoadKg + EPS) return true;
  if (
    curr.bestLoadKg >= baseline.bestLoadKg - EPS &&
    curr.totalWorkingReps > baseline.totalWorkingReps
  ) {
    return true;
  }
  if (
    baseline.topSetE1rmKg > 0 &&
    curr.topSetE1rmKg > 0 &&
    (curr.topSetE1rmKg - baseline.topSetE1rmKg) / baseline.topSetE1rmKg >= 0.01 - EPS
  ) {
    return true;
  }
  return false;
}

export function trend(
  exerciseId: string,
  history: WorkoutSession[],
  plannedSets: number,
  resets: number,
): ProgressState {
  const active = collectActiveExposures(exerciseId, history, plannedSets);
  if (active.length < 4) return "building";

  const exposures = active.map((r) => r.exposure);
  if (isRegressing(exposures)) return "regressing";

  let ref = active[0]!.exposure;
  let flatCount = 0;

  for (let i = 1; i < active.length; i++) {
    const curr = active[i]!;
    const prev = active[i - 1]!;

    const priorValidHistory = history
      .slice(0, curr.historyIndex)
      .filter((h) => isValidSession(h) && h.id !== curr.session.id);
    const hadPR =
      exerciseRecordsAgainstHistory(exerciseId, curr.session, priorValidHistory).length > 0;

    const progressedVsRef = hasProgress(curr.exposure, ref, hadPR);
    const isRebuildingAfterReset =
      ref.bestLoadKg > 0 &&
      prev.exposure.bestLoadKg <= ref.bestLoadKg * 0.95 + EPS &&
      hasProgress(curr.exposure, prev.exposure, false);

    if (progressedVsRef || isRebuildingAfterReset) {
      flatCount = 0;
      ref = curr.exposure;
    } else {
      flatCount++;
    }
  }

  if (flatCount >= 6) return "plateau";
  if (flatCount >= 3) return resets > 0 ? "plateau" : "stalled";
  return "progressing";
}

function findLatestSessionForExercise(
  exerciseId: string,
  history: WorkoutSession[],
): { session: WorkoutSession; sets: LoggedSet[] } | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const session = history[i]!;
    if (!isValidSession(session)) continue;
    const sets = getExerciseSets(session, exerciseId);
    if (sets.length > 0) {
      return { session, sets };
    }
  }
  return null;
}

function heaviestLoadFromSets(sets: LoggedSet[]): TypedLoad | null {
  let bestKg = 0;
  let bestLoad: TypedLoad | null = null;
  for (const s of sets) {
    if (s.load !== null && Number.isFinite(s.load.amount) && s.load.amount > 0) {
      const kg = toKg(s.load);
      if (kg > bestKg + EPS) {
        bestKg = kg;
        bestLoad = s.load;
      }
    }
  }
  return bestLoad;
}

export function nextTarget(
  slot: ExerciseSlot,
  history: WorkoutSession[],
  increment: number,
  unit: WeightUnit,
  resets: number,
): NextTarget {
  const active = collectActiveExposures(slot.exerciseId, history, slot.sets);

  const latest = findLatestSessionForExercise(slot.exerciseId, history);
  if (latest && latest.sets.some((s) => s.pain === true)) {
    const latestWorking = latest.sets.filter(isCompletedLoadedWorkingSet);
    const painLoad =
      heaviestLoadFromSets(latestWorking) ??
      heaviestLoadFromSets(latest.sets) ??
      (active.length > 0 ? active[active.length - 1]!.topLoad : null);

    return {
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      load: formatTargetLoad(painLoad, unit, increment),
      reps: { min: slot.reps.min, max: slot.reps.max },
      sets: slot.sets,
      reason: "hold-after-pain",
    };
  }

  if (active.length === 0) {
    return {
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      load: null,
      reps: { min: slot.reps.min, max: slot.reps.max },
      sets: slot.sets,
      reason: "first-time",
    };
  }

  const last = active[active.length - 1]!;
  const baseLoad = formatTargetLoad(last.topLoad, unit, increment);
  const state = trend(slot.exerciseId, history, slot.sets, resets);

  if (state === "regressing") {
    return {
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      load: baseLoad,
      reps: { min: slot.reps.min, max: slot.reps.max },
      sets: slot.sets,
      reason: "add-reps",
    };
  }

  if (state === "stalled" || state === "plateau") {
    return {
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      load: baseLoad ? { amount: resetLoadAmount(baseLoad.amount, increment), unit } : null,
      reps: { min: slot.reps.min, max: slot.reps.max },
      sets: slot.sets,
      reason: "reset",
    };
  }

  if (slot.progression === "linear") {
    const hitAllMin = (rec: ExposureRecord): boolean =>
      rec.workingSets.length >= slot.sets && rec.workingSets.every((s) => s.reps >= slot.reps.min);

    if (hitAllMin(last)) {
      return {
        exerciseId: slot.exerciseId,
        slotId: slot.id,
        load: baseLoad ? { amount: addIncrement(baseLoad.amount, increment), unit } : null,
        reps: { min: slot.reps.min, max: slot.reps.max },
        sets: slot.sets,
        reason: "add-load",
      };
    }

    const twoMisses = active.length >= 2 && !hitAllMin(active[active.length - 2]!);
    if (twoMisses) {
      return {
        exerciseId: slot.exerciseId,
        slotId: slot.id,
        load: baseLoad ? { amount: resetLoadAmount(baseLoad.amount, increment), unit } : null,
        reps: { min: slot.reps.min, max: slot.reps.max },
        sets: slot.sets,
        reason: "reset",
      };
    }

    return {
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      load: baseLoad,
      reps: { min: slot.reps.min, max: slot.reps.max },
      sets: slot.sets,
      reason: "add-reps",
    };
  }

  if (slot.progression === "top-set-backoff") {
    let topSet = last.workingSets[0]!;
    let topKg = topSet.load ? toKg(topSet.load) : 0;
    for (const s of last.workingSets) {
      const kg = s.load ? toKg(s.load) : 0;
      if (kg > topKg + EPS || (Math.abs(kg - topKg) <= EPS && s.reps > topSet.reps)) {
        topKg = kg;
        topSet = s;
      }
    }

    const readyToAdd =
      last.workingSets.length >= slot.sets &&
      topSet.reps >= slot.reps.max &&
      (topSet.rir === undefined || topSet.rir <= slot.targetRir);

    if (readyToAdd) {
      return {
        exerciseId: slot.exerciseId,
        slotId: slot.id,
        load: baseLoad ? { amount: addIncrement(baseLoad.amount, increment), unit } : null,
        reps: { min: slot.reps.min, max: slot.reps.max },
        sets: slot.sets,
        reason: "add-load",
      };
    }

    const targetMin = Math.min(slot.reps.max, topSet.reps + 1);
    return {
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      load: baseLoad,
      reps: { min: targetMin, max: slot.reps.max },
      sets: slot.sets,
      reason: "add-reps",
    };
  }

  // Double progression
  const allHitMaxAtTargetRir =
    last.workingSets.length >= slot.sets &&
    last.workingSets.every(
      (s) => s.reps >= slot.reps.max && (s.rir === undefined || s.rir <= slot.targetRir),
    );

  if (allHitMaxAtTargetRir) {
    return {
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      load: baseLoad ? { amount: addIncrement(baseLoad.amount, increment), unit } : null,
      reps: { min: slot.reps.min, max: slot.reps.max },
      sets: slot.sets,
      reason: "add-load",
    };
  }

  const weakestReps = Math.min(...last.workingSets.map((s) => s.reps));
  const targetMin = Math.min(slot.reps.max, weakestReps + 1);

  return {
    exerciseId: slot.exerciseId,
    slotId: slot.id,
    load: baseLoad,
    reps: { min: targetMin, max: slot.reps.max },
    sets: slot.sets,
    reason: "add-reps",
  };
}
