import { InlineReveal } from "./motion/InlineReveal";
import { useMemo, useState } from "react";
import { useT } from "../i18n";
import { getPendingWorkout, removePendingWorkout, shareWorkout, type AgentGrant, type PendingWorkout } from "../lib/agentGrants";
import { parseTypedWorkout } from "../lib/train/typedWorkout";
import { byId, finishDraft } from "../lib/train/workout";
import { useTrainingOptional } from "./train/TrainingContext";
import { WorkoutPreview } from "./train/WorkoutPreview";

export function AgentWorkouts({ grant }: { grant: AgentGrant }) {
  const t = useT();
  const training = useTrainingOptional();
  const [pending, setPending] = useState<PendingWorkout>();
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, report] = useState("");
  const unit = training?.data.settings.unit;
  const parsed = useMemo(() => pending && unit ? parseTypedWorkout(pending.text, unit) : null, [pending, unit]);
  const read = grant.scopes.includes("workout:read");
  const write = grant.scopes.includes("workout:write");
  if (!training || (!read && !write)) return null;
  const latest = training.data.sessions.filter(s => !s.deletedAt && s.endedAt).at(-1);
  const id = pending && "agent:" + grant.id + ":" + pending.request_id;
  const saved = !!id && training.data.sessions.some(s => s.id === id);

  async function run(action: () => Promise<void>, failure = t("Couldn’t reach this connection. Check your permissions and try again.")) {
    setBusy(true);
    report("");
    try { await action(); } catch { report(failure); }
    finally { setBusy(false); }
  }

  function clear(logged: boolean) {
    if (!pending) return;
    void run(async () => {
      await removePendingWorkout(grant.id, pending.request_id);
      setPending(undefined);
      report(logged ? t("Workout saved in Train.") : t("Suggestion dismissed."));
    }, logged ? t("Saved in Train. Retry clearing the suggestion when connected.") : t("Couldn’t dismiss the suggestion. Try again."));
  }

  return <div className="v7-card agent-workouts">
    <strong>{t("Workouts")}</strong>
    {read && <>
      <p>{t("Share only the summary you review. It replaces your last shared workout.")}</p>
      <button disabled={!latest || busy} onClick={() => {
        if (!latest) return;
        const lines = latest.exercises.map(e => (byId.get(e.exerciseId)?.name ?? "Exercise") + " · " +
          e.sets.map(s => (s.load ? s.load.amount + " " + s.load.unit + " × " : "") + s.reps + " reps").join(", "));
        setPreview([latest.date, ...lines].join("\n"));
        report("");
      }}>{latest ? t("Preview latest workout") : t("No finished workouts")}</button>
      <InlineReveal>{preview && <div className="agent-review">
        <p>{preview}</p>
        {preview.length > 4000 ? <p>{t("Too long to share.")}</p> :
          <button disabled={busy} onClick={() => void run(async () => {
            await shareWorkout(grant.id, preview);
            setPreview("");
            report(t("Workout shared with {name}.", { name: grant.clientName }));
          })}>{t("Share with {name}", { name: grant.clientName })}</button>}
        <button disabled={busy} onClick={() => setPreview("")}>{t("Cancel")}</button>
      </div>}</InlineReveal>
      <button disabled={busy} onClick={() => void run(async () => {
        await shareWorkout(grant.id, "");
        setPreview("");
        report(t("Shared summary removed."));
      })}>{t("Stop sharing")}</button>
    </>}
    {write && <>
      <button disabled={busy} onClick={() => void run(async () => {
        const item = await getPendingWorkout(grant.id);
        setPending(item ?? undefined);
        if (!item) report(t("No workout waiting for review."));
      })}>{t("Check for a workout")}</button>
      <InlineReveal>{pending && <div className="agent-review">
        <p>{pending.text}</p>
        {saved ? <p>{t("Already saved in Train.")}</p> : parsed?.draft ? <>
          <WorkoutPreview draft={parsed.draft}/>
          <button disabled={busy} onClick={() => {
            if (!parsed.draft || !id) return;
            const session = finishDraft({ ...parsed.draft, id });
            if (!session || !training.saveSession(session)) { report(t("Couldn’t save. Check your storage and try again.")); return; }
            clear(true);
          }}>{t("Log workout today")}</button>
        </> : <p role="alert">{t("{error} Ask your agent to send a corrected workout after you dismiss this one.", { error: parsed?.errors[0] ?? "" })}</p>}
        <button disabled={busy} onClick={() => clear(saved)}>{saved ? t("Clear suggestion") : t("Dismiss workout")}</button>
      </div>}</InlineReveal>
    </>}
    {(busy || status) && <p role="status">{busy ? t("Updating…") : status}</p>}
  </div>;
}
