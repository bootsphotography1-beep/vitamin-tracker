import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatDate, formatNumber, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { previewWorkoutImport, saveWorkoutImport, type WorkoutImportPreview, type WorkoutSource } from "../../lib/train/engines";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { liveSessions } from "../../lib/train/stats";
import type { WeightUnit } from "../../lib/train/types";
import { Icon } from "../ui/Icon";
import { InlineReveal } from "../motion/InlineReveal";
import { useUndoToast } from "../motion/UndoToast";
import { usePresence } from "../motion/usePresence";
import { ExercisePicker } from "./Exercises";
import { ExerciseThumb } from "./ExerciseThumb";
import { useTrainNav } from "./nav";
import { PillTabs } from "./PillTabs";
import { Sheet } from "./shared";
import { useTraining } from "./TrainingContext";
import "./history.css";
import "./import.css";

const APPS: readonly { id: WorkoutSource; name: string }[] = [
  { id: "strong", name: "Strong" }, { id: "hevy", name: "Hevy" }, { id: "fitnotes", name: "FitNotes" },
];
/** A list this short means the person's history probably lives somewhere else. */
const FEW_WORKOUTS = 3;

/** First visits to Train: one quiet offer to bring earlier workouts over. Closing it is final. */
export function ImportPrompt() {
  const t = useT();
  const { data, setData } = useTraining();
  const { push } = useTrainNav();
  const [ready, setReady] = useState(false);
  // The page lands first; the offer rises after it.
  useEffect(() => { const id = window.setTimeout(() => setReady(true), 700); return () => window.clearTimeout(id); }, []);
  const lifts = liveSessions(data.sessions);
  const wanted = !data.importPromptSeen && !data.draft && lifts.length < FEW_WORKOUTS && !lifts.some(s => s.id.startsWith("csv-"));
  const { mounted, phase, panelRef } = usePresence(ready && wanted);
  if (!mounted) return null;
  const seen = () => setData(old => ({ ...old, importPromptSeen: true }));
  return <div ref={panelRef} className="tr-import-prompt" data-state={phase} role="region" aria-label={t("Import workouts")} data-testid="train-import-prompt">
    <button type="button" className="tr-import-prompt-main" onClick={() => { haptic("selection"); seen(); push({ name: "import" }); }}>
      <span className="tr-tile" aria-hidden="true"><Icon name="download"/></span>
      <span>{t("Bring your past workouts")}<small>{t("From Strong, Hevy or FitNotes")}</small></span>
    </button>
    <button type="button" className="tr-import-prompt-x" aria-label={t("Close")} onClick={() => { haptic("light"); seen(); }}><Icon name="close" size={20}/></button>
  </div>;
}

type Phone = "ios" | "android";
/** From each app's own help pages, December 2026. Menu names stay in the app's own English.
 *  FitNotes 2's exact menu path isn't documented, so its steps name no buttons. */
function useSteps(app: WorkoutSource, phone: Phone): ReactNode[] {
  const t = useT();
  const b = { b: (s: ReactNode) => <b>{s}</b> };
  if (app === "strong") return [
    t.rich("Open Strong and go to <b>Settings</b>.", b),
    phone === "ios" ? t.rich("Tap <b>Export Strong Data</b>.", b) : t.rich("Tap <b>Export Data</b>.", b),
    t("Save the CSV file to your phone."),
  ];
  if (app === "hevy") return [
    t.rich("Open Hevy, go to <b>Profile</b>, then <b>Settings</b>.", b),
    t.rich("Tap <b>Export & Import Data</b>, then <b>Export Data</b>.", b),
    t.rich("Tap <b>Export Workouts</b> and save the CSV file to your phone.", b),
  ];
  return phone === "ios" ? [
    t("Open FitNotes 2 and find its data export."),
    t("Export your workouts as a CSV file."),
    t("Save the CSV file to your phone."),
  ] : [
    t.rich("Open FitNotes, tap the menu and choose <b>Settings</b>.", b),
    t.rich("Under Data, tap <b>Spreadsheet Export</b> and pick <b>Workout data</b>.", b),
    t.rich("Tap <b>Save Export</b>, or <b>Share Export</b> to send it to this phone.", b),
  ];
}

