import { useId, useRef, useState } from "react";
import { formatDate, formatNumber, useT } from "../i18n";
import { COACH_STORAGE_KEY } from "../lib/coach/types";
import type { HistoryPreview } from "../lib/historyImport";
import { useAppState } from "../state/AppStateContext";
import { useTraining } from "./train/TrainingContext";
import { Icon } from "./ui/Icon";
import { MoCard, MoPageHead, MoReveal, MoSection } from "./more/MoreUi";
import "../styles/history-import.css";

function displayDate(key: string, withYear = false) {
  return formatDate(new Date(key + "T12:00"), { month: "short", day: "numeric", year: withYear ? "numeric" : undefined });
}

function ExportGuides() {
  const t = useT();
  const prefix = useId();
  const [open, setOpen] = useState<HistoryPreview["source"]>();
  const finish = t("Return to Mike, choose the CSV and check the entries before importing.");
  const guides = [
    { name: "Hevy", icon: "train", steps: [
      t("In Hevy, open Profile → Settings → Export & Import Data."),
      t("Tap Export Data, then Export Workouts."),
      t("In the share menu, choose Save to Files."),
      finish,
    ] },
    { name: "Cronometer", icon: "leaf", steps: [
      t("Sign in at cronometer.com and open More → Your Account."),
      t("Under Account Data, select Export Data and choose a date range."),
      t("Choose Export Food & Recipe Entries for individual foods or Export Daily Nutrition for daily totals."),
      t("Save the CSV to Files or find it in Downloads."),
      finish,
    ] },
  ] as const;

  return <MoSection label={t("How to export a CSV")}>
    <MoCard>
      {guides.map(({ name, icon, steps }) => {
        const expanded = open === name;
        const id = prefix + name;
        return <div className="import-guide" key={name}>
          <button type="button" aria-expanded={expanded} aria-controls={id}
            onClick={() => setOpen(expanded ? undefined : name)}>
            <Icon name={icon} size={20} />
            {name}
            <Icon name="chevronDown" size={20} />
          </button>
          <div id={id}>
            <MoReveal show={expanded}>
              <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>
            </MoReveal>
          </div>
        </div>;
      })}
    </MoCard>
  </MoSection>;
}

export function HistoryImport({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const { data, setData } = useTraining();
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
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
    setFileName(file.name);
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

  const first = dates?.[0];
  const last = dates?.at(-1);
  return <div className="mo-page history-import">
    <MoPageHead title={t("Import history")} onBack={onBack}
      intro={t("Hevy workouts or Cronometer nutrition")} />
    <input hidden ref={input} type="file" accept=".csv,text/csv" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void choose(file);
    }} />
    <button type="button" className="import-file" disabled={busy} aria-busy={busy}
      onClick={() => input.current?.click()}>
      <span className="import-badge" aria-hidden="true">CSV</span>
      <span className="import-file-info" key={fileName}>
        <strong>{busy ? t("Reading…") : preview?.source ?? t("Choose CSV")}</strong>
        <span>{preview || busy ? fileName : t("English headers · Up to 10 MB")}</span>
      </span>
      {preview ? <span className="import-change">{t("Change")}</span> : <Icon name="upload" size={20} />}
    </button>
    <MoReveal show={!!message}><p role="alert">{message}</p></MoReveal>
    <MoReveal show={submitted}>
      <p role="status">{saved && preview
        ? t("{count, plural, one {Imported # record from {source}} other {Imported # records from {source}}}", { count, source: preview.source })
        : state.storageError || t("History changed. Choose the file again.")}</p>
    </MoReveal>
    <MoReveal show={!!preview && !submitted}>
      {preview && <section className="import-review" key={fileName}>
        <h2 className="mo-label">{t("Preview")}{first && last && <span> · {displayDate(first, first.slice(0, 4) !== last.slice(0, 4) || first === last)}
          {first !== last && <> – {displayDate(last, true)}</>}</span>}</h2>
        {count > 0 && <MoCard>
          {preview.sessions.slice(0, 3).map(s => <div className="import-record" key={s.id}>
            <strong>{s.name}</strong>
            <span>{displayDate(s.date)} · {t("{count, plural, one {# set} other {# sets}}", {
              count: s.exercises.reduce((sum, ex) => sum + ex.sets.length, 0),
            })}</span>
          </div>)}
          {preview.meals.slice(0, 3).map(({ entry, food }) => <div className="import-record" key={entry.id}>
            <strong>{entry.name}</strong>
            <span>{displayDate(entry.date)} · {formatNumber(food.perServing.energy!)} kcal</span>
          </div>)}
        </MoCard>}
        <p>{workouts ? t("Matching start times are skipped. Timed sets without reps are excluded.")
          : t("Only empty diary days are added. Existing days stay as they are.")}</p>
        {(preview.existing > 0 || preview.skipped > 0) &&
          <p>{t("{existing} overlapping rows · {skipped} unsupported rows", { existing: preview.existing, skipped: preview.skipped })}</p>}
        {workouts && preview.sessions.some(s => s.exercises.some(e => e.exerciseId.startsWith("hevy:"))) &&
          <p>{t("Unmatched lifts appear in history only.")}</p>}
        {count > 0 ? <button type="button" className="mo-cta" onClick={confirm}>
          {workouts ? t("{count, plural, one {Import # workout} other {Import # workouts}}", { count })
            : t("{count, plural, one {Import # entry} other {Import # entries}}", { count })}
        </button> : <p role="status">{t("Nothing new to import")}</p>}
      </section>}
    </MoReveal>
    <ExportGuides />
  </div>;
}
