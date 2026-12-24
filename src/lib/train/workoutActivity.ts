import { t } from "../../i18n";
import type { RestAlert } from "../nativeNotifications";
import type { RestTimer } from "./rest";
import { restGain, restTone, type RestToneId } from "./restTones";
import { byId, clock, type Draft } from "./workout";

/** What the Lock Screen and Dynamic Island show. Times are epoch milliseconds; the
 *  system counts from them on its own, so nothing is sent while a rest runs. */
export interface WorkoutActivity {
  draftId: string;
  name: string;
  startedAt: number;
  title: string;
  detail: string;
  restLabel: string;
  doneLabel: string;
  elapsedLabel: string;
  /** 0 between rests. */
  restStart: number;
  restEnd: number;
}

/** The next set in the exercise being worked on, else the first one still open. */
function nextSet(d: Draft) {
  const lift = d.lifts.find(l => l.id === d.activeLiftId && l.rows.some(r => !r.done))
    ?? d.lifts.find(l => l.rows.some(r => !r.done));
  return lift && { lift, index: lift.rows.findIndex(r => !r.done) };
}

export function workoutActivity(d: Draft): WorkoutActivity {
  const next = nextSet(d);
  const exercise = next && byId.get(next.lift.slot.exerciseId);
  const total = d.lifts.reduce((sum, l) => sum + l.rows.length, 0);
  return {
    draftId: d.id, name: d.name, startedAt: d.start,
    title: exercise ? t(exercise.name) : d.name,
    detail: next ? t("Set {index} of {total}", { index: next.index + 1, total: next.lift.rows.length })
      : total ? t("All sets done") : "",
    restLabel: t.ctx("workout", "Rest"),
    doneLabel: t("Rest is up"),
    elapsedLabel: t("Elapsed"),
    restStart: d.timer ? d.timer.endAt - d.timer.seconds * 1000 : 0,
    restEnd: d.timer?.endAt ?? 0,
  };
}

/** The notification for the end of this rest. It names the length and never the lift: it can show on a locked phone. */
export function restAlert(timer: RestTimer | undefined, sound: boolean, tone?: RestToneId, volume?: number): RestAlert {
  const gain = restGain(volume);
  const body = (time: string) => t("{time} of rest done. Time for your next set.", { time });
  return { endAt: timer?.endAt ?? 0, sound: sound && gain > 0, tone: restTone(tone).id, volume: gain, title: t("Rest is up"), body: timer ? body(clock(timer.seconds)) : "", template: body("{time}") };
}
