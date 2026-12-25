import { formatNumber, weekdayNames } from "../i18n";
import { addDays, localDateKey } from "./dates";
import { countedSets, liveSessions, weekStart, weekStats } from "./train/stats";
import { muscleMap, muscleName, type MuscleLevel } from "./train/muscleMap";
import { countedSets as draftSets } from "./train/suggestions";
import { formatAmount, unitLabel } from "./train/units";
import { type Training } from "./train/workout";

/** What the Training widgets show: this week, Monday first, worked out the way Train works it out. Display text only: no exercise names, loads or
 *  notes leave the web view. The widget starts a new week from nothing by itself, so an old snapshot never passes for this week. */
export interface TrainingWidgetSnapshot {
  /** Monday, YYYY-MM-DD. */
  week: string;
  cutoffHour: number;
  updatedAt: number;
  /** One letter a day, Monday first. */
  letters: string[];
  /** Which of the seven days have a lift. */
  days: boolean[];
  /** Volume of each day, 0 to 1 of the biggest day. */
  bars: number[];
  lifts: number;
  /** "6,238", with "≈" when some sets were logged in the other unit. */
  volume: string;
  unit: string;
  sets: string;
  records: string;
  /** Every muscle worked this week, most sets first. */
  muscles: { id: string; label: string; sets: string; level: MuscleLevel }[];
  body: "male" | "female";
  /** The workout in progress, or null. */
  running: { name: string; done: number; total: number } | null;
}

export function buildTrainingWidgetSnapshot(
  data: Pick<Training, "sessions" | "settings" | "draft">,
  body: "male" | "female",
  now: Date,
  cutoffHour: number,
): TrainingWidgetSnapshot {
  const week = weekStart(localDateKey(now, cutoffHour)), unit = data.settings.unit;
  const stats = weekStats(data.sessions, week, unit);
  const sessions = liveSessions(data.sessions).filter(s => s.date >= stats.start && s.date <= stats.end);
  const mixed = sessions.some(s => s.exercises.some(e => countedSets(e.sets).some(set => set.load && set.load.unit !== unit)));
  const map = muscleMap(sessions, "week"), most = Math.max(...stats.days), letters = weekdayNames("narrow");
  return {
    week, cutoffHour, updatedAt: now.getTime(),
    letters: [...letters.slice(1), letters[0]!],
    days: stats.days.map((_, i) => sessions.some(s => s.date === addDays(week, i))),
    bars: stats.days.map(v => most > 0 ? Math.round(v / most * 1000) / 1000 : 0),
    lifts: stats.workouts,
    volume: (mixed ? "≈" : "") + formatAmount(stats.volume), unit: unitLabel(unit),
    sets: formatNumber(stats.sets), records: formatNumber(stats.prs.length),
    muscles: map.ranking.map(id => ({ id, label: muscleName(id), sets: formatAmount(map.muscles[id]!.sets), level: map.muscles[id]!.level })),
    body,
    running: data.draft ? { name: data.draft.name, done: draftSets(data.draft), total: data.draft.lifts.reduce((n, l) => n + l.rows.length, 0) } : null,
  };
}
