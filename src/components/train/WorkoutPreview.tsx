import { msg, useT } from "../../i18n";
import type { SetKind } from "../../lib/train/types";
import { byId, type Draft } from "../../lib/train/workout";

const SET_KIND_LABEL: Record<Exclude<SetKind, "working">, string> = {
  warmup: msg("warmup"),
  drop: msg("drop"),
  failure: msg("failure"),
  "myo-reps": msg("Myo-reps"),
  "rest-pause": msg("Rest-pause"),
};

export function WorkoutPreview({ draft }: { draft: Draft }) {
  const t = useT();
  return <div className="workout-preview">
    {draft.lifts.map(lift => {
      const exercise = byId.get(lift.slot.exerciseId);
      return <div key={lift.id}>
        <strong>{exercise ? t(exercise.name) : undefined}</strong>
        <p>{lift.rows.map(r => {
          const unit = r.unit ?? draft.unit;
          if (r.kind === "working") {
            return r.weight
              ? t("{weight}\u00a0{unit}\u00a0×\u00a0{reps}\u00a0reps", { weight: r.weight, unit, reps: r.reps })
              : t("{reps}\u00a0reps", { reps: r.reps });
          }
          const kind = t(SET_KIND_LABEL[r.kind]);
          return r.weight
            ? t("{kind} {weight}\u00a0{unit}\u00a0×\u00a0{reps}\u00a0reps", { kind, weight: r.weight, unit, reps: r.reps })
            : t("{kind} {reps}\u00a0reps", { kind, reps: r.reps });
        }).join(" · ")}</p>
      </div>;
    })}
  </div>;
}
