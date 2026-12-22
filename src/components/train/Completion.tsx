import { formatList, formatNumber, msg, useT } from "../../i18n";
import { NutritionReview } from "./Nutrition";
import { newRecords, LB_TO_KG } from "../../lib/train/progress";
import { byId, plans } from "../../lib/train/workout";
import { useTraining } from "./TrainingContext";
import { coachEnabled } from "../../lib/mikeFeatures";
import { Burst } from "./shared";
import { WorkoutMuscleMap } from "./MuscleMap";
import { RoutineUpdate } from "./RoutineUpdate";
import { Icon } from "../ui/Icon";
import { useEffect, useState } from "react";
import { usePresence } from "../motion/usePresence";
import type { Exercise, MuscleGroup, WorkoutSession } from "../../lib/train/types";
import { sessionMinutes } from "../../lib/train/stats";

const MUSCLE_LABELS: Record<MuscleGroup, string> = {
  chest: msg("chest"),
  "upper-back": msg("upper back"),
  lats: msg("lats"),
  shoulders: msg("shoulders"),
  "rear-delts": msg("rear delts"),
  biceps: msg("biceps"),
  triceps: msg("triceps"),
  forearms: msg("forearms"),
  quads: msg("quads"),
  hamstrings: msg("hamstrings"),
  glutes: msg("glutes"),
  calves: msg("calves"),
  adductors: msg("adductors"),
  core: msg("core"),
};

/** A session counts for the summary only when it finished and was not deleted. */
function isLiveSession(s: WorkoutSession | undefined): s is WorkoutSession {
  return !!s && s.deletedAt === null && typeof s.endedAt === "string" && s.endedAt.trim().length > 0;
}