type Step = "app" | "steps" | "preview" | "done";

/** Pick the app, export from it, check what was found, add it. */
export function WorkoutImportPage() {
  const t = useT();
  const { data, setData } = useTraining();
  const { back, replace } = useTrainNav();
  const { showUndoToast } = useUndoToast();
  const [step, setStep] = useState<Step>("app");
  const [forward, setForward] = useState(true);
  const [app, setApp] = useState<WorkoutSource>("strong");
  const [phone, setPhone] = useState<Phone>(() => /android/i.test(navigator.userAgent) ? "android" : "ios");
  const [csv, setCsv] = useState("");
  const [unit, setUnit] = useState<WeightUnit>(data.settings.unit);
  const [matches, setMatches] = useState<ReadonlyMap<string, string>>(new Map());
  const [preview, setPreview] = useState<WorkoutImportPreview | null>(null);
  const [error, setError] = useState("");
  const [matching, setMatching] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const appName = APPS.find(a => a.id === app)!.name;
  const go = (next: Step, ahead = true) => { setForward(ahead); setError(""); setStep(next); };
  const onBack = () => {
    haptic("light");
    if (step === "steps") go("app", false);
    else if (step === "preview") go("steps", false);
    else back();
  };
  const read = async (chosen: File | undefined) => {
    if (!chosen) return;
    let text = "";
    try { text = await chosen.text(); } catch { /* an unreadable file reads as empty and gets the same message */ }
    const next = previewWorkoutImport(data, app, text, { defaultUnit: unit });
    if (next.problems.some(p => p.reason === "header") || (!next.workouts && !next.duplicateWorkouts)) {
      haptic("warning");
      setError(t("That file doesn’t look like a {app} export. Choose the CSV file {app} saved.", { app: appName }));
      return;
    }
    haptic("success");
    setCsv(text); setMatches(new Map()); setPreview(next);
    go("preview");
  };
  const again = (nextUnit: WeightUnit, nextMatches: ReadonlyMap<string, string>) =>
    setPreview(previewWorkoutImport(data, app, csv, { defaultUnit: nextUnit, matches: nextMatches }));
  const add = () => {
    if (!preview) return;
    const before = { sessions: new Set(data.sessions.map(s => s.id)), custom: new Set((data.customExercises ?? []).map(e => e.id)) };
    try { setData(saveWorkoutImport(data, preview)); }
    catch {
      haptic("warning");
      setError(t("Your phone is out of storage, so nothing was added. Free some space and try again."));
      return;
    }
    haptic("success");
    go("done");
    showUndoToast({ variant: "train", message: t("{count, plural, one {# workout added} other {# workouts added}}", { count: preview.workouts }), durationMs: 8000, onUndo: () => {
      haptic("light");
      const added = new Set(preview.sessions.map(s => s.id).filter(id => !before.sessions.has(id)));
      const lifts = new Set(preview.customExercises.map(e => e.id).filter(id => !before.custom.has(id)));
      setData(old => ({ ...old, sessions: old.sessions.filter(s => !added.has(s.id)), customExercises: old.customExercises?.filter(e => !lifts.has(e.id)) }));
      go("preview", false);
    } });
  };

  return <div className="tr tr-page tr-history tr-import">
    <header className="tr-hist-head">
      <button type="button" className="tr-hist-back" onClick={onBack}><Icon name="chevronLeft" size={20}/> {step === "app" || step === "done" ? t("Train") : t("Back")}</button>
    </header>
    <div key={step} className="tr-import-step" data-forward={forward} data-step={step}>
      {step === "app" && <>
        <h1>{t("Import workouts")}</h1>
        <p className="tr-hist-sub">{t("Which app were you using?")}</p>
        <div className="tr-card tr-import-apps">
          {APPS.map(a => <button key={a.id} type="button" onClick={() => { haptic("selection"); setApp(a.id); go("steps"); }}>
            <span>{a.name}</span><Icon name="chevronRight" size={20}/></button>)}
        </div>
      </>}
      {step === "steps" && <Steps app={app} appName={appName} phone={phone} setPhone={setPhone} error={error} onChoose={() => { haptic("light"); file.current?.click(); }}/>}
      {step === "preview" && preview && <Found preview={preview} unit={unit} error={error} matches={matches}
        onUnit={next => { setUnit(next); again(next, matches); }} onMatch={name => { haptic("light"); setMatching(name); }}
        onUnmatch={name => { haptic("selection"); const next = new Map(matches); next.delete(name); setMatches(next); again(unit, next); }}
        onAdd={add} onBack={() => { haptic("light"); go("steps", false); }}/>}
      {step === "done" && preview && <div className="tr-import-done">
        <span className="tr-import-tick" aria-hidden="true"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6"/></svg></span>
        <h1>{t("{count, plural, one {# workout added} other {# workouts added}}", { count: preview.workouts })}</h1>
        <p>{t("They count toward your records, trends and next targets.")}</p>
        <button type="button" className="tr-primary" onClick={() => { haptic("selection"); replace({ name: "history" }); }}>{t("See history")}</button>
        <button type="button" className="tr-import-quiet" onClick={() => { haptic("light"); back(); }}>{t("Done")}</button>
      </div>}
    </div>
    <input ref={file} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="workout-import-file" accept=".csv,text/csv,text/comma-separated-values,text/plain"
      onChange={e => { const chosen = e.target.files?.[0]; e.target.value = ""; void read(chosen); }}/>
    <Sheet open={matching !== null} close={() => setMatching(null)} label={t("Match a lift")}>
      {matching !== null && <ExercisePicker title={t("Match {name}", { name: matching })} onClose={() => setMatching(null)} choose={id => {
        const next = new Map(matches).set(matching, id);
        setMatches(next); again(unit, next); haptic("success"); setMatching(null);
      }}/>}
    </Sheet>
  </div>;
}

