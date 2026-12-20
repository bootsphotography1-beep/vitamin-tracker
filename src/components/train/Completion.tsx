import { NutritionReview } from "./Nutrition";
import { newRecords, LB_TO_KG } from "../../lib/train/progress";
import { byId, plans } from "../../lib/train/workout";
import { useTraining } from "./TrainingContext";
import { coachEnabled } from "../../lib/mikeFeatures";
import { Burst } from "./shared";
import { WorkoutMuscleMap } from "./MuscleMap";
import { Icon } from "../ui/Icon";
import { useExitGhost } from "../motion/exitGhost";
import type { Exercise, WorkoutSession } from "../../lib/train/types";

/** A session counts for the summary only when it finished and was not deleted. */
function isLiveSession(s: WorkoutSession | undefined): s is WorkoutSession {
  return !!s && s.deletedAt === null && typeof s.endedAt === "string" && s.endedAt.trim().length > 0;
}

export function Completion() {
  const {data,subscribed,reward,show,page}=useTraining();
  const exit = useExitGhost<HTMLDivElement>("page", { scrollContainer: ".tr-scroll" });
  // Label the workout by the plan it was logged on: a week earned by this very
  // workout is revealed on the reward screen next, not here.
  const premium=subscribed || (reward.active && !data.rewardPending);
  const coaching=coachEnabled() && premium && data.settings.enabled;

  // The most recent live session: skip deleted or still-open ones so an emptied
  // or stale history never crashes the summary.
  const session = [...data.sessions].reverse().find(isLiveSession);

  // Resolve exercises without force-unwrapping: catalog first, then the person's
  // own custom exercises, so an older import or a removed custom lift still renders.
  const customById = new Map((data.customExercises ?? []).map(e => [e.id, e]));
  const resolveExercise = (id: string): Exercise | undefined => byId.get(id) ?? customById.get(id);

  if (!session) {
    return <div ref={exit} className="tr tr-full tr-completion" role="dialog" aria-modal="true" aria-label="Workout summary">
      <button className="tr-back" aria-label="Close" onClick={()=>show(null)}><Icon name="close" size={24}/></button>
      <div className="tr-scroll tr-center">
        <h1>Workout completed</h1>
        <p>No finished workout to summarise yet.</p>
      </div>
      <button className="tr-primary" onClick={()=>show(null)}>Done</button>
    </div>;
  }

  const lifts = session.exercises.map(x=>resolveExercise(x.exerciseId)).filter((e): e is Exercise => !!e);
  const worked=new Set(lifts.flatMap(e=>[...e.primary,...e.secondary]));
  // Compare only against other live sessions: deleted or unfinished history
  // must not suppress or inflate today's records.
  const history = data.sessions.filter(s => s.id !== session.id && isLiveSession(s));
  const records=newRecords(session,history);
  const duration=Math.max(1,Math.round((Date.parse(session.endedAt!)-Date.parse(session.startedAt))/60000));
  const name=plans.find(p=>p.id===session.programId)?.days.find(d=>d.id===session.dayId)?.name
    ?? data.plans.find(p=>p.id===session.customPlanId)?.name
    ?? session.name
    ?? "Workout";
  const tier=premium ? "Premium" : "Free";
  const number=(kg:number,lb:boolean)=>Number((kg/(lb?LB_TO_KG:1)).toFixed(2)).toLocaleString();
  const title=records.length+" new record"+(records.length===1?"":"s");
  const back=page==="records";
  return <div ref={exit} className="tr tr-full tr-completion" role="dialog" aria-modal="true" aria-label={back?title:"Workout completed"}>
    {!back && <Burst/>}
    <button className="tr-back" aria-label={back?"Back":"Close"} onClick={()=>show(back?"summary":null)}><Icon name={back?"chevronLeft":"close"} size={24}/></button>
    <div className="tr-scroll tr-center" key={page}>
      {back && <span className="tr-tile tr-green"><Icon name="trophy" size={24}/></span>}
      <h1>{back ? title : "Workout completed"}</h1>
      <p>{name} · {!back && (session.untimed ? "" : duration+" min · ")+session.exercises.flatMap(e=>e.sets).length+" sets · "}{tier}</p>
      {back ? <>
        {records.map(r=>{
          const unit=r.set.load!.unit;
          const value=(n:number)=>number(n,unit==="lb")+" "+unit;
          return <article key={r.exerciseId+r.basis} className="tr-card tr-record">
            <div className="tr-between"><strong>{r.kind==="heaviest"?"Heaviest weight":r.basis==="session"?"Most session volume":"Most volume"}</strong><b className="tr-accent">+{value(r.value-r.previous)}</b></div>
            <small>{resolveExercise(r.exerciseId)?.name ?? "Exercise"}</small>
            <div className="tr-pair"><span><small>Today</small><b>{value(r.value)}</b>
              <small>{r.basis==="session"?"Session total":r.set.load!.amount+" "+unit+" × "+r.set.reps+" reps"}</small></span>
              <span><small>Previous best</small><b>{r.previous ? value(r.previous):"–"}</b></span></div>
          </article>;
        })}
        <p>Volume is weight × reps for one set or the total across your working sets for that exercise.</p>
      </> : <>
        <article className="tr-card tr-body tr-mmap" data-testid="workout-muscle-map"><h3>Muscles worked</h3><WorkoutMuscleMap session={session}/><small>{[...worked].map(m=>m.replace("-"," ")).join(", ")}</small></article>
        {coaching && <NutritionReview/>}
        {records.length ? (
          <button className="tr-card tr-line" onClick={()=>show("records")}>
            <span className="tr-tile tr-green"><Icon name="trophy"/></span>
            <span>{title}<small>{[...new Set(records.map(r=>r.kind==="volume"?"Most volume":"Heaviest weight"))].join(" and ")}</small></span>
            <Icon name="chevronRight"/>
          </button>
        ) : (
          <div className="tr-card tr-line" role="note" data-testid="no-records-note">
            <span className="tr-tile tr-green"><Icon name="trophy"/></span>
            <span>No new records today<small>Keep building at your own pace.</small></span>
          </div>
        )}
      </>}
    </div>
    <button className="tr-primary" onClick={()=>show(!back && records.length?"records":null)}>{!back && records.length?"Next":"Done"}</button>
  </div>;
}