export function Completion() {
  const t = useT();
  const {data,premium,show,page}=useTraining();
  const [open, setOpen] = useState(true);
  const { panelRef, phase } = usePresence(open, () => show(null));
  const dismiss = () => setOpen(false);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".tr-sheet,dialog[open]")) dismiss();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);
  const modal = {
    ref: panelRef, className: "tr tr-full tr-completion", "data-state": phase,
    ...(!open ? { inert: "" } : {}),
  };
  const coaching=coachEnabled() && premium && data.settings.enabled;

  // The most recent live session: skip deleted or still-open ones so an emptied
  // or stale history never crashes the summary.
  const session = [...data.sessions].reverse().find(isLiveSession);

  // Resolve exercises without force-unwrapping: catalog first, then the person's
  // own custom exercises, so an older import or a removed custom lift still renders.
  const customById = new Map((data.customExercises ?? []).map(e => [e.id, e]));
  const resolveExercise = (id: string): Exercise | undefined => byId.get(id) ?? customById.get(id);

  if (!session) {
    return <div {...modal} role="dialog" aria-modal="true" aria-label={t("Workout summary")}>
      <button className="tr-back" aria-label={t("Close")} onClick={dismiss}><Icon name="close" size={24}/></button>
      <div className="tr-scroll tr-center">
        <h1>{t("Workout completed")}</h1>
        <p>{t("No finished workout to summarise yet.")}</p>
      </div>
      <button className="tr-primary" onClick={dismiss}>{t("Done")}</button>
    </div>;
  }

  const lifts = session.exercises.map(x=>resolveExercise(x.exerciseId)).filter((e): e is Exercise => !!e);
  const worked=new Set(lifts.flatMap(e=>[...e.primary,...e.secondary]));
  // Compare only against other live sessions: deleted or unfinished history
  // must not suppress or inflate today's records.
  const history = data.sessions.filter(s => s.id !== session.id && isLiveSession(s));
  const records=newRecords(session,history);
  const duration=sessionMinutes(session);
  const name=plans.find(p=>p.id===session.programId)?.days.find(d=>d.id===session.dayId)?.name
    ?? data.plans.find(p=>p.id===session.customPlanId)?.name
    ?? session.name
    ?? t("Workout");
  const tier=premium ? t("Premium") : t("Free");
  const number=(kg:number,lb:boolean)=>formatNumber(Number((kg/(lb?LB_TO_KG:1)).toFixed(2)));
  const title=t("{count, plural, one {# new record} other {# new records}}", { count: records.length });
  const back=page==="records";
  const setCount = session.exercises.flatMap(e=>e.sets).length;
  const meta = session.untimed
      ? t("{name} · {setCount, plural, one {# set} other {# sets}} · {tier}", { name, setCount, tier })
      : t("{name} · {duration, plural, one {# min} other {# min}} · {setCount, plural, one {# set} other {# sets}} · {tier}", { name, duration, setCount, tier });
  return <div {...modal} role="dialog" aria-modal="true" aria-label={back?title:t("Workout completed")}>
    <Burst/>
    <button className="tr-back" aria-label={back?t("Back"):t("Close")} onClick={back ? () => show("summary") : dismiss}><Icon name={back?"chevronLeft":"close"} size={24}/></button>
    <div className="tr-completion-pages">
      <div className="tr-scroll tr-center" {...(back ? { inert: "", "aria-hidden": true } : {})}>
        <h1>{t("Workout completed")}</h1>
        <p>{meta}</p>
        <RoutineUpdate session={session}/>
        <article className="tr-card tr-body tr-mmap" data-testid="workout-muscle-map"><h3>{t("Muscles worked")}</h3><WorkoutMuscleMap session={session}/><small>{[...worked].map(m=>t(MUSCLE_LABELS[m])).join(", ")}</small></article>
        {coaching && <NutritionReview/>}
        {records.length ? (
          <button className="tr-card tr-line" onClick={()=>show("records")}>
            <span className="tr-tile tr-green"><Icon name="trophy"/></span>
            <span>{title}<small>{formatList([...new Set(records.map(r=>r.kind==="volume"?t("Most volume"):t("Heaviest weight")))])}</small></span>
            <Icon name="chevronRight"/>
          </button>
        ) : (
          <div className="tr-card tr-line" role="note" data-testid="no-records-note">
            <span className="tr-tile tr-green"><Icon name="trophy"/></span>
            <span>{t("No new records today")}</span>
          </div>
        )}
      </div>
      {records.length > 0 && <div className="tr-scroll tr-center tr-records" {...(!back ? { inert: "", "aria-hidden": true } : {})}>
        <span className="tr-tile tr-green"><Icon name="trophy" size={24}/></span>
        <h1>{title}</h1>
        <p>{t("{name} · {tier}", { name, tier })}</p>
        {records.map(r=>{
          const unit=r.set.load!.unit;
          const value=(n:number)=>number(n,unit==="lb")+" "+unit;
          const catalogEx = byId.get(r.exerciseId);
          const customEx = customById.get(r.exerciseId);
          const exName = catalogEx ? t(catalogEx.name) : customEx ? customEx.name : t("Exercise");
          return <article key={r.exerciseId+r.basis} className="tr-card tr-record">
            <div className="tr-between"><strong>{r.kind==="heaviest"?t("Heaviest weight"):r.basis==="session"?t("Most session volume"):t("Most volume")}</strong><b className="tr-accent">+{value(r.value-r.previous)}</b></div>
            <small>{exName}</small>
            <div className="tr-pair"><span><small>{t("Today")}</small><b>{value(r.value)}</b>
              <small>{r.basis==="session"?t("Session total"):t("{amount} {unit} × {reps, plural, one {# rep} other {# reps}}", { amount: r.set.load!.amount, unit, reps: r.set.reps })}</small></span>
              <span><small>{t("Previous best")}</small><b>{r.previous ? value(r.previous):"–"}</b></span></div>
          </article>;
        })}
        <p>{t("Volume is weight × reps for one set or the total across your working sets for that exercise.")}</p>
      </div>}
    </div>
    <button className="tr-primary" onClick={dismiss}>{t("Done")}</button>
  </div>;
}
