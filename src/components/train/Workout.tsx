import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Icon } from "../ui/Icon";
import { useUndoToast } from "../motion/UndoToast";
import { useReducedMotion } from "../motion/useReducedMotion";
import { haptic } from "../../lib/haptics";
import { byId, canComplete, clock, finishDraft, jump, newLift, newRow, plans, restInput, type Draft, type Lift, type Row } from "../../lib/train/workout";
import { nextTarget, trend } from "../../lib/train/progress";
import type { Exercise } from "../../lib/train/types";
import { Coach, Sheet } from "./shared";
import { useTraining } from "./TrainingContext";
import { ExercisePicker, HowTo } from "./Exercises";

type Panel = { type: "rest" | "set"; lift: Lift; row: Row } |
  { type: "notes" | "detail" | "actions" | "swap" | "pain" | "target"; lift: Lift } | { type:"add" };

function RestForm({lift,row,apply}: {lift:Lift;row:Row;apply:(seconds:number,all:boolean)=>void}) {
  const [same, toggle] = useState(true);
  const [value, type] = useState(clock(row.rest));
  const seconds = restInput(value);
  return <form onSubmit={e => {e.preventDefault(); if(seconds!==null) apply(seconds,same);}}>
    <div className="tr-between"><h2>Rest after set {lift.rows.indexOf(row)+1}</h2><button className="tr-accent" disabled={seconds===null}>Done</button></div>
    <p>{byId.get(lift.slot.exerciseId)?.name}</p>
    <input aria-label="Minutes and seconds" inputMode="numeric" autoFocus className="tr-rest-input" value={value}
      onFocus={e => e.currentTarget.select()} onChange={e => {
        const digits = e.target.value.replace(/\D/g,"").slice(-4);
        type(digits.length<3 ? digits : digits.slice(0,-2)+":"+digits.slice(-2));
      }}/>
    <button type="button" role="switch" aria-checked={same} className="tr-toggle" onClick={() => toggle(!same)}>Same rest for every set of {byId.get(lift.slot.exerciseId)?.name.toLowerCase()}<i/></button>
    <small>{seconds===null ? "Use minutes and seconds, like 2:30." : "The countdown starts when you tick the set."}</small>
  </form>;
}

function useMinimize(open:boolean, close:()=>void) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const gestureMoved = useRef(false);
  const gesture = useRef({origin:0, last:0, time:0, velocity:0, drag:0, moving:false});
  const initialized = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current!;
    const g = gesture.current;
    if (!initialized.current) {
      initialized.current = true;
      if (!open) g.drag=el.offsetHeight-143;
      else el.animate(reduced ? [{opacity:0},{opacity:1}] : [{transform:"translateY(100%)"},{transform:"none"}],
        {duration:reduced?160:500,easing:"cubic-bezier(.32,.72,0,1)"});
      return;
    }
    const h = el.offsetHeight;
    const end = h - 143;
    const animation=el.getAnimations()[0];
    const start = getComputedStyle(el);
    const from = {transform:start.transform,opacity:start.opacity,borderRadius:start.borderRadius};
    if (animation) g.drag=el.getBoundingClientRect().top;
    else {
      from.opacity=open?"0":"1";
      from.transform=open?"translateY("+end+"px) scale(.87,.07)":"translateY("+g.drag+"px)";
    }
    el.getAnimations().forEach(a => a.cancel());
    el.style.transform = "";
    const distance = open ? 0 : end;
    const delta = distance - g.drag;
    const v = Math.max(-2,Math.min(3,g.velocity));
    const frames: Keyframe[] = [];
    // Damped spring sampled once, then run on WebKit’s compositor.
    for (let i=0;i<=30;i++) {
      const t=i/60;
      const progress = i===30 ? 1 : 1 - Math.exp(-14*t)*(Math.cos(11*t)+(14-v*1000/(delta||h))/11*Math.sin(11*t));
      const y = g.drag+delta*progress;
      const f = Math.max(0,Math.min(1,y/end));
      frames.push({transform:"translateY("+y+"px) scale("+(1-f*.13)+","+(1-f*.93)+")",
        opacity: Math.min(1, (1-f)*5), borderRadius: f*42+"px"});
    }
    frames[0] = from;
    el.animate(reduced ? [{opacity:from.opacity},{opacity:open?1:0}] : frames,
      {duration:reduced ? 160 : 500, easing:"linear"});
    g.drag=distance; g.velocity=0;
  },[open,reduced]);
  const down = (e:PointerEvent<HTMLButtonElement>) => {
    const el=ref.current!, g=gesture.current;
    const current=el.getBoundingClientRect().top;
    el.getAnimations().forEach(a => a.cancel());
    gestureMoved.current=false;
    g.origin=e.clientY-current; g.last=e.clientY; g.time=e.timeStamp; g.velocity=0; g.moving=true; g.drag=current;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e:PointerEvent<HTMLButtonElement>) => {
    const g=gesture.current;
    if(!g.moving) return;
    g.velocity=(e.clientY-g.last)/Math.max(1,e.timeStamp-g.time);
    g.last=e.clientY; g.time=e.timeStamp;
    g.drag=Math.max(0,e.clientY-g.origin);
    if(g.drag>5) gestureMoved.current=true;
    if(!reduced) ref.current!.style.transform="translateY("+g.drag+"px)";
  };
  const up = (e:PointerEvent<HTMLButtonElement>) => {
    const g=gesture.current, el=ref.current!;
    if (!g.moving) return;
    g.moving=false;
    if (e.type!=="pointercancel" && (g.drag>el.offsetHeight*.4 || (g.velocity>.6 && e.timeStamp-g.time<90))) close();
    else {
      const from=el.style.transform;
      el.style.transform="";
      if (!reduced && from) el.animate([{transform:from},{transform:"none"}],{ duration:240,easing:"cubic-bezier(.22,1,.36,1)" });
      g.drag=0; g.velocity=0;
    }
  };
  return {ref,gestureMoved,handle:{onPointerDown:down,onPointerMove:move,onPointerUp:up,onPointerCancel:up}};
}

