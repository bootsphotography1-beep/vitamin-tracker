import { useState } from "react";
import { addDays } from "../../lib/dates";
import { byId, groups, plans, startDraft, jump } from "../../lib/train/workout";
import { nextTarget } from "../../lib/train/progress";
import type { Program } from "../../lib/train/types";
import { Icon } from "../ui/Icon";
import { coachEnabled } from "../../lib/mikeFeatures";
import { useTraining } from "./TrainingContext";
import { Coach, Progress, Sheet } from "./shared";

export function TrainScreen() {
  const { data, setData, premium, coaching, today, show, present } = useTraining();
  const coachOn = coachEnabled();
  const [library, browse] = useState(false);
  const [preview, select] = useState<Program>();
  const [day, setDay] = useState(0);
  const [expanded, expand] = useState<number | null>(0);
  const plan = plans.find(p => p.id === data.planId) ?? plans[3];
  const current = plan.days[data.day] ?? plan.days[0];
  const date = new Date(today + "T12:00");
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const offset = (first.getDay()+6)%7;
  const month = today.slice(0,7);
  const dates = data.sessions.filter(s => s.date.startsWith(month) && !s.deletedAt).map(s => s.date);
  const days = new Date(date.getFullYear(), date.getMonth()+1, 0).getDate();
  const start = (p?: Program, index = 0) => {
    if (!data.draft) {
      const draft = startDraft(data.settings.unit, p, index);
      setData(old => ({...old, draft, ...(p ? {planId:p.id,day:index} : {})}));
    }
    select(undefined); browse(false); show("logger");
  };
  const slot = current.slots[0];
  const lift = byId.get(slot.exerciseId)!;
  const target = nextTarget(slot,data.sessions,jump(lift,data.settings),data.settings.unit,data.resets[lift.id] ?? 0);
  const note = target.reason === "hold-after-pain" ? "Try a comfortable swap today. Check in with a professional if the pain continues." :
    target.load ? lift.name + " today: " + target.load.amount + " " + target.load.unit + " × " + target.reps.min + ". Leave 1 or 2 reps in the tank." :
    "Start with a challenging set of " + slot.reps.min + ". Stop with 1 or 2 good reps left.";
  if (library) return <div className="tr tr-home" key="library">
    <button className="tr-back" onClick={() => browse(false)}><Icon name="chevronLeft"/> Train</button>
    <h1 className="mike-page-title">Choose a program</h1>
    <p>All free, written in Mike’s own words.</p>
    <div className="tr-groups">{groups.map((g,i) => <section className="tr-card" key={g.name}>
      <button className="tr-line" aria-expanded={i === expanded} onClick={() => expand(i === expanded ? null : i)}>
        <span className="tr-tile"><Icon name={g.icon}/></span>
        <span>{g.name}<small>{g.plans.length} programs{g.plans.includes(plan) ? " · you’re on " + plan.name+" "+plan.days.length+"-day" : ""}</small></span>
        <Icon name="chevronDown" className="tr-caret"/>
      </button>
      <div className="tr-collapse" data-open={expanded===i} {...(expanded!==i ? {inert:""}:{})}><div>
        {g.plans.map(p => <button key={p.id} className="tr-line" onClick={() => {setDay(p.id === plan.id ? data.day : 0); select(p);}}>
          <span>{p.name}<small>{p.days.length>1 ? p.daysPerWeek+" days a week · "+p.sessionMinutes+" min" : p.summary}</small></span><Icon name="chevronRight"/>
        </button>)}
      </div></div>
    </section>)}</div>
    <button className="tr-secondary" onClick={() => start()}>{data.draft ? "Resume workout" : "Just log a workout"}</button>
    <Sheet open={!!preview} close={() => select(undefined)} label="Program detail">
      {preview && <>
        <h2>{preview.name}</h2><p>{preview.summary}</p>
        <div className="tr-tabs">{preview.days.map((d,i) => <button key={d.id} aria-pressed={day===i} onClick={() => setDay(i)}>{d.name}</button>)}</div>
        {preview.days[day].slots.map(s => <div className="tr-detail" key={s.id}>{byId.get(s.exerciseId)?.name} <span>{s.sets} × {s.reps.min}–{s.reps.max}</span></div>)}
        <button className="tr-primary" onClick={() => start(preview,day)}>{data.draft ? "Resume workout" : "Start this program"}</button>
      </>}
    </Sheet>
  </div>;
  return <div className="tr tr-home" key="train">
    <header className="tr-between">
      <div><small>{date.toLocaleDateString("en-US",{weekday:"long",month:"short",day:"numeric"})}</small><h1 className="mike-page-title" tabIndex={-1}>Train</h1></div>
      <button className="tr-avatar" aria-label="Coach" onClick={() => show(coachOn ? (premium ? "chat" : "intro") : "chat")}><Coach size={46}/></button>
    </header>
    <button className="tr-card tr-calendar" aria-label="Workout history" onClick={() => present("history")}>
      <span className="tr-between">{date.toLocaleDateString("en-US",{month:"long"})}<small>{dates.length} workout{dates.length===1 ? "" : "s"}</small></span>
      <span className="tr-days">
        {Array.from("MTWTFSS").map((s,i) => <small key={i}>{s}</small>)}
        {Array.from({length: Math.ceil((days+offset)/7)*7},(_,i) => {
          const d = new Date(first.getFullYear(),first.getMonth(),i+1-offset);
          const dayKey = month + "-" + String(d.getDate()).padStart(2,"0");
          const inside = d.getMonth()===first.getMonth();
          return <span key={dayKey+i} data-done={inside && dates.includes(dayKey)} data-today={inside && today===dayKey} data-muted={!inside || dayKey>today}>{d.getDate()}</span>;
        })}
      </span>
    </button>
    <button className="tr-primary" onClick={() => start(plan,data.day)}><Icon name="train"/>{data.draft ? "Resume workout" : "Start workout"}</button>
    <button className="tr-line tr-card" onClick={() => browse(true)}>
      <span className="tr-tile"><Icon name="library"/></span>
      <span>Choose a program<small>{plan.name} {plan.days.length>1 && plan.days.length+"-day"} · {current.name.replace("Full body ","Day ")} today</small></span><Icon name="chevronRight"/>
    </button>
    {!coachOn ? <button className="tr-line tr-card" onClick={() => show("chat")}>
      <Coach size={40}/>
      <span>Coach<small>Under construction</small></span><Icon name="chevronRight"/>
    </button> : premium ? <button className="tr-card tr-reward" onClick={() => show("chat")}>
      <span className="tr-line"><Coach size={40}/><span>Coach<small>Mike’s note for today</small></span><Icon name="chevronRight"/></span>
      <span className="tr-note">{coaching ? note : "Turn on coaching in Train settings for workout targets."}</span>
    </button> : <button className="tr-card tr-reward" onClick={() => present("progress")}>
      <span className="tr-line"><span className="tr-tile tr-green"><Icon name="gift"/></span><span>Free week of Premium<small>Last 14 days · {shortDate(addDays(today,-13))} – {shortDate(today)}</small></span><Icon name="chevronRight"/></span>
      <Progress/>
    </button>}
    {!data.sessions.length && <small className="tr-safety">Lift within your limits. Stop if a movement hurts.</small>}
    <div className="tr-links"><button onClick={() => present("history")}>History</button><button onClick={() => present("settings")}>Train settings</button></div>
  </div>;
}

function shortDate(day: string) {
  return new Date(day+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric"});
}
