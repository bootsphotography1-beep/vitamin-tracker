import { byId, type Draft } from "../../lib/train/workout";

export function WorkoutPreview({ draft }: { draft: Draft }) {
  return <div className="workout-preview">
    {draft.lifts.map(lift => <div key={lift.id}>
      <strong>{byId.get(lift.slot.exerciseId)?.name}</strong>
      <p>{lift.rows.map(r => (r.kind === "working" ? "" : r.kind + " ") +
        (r.weight ? r.weight + " " + (r.unit ?? draft.unit) + " × " : "") + r.reps + " reps").join(" · ")}</p>
    </div>)}
  </div>;
}