export function Workout({draft:d}:{draft:Draft}) {
  const {data,setData,premium,coaching,page,show,sheet} = useTraining();
  const {showUndoToast,dismissUndoToast} = useUndoToast();
  const [now,tick] = useState(Date.now);
  const [panel,present] = useState<Panel>();
  const [invalid,mark] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const open = page==="logger";
  const reduce = useReducedMotion();
  const minimize = () => { (document.activeElement as HTMLElement)?.blur(); show(null); };
  const {ref,handle,gestureMoved} = useMinimize(open,minimize);
  const swipe = useRef({x:0,y:0});
  const timer=d.timer;
  const left = timer ? Math.max(0,Math.ceil((timer.endAt-now)/1000)) : 0;
  const elapsed=clock(Math.floor((now-d.start)/1000));
  const rows=d.lifts.flatMap(l=>l.rows);
  const sub=elapsed+"  ·  "+rows.filter(r=>r.done).length+" of "+rows.length+" sets";
  const tier=premium ? "Premium" : "Free";
  const rest=left ? "  ·  rest "+clock(left) : "";
  const save=(draft:Draft) => setData(old=>({...old,draft}));
  const patch=(lift:Lift, update:Partial<Lift>, time=d.timer) =>
    save({...d,lifts:d.lifts.map(l=>l.id===lift.id ? {...l,...update} : l), timer:time});
  const edit=(l:Lift, row:Row, update:Partial<Row>) => {
    if (invalid===row.id) mark("");
    save({...d,lifts:d.lifts.map(a=>a===l ? {...a,rows:l.rows.map(r=>r===row ? {...r,...update,done:undefined}:r)}:a),
      timer:timer?.id===row.id ? undefined:timer});
  };
  useEffect(()=>{
    const refresh=()=>tick(Date.now());
    const interval=setInterval(refresh,500);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{clearInterval(interval);document.removeEventListener("visibilitychange",refresh);};
  },[]);
  useEffect(()=>{
    if(timer && !left) {
      if (Math.abs(Date.now()-timer.endAt)<1500) haptic("light");
      setData(old=>old.draft?.timer===timer ? {...old,draft:{...old.draft,timer:undefined}}:old);
    }
  },[left,timer,setData]);

  const highlight=(r:Row)=>{
    const el=document.getElementById(r.id), scroller=scroll.current;
    if (!el || !scroller) return;
    const start=scroller.scrollTop;
    const diff=el.getBoundingClientRect().top-scroller.getBoundingClientRect().top-scroller.clientHeight*.45;
    const time=performance.now();
    const frame=(now:number)=>{
      const p=reduce ? 1 : Math.min(1,(now-time)/300);
      scroller.scrollTop=start+diff*(p<.5 ? 4*p*p*p : 1-Math.pow(-2*p+2,3)/2);
      if(p<1) requestAnimationFrame(frame);
      else mark(r.id);
    };
    requestAnimationFrame(frame);
  };
  const finish=()=>{
    const session=finishDraft(d);
    if (!session) {
      const missing=rows.find(r=>!r.done);
      if (missing) highlight(missing); else present({type:"add"});
      return;
    }
    dismissUndoToast();
    const plan=plans.find(p=>p.id===d.programId);
    const resets = {...data.resets};
    if(coaching) for(const l of d.lifts) {
      const id=l.slot.exerciseId;
      if (nextTarget(l.slot,data.sessions,jump(byId.get(id)!,data.settings),d.unit,resets[id]??0).reason==="reset") resets[id]=(resets[id]??0)+1;
    }
    setData(old=>({...old, draft:undefined,resets, sessions:[...old.sessions,session],
      day:plan ? (old.day+1)%plan.days.length : old.day}));
    show("summary"); haptic("success");
  };
  const discard=()=>{
    show(null); setData(old=>({...old,draft:undefined}));
    showUndoToast({variant:"train",message:"Workout discarded",durationMs:6000,onUndo:()=>{
      setData(old=>({...old,draft:d})); show("logger");
    }});
  };
  const remove=(l:Lift,row?:Row)=>{
    const keep=l.rows.filter(r=>r!==row);
    const whole=!row || !keep.length;
    const lifts=whole ? d.lifts.filter(a=>a!==l) : d.lifts.map(a=>a===l ? {...l,rows:keep}:a);
    save({...d,lifts,timer:lifts.some(a=>a.rows.some(r=>r.id===timer?.id)) ? timer:undefined});
    present(undefined);
    showUndoToast({variant:"train",message:whole ? "Exercise removed":"Set removed",durationMs:6000,onUndo:()=>{
      setData(old=>{
        if(!old.draft || old.draft.id!==d.id) return old;
        const lifts=[...old.draft.lifts];
        if(whole) lifts.splice(d.lifts.indexOf(l),0,l);
        else {
          const i=lifts.findIndex(a=>a.id===l.id && a.slot.exerciseId===l.slot.exerciseId);
          if(i<0) return old;
          const rows=[...lifts[i].rows]; rows.splice(l.rows.indexOf(row!),0,row!);
          lifts[i]={...lifts[i],rows};
        }
        return {...old,draft:{...old.draft,lifts}};
      });
    }});
  };
  function check(l:Lift,r:Row,exercise:Exercise) {
    if (!canComplete(r,exercise,d.unit)) { highlight(r); return; }
    const now=Date.now(); tick(now); mark("");
    const done=r.done ? undefined : new Date(now).toISOString();
    const timer=done && r.rest ? {id:r.id,seconds:r.rest,endAt:now+r.rest*1000} : d.timer?.id===r.id ? undefined : d.timer;
    save({...d,timer,lifts:d.lifts.map(a=>a===l ? {...a,rows:a.rows.map(b=>b===r ? {...r,done}:b)}:a)});
    if(done) haptic("success");
  }
  function call(l:Lift) {
    const e=byId.get(l.slot.exerciseId)!;
    const count=data.resets[e.id]??0;
    const target=nextTarget(l.slot,data.sessions,jump(e,data.settings),d.unit,count);
    if(target.reason==="hold-after-pain") return "Hold or swap";
    if(trend(e.id,data.sessions,l.slot.sets,count)==="plateau") return "Try a swap";
    if(l.rows.some(r=>r.done && +r.reps>=l.slot.reps.max+3)) return "Add a little weight";
    return (target.load ? target.load.amount+" "+d.unit+" × ":"Aim for ")+target.reps.min+(target.load?"":" reps");
  }
  const close=()=>present(undefined);
  const selected=panel && "lift" in panel ? panel.lift : undefined;
  return <>
    {!page && !sheet && <button className="tr tr-bubble" onClick={()=>show("logger")}>
      <span className="tr-tile"><Icon name="train"/></span><span>Workout in progress · {tier}<small>{d.name} · {elapsed}{rest}</small></span><Icon name="chevronUp"/>
    </button>}
    <div ref={ref} className="tr tr-full tr-logger" role="dialog" aria-modal="true" aria-label="Workout" data-open={open} {...(!open ? {inert:""}:{})}>
      <div className="tr-header">
        <button className="tr-grab" aria-label="Minimize workout" {...handle} onClick={e=>{if(e.detail===0 || !gestureMoved.current) minimize();}}/>
        <button aria-label="Minimize" onClick={minimize}><Icon name="chevronDown" size={24}/></button>
        <div><strong>{d.name} · {tier}</strong><small>{sub}{rest}</small></div>
        <button className="tr-primary" onClick={finish}>Finish</button>
      </div>
      <div className="tr-scroll" ref={scroll}>
        {d.lifts.map(l=>{
          const exercise=byId.get(l.slot.exerciseId)!;
          const last=data.sessions.slice().reverse().flatMap(s=>s.exercises).find(a=>a.exerciseId===exercise.id);
          const body=exercise.loadKind==="bodyweight";
          return <section key={l.id} className="tr-card tr-lift">
            <div className="tr-between">
              <button className="tr-title" onClick={()=>present({type:"detail",lift:l})}>{exercise.name}</button>
              <button aria-label={"Options for "+exercise.name} onClick={()=>present({type:"actions",lift:l})}><Icon name="more"/></button>
            </div>
            {coaching && <button className="tr-call" onClick={()=>present({type:"target",lift:l})}><Coach size={32}/>Mike’s call · {call(l)} <Icon name="info"/></button>}
            <div className="tr-set tr-label"><span>Set</span><span>Last time</span><span>Weight</span><span>Reps</span><span>Rest</span><Icon name="check" size={16}/></div>
            {l.rows.map((r,i)=>{
              const prev=last?.sets[i];
              const running=timer?.id===r.id && left>0;
              return <div className="tr-set" key={r.id} id={r.id} data-done={!!r.done} data-invalid={invalid===r.id}
                onTouchStart={e=>{swipe.current={x:e.touches[0].clientX,y:e.touches[0].clientY};}}
                onTouchEnd={e=>{if(swipe.current.x-e.changedTouches[0].clientX>95 && Math.abs(swipe.current.y-e.changedTouches[0].clientY)<40)remove(l,r);}}>
                <button aria-label={"Set "+(i+1)+" actions"} onClick={()=>present({type:"set",lift:l,row:r})}>{r.kind==="working"?i+1:r.kind==="warmup"?"W":"D"}</button>
                <span>{prev ? (prev.load ? prev.load.amount+(prev.load.unit!==d.unit ? prev.load.unit : "")+" × ":"")+prev.reps : "–"}</span>
                {body ? <span>–</span> : <label><input inputMode="decimal" aria-label={exercise.name+" weight "+(i+1)} placeholder={d.unit} value={r.weight}
                  onChange={e=>{const weight=e.target.value.replace(",","."); if(/^\d{0,4}(\.\d{0,3})?$/.test(weight)) edit(l,r,{weight});}}/>
                  {r.weight && r.weight.length<=4 && <span>{d.unit}</span>}</label>}
                <input inputMode="numeric" aria-label={exercise.name+" reps "+(i+1)} placeholder="–" value={r.reps} onChange={e=>edit(l,r,{reps:e.target.value.replace(/\D/g,"").slice(0,3)})}/>
                <div className="tr-box">
                  <button onClick={()=>present({type:"rest",lift:l,row:r})} aria-label={"Rest after set "+(i+1)}>
                    <Icon name="timer" size={16}/>{clock(running ? left:r.rest)}
                    {running && <i key={timer.endAt} style={{transform:"scaleX("+Math.max(0,(timer.endAt-now)/(timer.seconds*1000))+")"}}/>}
                  </button>
                  <button aria-label={"Complete set "+(i+1)} aria-pressed={!!r.done} onClick={()=>check(l,r,exercise)}><Icon name="check"/></button>
                </div>
              </div>;
            })}
            <div className="tr-lift-actions">
              <button onClick={()=>patch(l,{rows:[...l.rows,newRow(l.rows.at(-1)!.rest)]})}><Icon name="plus"/>Add set</button>
              <button onClick={()=>present({type:"notes",lift:l})}><Icon name="edit" size={16}/>Notes</button>
            </div>
            {l.note && <p>{l.note}</p>}
          </section>;
        })}
        <button className="tr-secondary" onClick={()=>present({type:"add"})}><Icon name="plus"/> Add exercise</button>
        <button className="tr-danger" onClick={discard}>Discard workout</button>
      </div>
    </div>
    <Sheet open={!!panel} close={close} label="Workout options">
      {panel?.type==="rest" && <RestForm lift={panel.lift} row={panel.row} apply={(seconds,all)=>{
        const rows=panel.lift.rows.map(r=>all || r===panel.row ? {...r,rest:seconds}:r);
        const active=rows.find(r=>r.id===timer?.id);
        const changed=active && (all || active.id===panel.row.id);
        save({...d,lifts:d.lifts.map(l=>l===panel.lift ? {...l,rows}:l), timer:changed ? (seconds ? {id:active.id,endAt:Date.now()+seconds*1000,seconds}:undefined) : timer});
        close();
      }}/>}
      {panel?.type==="set" && <>
        <h2>Set type</h2>
        {(["working","warmup","drop"] as const).map((kind,i)=><button key={kind} className="tr-line" onClick={()=>{
          patch(panel.lift,{rows:panel.lift.rows.map(r=>r===panel.row?{...r,kind}:r)}); close();
        }}>{["Working set","Warm-up","Drop set"][i]}{panel.row.kind===kind && <Icon name="check"/>}</button>)}
        <button className="tr-danger" onClick={()=>remove(panel.lift,panel.row)}>Delete set</button>
      </>}
      {selected && panel?.type==="notes" && <form onSubmit={e=>{e.preventDefault();patch(selected,{note:String(new FormData(e.currentTarget).get("note")).trim()});close();}}>
        <h2>Notes</h2><textarea name="note" autoFocus defaultValue={selected.note} maxLength={500}/><button className="tr-primary">Done</button>
      </form>}
      {selected && panel?.type==="actions" && <>
        <h2>{byId.get(selected.slot.exerciseId)?.name}</h2>
        {(["detail","swap","pain"] as const).map((type,i)=><button key={type} className="tr-line" onClick={()=>{
          if(type==="pain") patch(selected,{rows:selected.rows.map(r=>({...r,pain:true}))});
          present({type,lift:selected});
        }}>{["How to and history","Swap exercise","This hurt"][i]}<Icon name="chevronRight"/></button>)}
        <button className="tr-danger" onClick={()=>remove(selected)}>Remove exercise</button>
      </>}
      {selected && panel?.type==="detail" && <HowTo exercise={byId.get(selected.slot.exerciseId)!} swap={()=>present({type:"swap",lift:selected})}/>}
      {selected && panel?.type==="target" && <><h2>Mike’s call · {call(selected)}</h2>
        <p>Use a challenging load you can control. Leave 1 or 2 reps in reserve. Once you hit your targets, move up one increment.</p>
        <button className="tr-secondary" onClick={()=>present({type:"swap",lift:selected})}>See swaps</button></>}
      {(panel?.type==="swap" || panel?.type==="pain" || panel?.type==="add") &&
        <ExercisePicker pain={panel.type==="pain"} original={selected?.slot.exerciseId} choose={id=>{
          const replacement=newLift(id,selected?.slot);
          const lifts=selected ? d.lifts.flatMap(l=>l.id===selected.id ? [
            ...(l.rows.some(r=>r.done) ? [{...l,rows:l.rows.filter(r=>r.done)}] : []),replacement
          ] : [l]) : [...d.lifts,replacement];
          save({...d,lifts}); close();
          if (!selected) setTimeout(()=>scroll.current?.scrollTo({top:scroll.current.scrollHeight,behavior:reduce?"auto":"smooth"}),80);
        }}/>}
    </Sheet>
  </>;
}
