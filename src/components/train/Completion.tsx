import { NutritionReview } from "./Nutrition";
import { newRecords, LB_TO_KG } from "../../lib/train/progress";
import { byId, plans } from "../../lib/train/workout";
import { useTraining } from "./TrainingContext";
import { coachEnabled } from "../../lib/mikeFeatures";
import { Burst } from "./shared";
import { WorkoutMuscleMap } from "./MuscleMap";
import { Icon } from "../ui/Icon";

export function Completion() {
  const {data,subscribed,reward,show,page}=useTraining();
  // Label the workout by the plan it was logged on: a week earned by this very
  // workout is revealed on the reward screen next, not here.
  const premium=subscribed || (reward.active && !data.rewardPending);
  const coaching=coachEnabled() && premium && data.settings.enabled;
  const session=data.sessions.at(-1)!;
  const lifts=session.exercises.map(x=>byId.get(x.exerciseId)!);
  const worked=new Set(lifts.flatMap(e=>[...e.primary,...e.secondary]));
  const records=newRecords(session,data.sessions.slice(0,-1));
  const duration=Math.max(1,Math.round((Date.parse(session.endedAt!)-Date.parse(session.startedAt))/60000));
  const name=plans.find(p=>p.id===session.programId)?.days.find(d=>d.id===session.dayId)?.name ?? "Workout";
  const tier=premium ? "Premium" : "Free";
  const number=(kg:number,lb:boolean)=>Number((kg/(lb?LB_TO_KG:1)).toFixed(2)).toLocaleString();
  const title=records.length+" new record"+(records.length===1?"":"s");
  const back=page==="records";
  return <div className="tr tr-full tr-completion">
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
            <small>{byId.get(r.exerciseId)?.name}</small>
            <div className="tr-pair"><span><small>Today</small><b>{value(r.value)}</b>
              <small>{r.basis==="session"?"Session total":r.set.load!.amount+" "+unit+" × "+r.set.reps+" reps"}</small></span>
              <span><small>Previous best</small><b>{r.previous ? value(r.previous):"–"}</b></span></div>
          </article>;
        })}
        <p>Volume is weight × reps for one set or the total across your working sets for that exercise.</p>
      </> : <>
        <article className="tr-card tr-body tr-mmap" data-testid="workout-muscle-map"><h3>Muscles worked</h3><WorkoutMuscleMap session={session}/><small>{[...worked].map(m=>m.replace("-"," ")).join(", ")}</small></article>
        {coaching && <NutritionReview/>}
        <button className="tr-card tr-line" onClick={()=>show(records.length?"records":null)}>
          <span className="tr-tile tr-green"><Icon name="trophy"/></span>
          <span>{records.length?title:"No new records today"}<small>{records.length?[...new Set(records.map(r=>r.kind==="volume"?"Most volume":"Heaviest weight"))].join(" and "):"Keep building at your own pace."}</small></span>
          {!!records.length && <Icon name="chevronRight"/>}
        </button>
      </>}
    </div>
    <button className="tr-primary" onClick={()=>show(!back && records.length?"records":null)}>{!back && records.length?"Next":"Done"}</button>
  </div>;
}
