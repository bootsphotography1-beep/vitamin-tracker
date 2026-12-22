import { useRef, useState } from "react";
import { useT } from "../i18n";
import { COACH_STORAGE_KEY } from "../lib/coach/types";
import type { HistoryPreview } from "../lib/historyImport";
import { useAppState } from "../state/AppStateContext";
import { useTraining } from "./train/TrainingContext";
import { MoCard, MoPageHead, MoRow, MoSection } from "./more/MoreUi";
import "../styles/history-import.css";

export function HistoryImport({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const { data, setData } = useTraining();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<HistoryPreview>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const workouts = preview?.source === "Hevy";
  const count = preview ? preview.sessions.length + preview.meals.length : 0;
  const dates = preview && [...new Set([...preview.sessions.map(s => s.date), ...preview.meals.map(m => m.entry.date)])].sort();
  const saved = submitted && preview && (workouts
    ? data.sessions.some(s => s.id === preview.sessions[0].id)
    : state.diary.some(e => e.id === preview.meals[0].entry.id));

  async function choose(file: File) {
    setSubmitted(false);
    setPreview(undefined);
    setMessage("");
    if (file.size > 10 * 1024 * 1024) {
      setMessage(t("Choose a CSV under 10 MB. Try exporting a shorter date range."));
      return;
    }
    setBusy(true);
    try {
      const { previewHistory } = await import("../lib/historyImport");
      setPreview(previewHistory(await file.text(), state.diary, data.sessions));
    } catch {
      setMessage(t("Couldn’t read this file. Choose a Hevy workout or Cronometer nutrition CSV with its original headers."));
    } finally { setBusy(false); }
  }

  function confirm() {
    if (!preview || !count || submitted) return;
    if (workouts) {
      const known = new Set(data.sessions.map(s => s.id));
      const starts = new Set(data.sessions.map(s => s.startedAt.slice(0, 16)));
      if (preview.sessions.some(s => known.has(s.id) || starts.has(s.startedAt.slice(0, 16)))) {
        setMessage(t("History changed. Choose the file again."));
        return;
      }
      const next = { ...data, sessions: [...data.sessions, ...preview.sessions] };
      try { localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(next)); }
      catch { setMessage(t("Storage is full. Free space and try again.")); return; }
      setData(next);
    } else {
      dispatch({ type: "importNutrition", rows: preview.meals });
    }
    setSubmitted(true);
  }

  return <div className="mo-page history-import">
    <MoPageHead title={t("Import history")} onBack={onBack}
      intro={t("Choose a CSV to review what Mike can add.")} />
    <MoSection label={t("Supported exports")}>
      <MoCard>
        <MoRow icon="train" title="Hevy" detail={t("Workouts with weights and reps")} />
        <MoRow icon="leaf" title="Cronometer" detail={t("Servings or Daily Summary")} />
      </MoCard>
    </MoSection>
    <input hidden ref={input} type="file" accept=".csv,text/csv" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void choose(file);
    }} />
    <button type="button" className="mo-cta" disabled={busy} onClick={() => input.current?.click()}>
      {busy ? t("Reading…") : preview ? t("Choose another CSV") : t("Choose CSV")}
    </button>
    {message && <p role="alert">{message}</p>}
    {submitted && <p role="status">{saved ? t("Imported {count} records from {source}", { count, source: preview!.source })
      : state.storageError || t("History changed. Choose the file again.")}</p>}
    {preview && !submitted && <section className="import-review">
      <h2>{preview.source} · {workouts ? t("{count} workouts", { count }) : t("{count} entries", { count })}</h2>
      {!!dates?.length && <p>{dates[0]}{dates.length > 1 && " – " + dates.at(-1)}</p>}
      <p>{workouts ? t("Matching start times are skipped. Timed sets without reps are excluded.")
        : t("Only empty diary days are added. Existing days stay as they are.")}</p>
      <p>{t("{existing} overlapping rows · {skipped} unsupported rows", { existing: preview.existing, skipped: preview.skipped })}</p>
      {workouts && preview.sessions.some(s => s.exercises.some(e => e.exerciseId.startsWith("hevy:"))) &&
        <p>{t("Unmatched lifts appear in history only.")}</p>}
      {preview.sessions.slice(0, 3).map(s => <div key={s.id}><span>{s.name}</span><b>{s.date}</b></div>)}
      {preview.meals.slice(0, 3).map(({ entry, food }) => <div key={entry.id}><span>{entry.name}</span><b>{food.perServing.energy} kcal</b></div>)}
      {count > 0 ? <button type="button" className="mo-cta" onClick={confirm}>{t("Import {count} records", { count })}</button>
        : <p>{t("Nothing new to import")}</p>}
    </section>}
  </div>;
}