function Steps({ app, appName, phone, setPhone, error, onChoose }:
  { app: WorkoutSource; appName: string; phone: Phone; setPhone: (phone: Phone) => void; error: string; onChoose: () => void }) {
  const t = useT();
  const steps = useSteps(app, phone);
  return <>
    <h1>{t("Export from {app}", { app: appName })}</h1>
    {app !== "hevy" && <PillTabs label={t("Phone")} value={phone} onChange={setPhone} items={[{ id: "ios", label: "iPhone" }, { id: "android", label: "Android" }]}/>}
    <ol className="tr-card tr-import-steps" key={phone}>
      {steps.map((line, i) => <li key={i} style={{ animationDelay: `${60 + i * 50}ms` }}><span aria-hidden="true">{i + 1}</span><p>{line}</p></li>)}
    </ol>
    <InlineReveal>{error && <p className="tr-import-error" role="alert">{error}</p>}</InlineReveal>
    <button type="button" className="tr-primary" onClick={onChoose}>{t("Choose the CSV file")}</button>
  </>;
}

const longDate = (day: string) => formatDate(new Date(day + "T12:00"), { month: "short", day: "numeric", year: "numeric" });

function Found({ preview, unit, error, matches, onUnit, onMatch, onUnmatch, onAdd, onBack }: {
  preview: WorkoutImportPreview; unit: WeightUnit; error: string; matches: ReadonlyMap<string, string>;
  onUnit: (unit: WeightUnit) => void; onMatch: (name: string) => void; onUnmatch: (name: string) => void; onAdd: () => void; onBack: () => void;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  // The person confirms the unit once the file turns out to never name one; changing it must not hide the question.
  const asksUnit = useRef(preview.assumedUnitSets > 0).current;
  const fresh = new Set(preview.customExercises.map(e => e.id));
  const counts = new Map<string, number>();
  for (const s of preview.sessions) for (const e of s.exercises) counts.set(e.exerciseId, (counts.get(e.exerciseId) ?? 0) + 1);
  const known = [...counts].filter(([id]) => !fresh.has(id)).sort((a, b) => b[1] - a[1]);
  const FIRST = 5;
  const lift = ([id, n]: [string, number]) => <li key={id}><ExerciseThumb exerciseId={id} size={36}/><span>{exerciseLabel(id)}</span>
    <small>{t("{count, plural, one {# workout} other {# workouts}}", { count: n })}</small></li>;
  if (!preview.workouts) return <>
    <h1>{t("Already in Mike")}</h1>
    <p className="tr-hist-sub">{t("Every workout in this file is here already, so there is nothing to add.")}</p>
    <button type="button" className="tr-primary tr-import-other" onClick={onBack}>{t("Choose another file")}</button>
  </>;
  return <>
    <h1>{t("Ready to add")}</h1>
    {preview.dateRange && <p className="tr-hist-sub">{t("{from} to {to}", { from: longDate(preview.dateRange.from), to: longDate(preview.dateRange.to) })}</p>}
    <div className="tr-import-counts">
      <span><strong>{formatNumber(preview.workouts)}</strong><small>{t("Workouts")}</small></span>
      <span><strong>{formatNumber(preview.sets)}</strong><small>{t("Sets")}</small></span>
      <span><strong>{formatNumber(counts.size)}</strong><small>{t("Lifts")}</small></span>
    </div>
    {asksUnit && <div className="tr-import-unit"><span>{t("Weights in this file are in")}</span>
      <PillTabs label={t("Weight unit")} value={unit} onChange={onUnit} items={[{ id: "kg", label: "kg" }, { id: "lb", label: "lbs" }]}/></div>}
    {preview.unmatched.length > 0 && <section>
      <h2>{t("New lifts")}</h2>
      <p>{t("Mike adds these as your own. Match one if it goes by another name here.")}</p>
      <ul className="tr-card tr-import-lifts">{preview.unmatched.map(name => <li key={name}><span>{name}</span>
        <button type="button" className="tr-accent" onClick={() => onMatch(name)} aria-label={t("Match {name}", { name })}>{t("Match")}</button></li>)}</ul>
    </section>}
    {known.length > 0 && <section>
      <h2>{t("Matched lifts")}</h2>
      <ul className="tr-card tr-import-lifts">{known.slice(0, FIRST).map(lift)}</ul>
      <div className="tr-collapse" data-open={all} {...(!all ? { inert: "" } : {})}><div><ul className="tr-card tr-import-lifts tr-import-lifts-more">{known.slice(FIRST).map(lift)}</ul></div></div>
      {known.length > FIRST && <button type="button" className="tr-import-quiet" aria-expanded={all} onClick={() => { haptic("light"); setAll(a => !a); }}>
        {all ? t("Show fewer") : t("Show all {count}", { count: known.length })}</button>}
      {[...matches].map(([name, id]) => <p key={name} className="tr-import-match">{t("{name} is {exercise}", { name, exercise: exerciseLabel(id) })}
        <button type="button" className="tr-accent" onClick={() => onUnmatch(name)}>{t("Undo")}</button></p>)}
    </section>}
    {(preview.duplicateWorkouts > 0 || preview.problems.length > 0) && <p className="tr-import-skipped">{[
      preview.duplicateWorkouts > 0 && t("{count, plural, one {# workout is already in Mike.} other {# workouts are already in Mike.}}", { count: preview.duplicateWorkouts }),
      preview.problems.length > 0 && t("{count, plural, one {# line has no weight and reps to read, so it is left out.} other {# lines have no weight and reps to read, so they are left out.}}", { count: preview.problems.length }),
    ].filter(Boolean).join(" ")}</p>}
    <InlineReveal>{error && <p className="tr-import-error" role="alert">{error}</p>}</InlineReveal>
    <div className="tr-hist-sticky"><button type="button" className="tr-primary" onClick={onAdd}>{t("{count, plural, one {Add # workout} other {Add # workouts}}", { count: preview.workouts })}</button></div>
  </>;
}
