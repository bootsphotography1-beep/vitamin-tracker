import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { exportTextFile } from "../../lib/nativeShare";
import { buildWorkoutExport } from "../../lib/dataExport";
import { DEFAULT_INCREMENTS } from "../../lib/coach/rules";
import { byId, equipment } from "../../lib/train/workout";
import { newRecords } from "../../lib/train/progress";
import { requestNotificationAccess } from "../../lib/nativeNotifications";
import type { CoachSettings } from "../../lib/coach/types";
import { useAppState } from "../../state/AppStateContext";
import { Icon } from "../ui/Icon";
import { useTraining } from "./TrainingContext";
import { Sheet, Progress } from "./shared";
import { Workout } from "./Workout";
import { Completion } from "./Completion";
import { Introduction, Offer, PremiumDraft, UnderConstruction } from "./CoachScreens";
import { HowTo } from "./Exercises";
import { coachEnabled, quickLogEnabled } from "../../lib/mikeFeatures";

function Settings() {
  const {data,setData,premium}=useTraining();
  const [msg,report]=useState("");
  const s=data.settings;
  function patch(next:Partial<CoachSettings>) {
    setData(old=>({...old,settings:{...old.settings,...next}}));
  }
  async function download(csv:boolean) {
    try {
      await exportTextFile("Mike-workouts."+(csv?"csv":"json"),csv?"text/csv":"application/json",buildWorkoutExport(data,csv));
    } catch {report("Export canceled. You can try again.");}
  }
  return <>
    <h2>Train settings</h2>
    {coachEnabled() && premium && <button className="tr-toggle" role="switch" aria-checked={s.enabled} onClick={()=>patch({enabled:!s.enabled})}>Coach targets and suggestions<i/></button>}
    <div className="tr-tabs">{(["kg","lb"] as const).map(unit=><button key={unit} aria-pressed={s.unit===unit} onClick={()=>patch({unit,increments:DEFAULT_INCREMENTS[unit]})}>{unit}</button>)}</div>
    <small>New workouts use this unit. Past entries stay as typed.</small>
    {(Object.keys(s.increments) as (keyof typeof s.increments)[]).map((key,i)=>
      <label className="tr-detail" key={key+s.unit}>{["Upper body barbell","Lower body barbell","Dumbbell","Machine"][i]}
        <input inputMode="decimal" defaultValue={s.increments[key]} onBlur={e=>{
          const value=Number(e.target.value.replace(",","."));
          if(value>=.1 && value<=100) patch({increments:{...s.increments,[key]:value}});
          else e.target.value=String(s.increments[key]);
        }}/>
      </label>)}
    <button className="tr-toggle" role="switch" aria-checked={s.restTimerSound} onClick={()=>patch({restTimerSound:!s.restTimerSound})}>Rest timer sound<i/></button>
    <button className="tr-line" onClick={async()=>{const r=await requestNotificationAccess(); report(r.status==="authorized"?"Rest alerts are on.":"Allow notifications in Settings for rest alerts.");}}>Allow rest alerts<Icon name="reminders"/></button>
    <h3>Equipment for swaps</h3>
    {equipment.map(g=><button key={g} className="tr-toggle" role="switch" aria-checked={s.equipment.includes(g)} onClick={()=>patch({equipment:s.equipment.includes(g)?s.equipment.filter(a=>a!==g):[...s.equipment,g]})}>{g.replaceAll("-"," ")}<i/></button>)}
    <h3>Export your workouts</h3><p>Your workouts stay on this device.</p>
    <div className="tr-tabs"><button onClick={()=>download(true)}>Spreadsheet</button><button onClick={()=>download(false)}>Json file</button></div>
    <small role="status">{msg}</small>
  </>;
}
function History() {
  const {data}=useTraining();
  const [id,select]=useState("");
  const exercise=byId.get(id);
  if(exercise) return <><button className="tr-back" onClick={()=>select("")}><Icon name="chevronLeft"/>History</button><HowTo exercise={exercise}/></>;
  return <><h2>Workout history</h2>
    {!data.sessions.length && <p>Finish a workout to see your lifts and records here.</p>}
    {data.sessions.map((s,i)=>{
      const records=newRecords(s,data.sessions.slice(0,i));
      return <section className="tr-card" key={s.id}><h3>{s.date}</h3>
        {s.exercises.map((e,j)=><button key={j} className="tr-line" onClick={()=>select(e.exerciseId)}>
          <span>{byId.get(e.exerciseId)?.name}<small>{e.sets.length} sets · {records.filter(r=>r.exerciseId===e.exerciseId).length} records</small></span><Icon name="chevronRight"/>
        </button>)}</section>;
    }).reverse()}</>;
}

export function TrainOverlays() {
  const {data,page,show,premium,sheet,present}=useTraining();
  const {state}=useAppState();
  useEffect(()=>{
    const shell=document.querySelector<HTMLElement>(".phone-shell");
    if(!shell || (!page && !sheet)) return;
    shell.inert=true;
    const escape=(e:KeyboardEvent)=>{
      if(e.key==="Escape" && !document.querySelector(".tr-sheet[data-state=open]")) show(null);
    };
    document.addEventListener("keydown",escape);
    return ()=>{shell.inert=false;document.removeEventListener("keydown",escape);};
  },[page,sheet,show]);
  const coachOn=coachEnabled();
  const quickLogOn=quickLogEnabled();
  return createPortal(<>
    {data.draft && !state.quickLog.open && !state.portion && <Workout draft={data.draft}/>}
    {(page==="summary" || page==="records") && <Completion/>}
    {page==="quick"
      ? (quickLogOn ? (premium ? <PremiumDraft quick/> : <Offer/>) : <UnderConstruction source="quick"/>)
      : (page==="intro" || page==="reward" || page==="offer" || page==="chat")
        ? (coachOn
          ? ((page==="intro" || page==="reward") ? <Introduction/> : (page==="offer" || !premium) ? <Offer/> : <PremiumDraft quick={false}/>)
          : <UnderConstruction source="coach"/>)
        : null}
    <Sheet open={!!sheet} close={()=>present(null)} label={sheet==="progress"?"Reward progress":sheet==="history"?"Workout history":"Train settings"}>
      {sheet==="settings" ? <Settings/> : sheet==="history" ? <History/> : <>
        <span className="tr-green tr-tile"><Icon name="gift"/></span>
        <h2>Earn a free week of Premium</h2>
        <p>Work out 8 times and log food on 10 days in the last 14 days. One food counts for the day. You can earn this again.</p>
        <Progress/>
        <small>Last 14 days · Updates daily</small>
        <small>Unlocked in Mike with no App Store charge. You can’t earn a week during a trial. If you already subscribe, your plan stays the same.</small>
        <button className="tr-primary" onClick={()=>present(null)}>Got it</button>
      </>}
    </Sheet>
  </>,document.body);
}
