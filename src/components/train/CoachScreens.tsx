import { useEffect, useRef, useState, type TouchEvent } from "react";
import { useTraining } from "./TrainingContext";
import { usePremium } from "../../state/PremiumContext";
import { useAppState } from "../../state/AppStateContext";
import { isNativeIOS } from "../../lib/nativeAuth";
import { startSpeechCapture, type SpeechCaptureSession } from "../../lib/nativeSpeech";
import { TERMS_URL } from "../../lib/legalLinks";
import { PRIVACY_POLICY_URL } from "../../lib/aiConsent";
import { WEB_PREMIUM_MESSAGES } from "../../lib/premiumGate";
import { coachEnabled } from "../../lib/mikeFeatures";
import { createCoachHaikuClient } from "../../lib/coach/haiku";
import { quickLogMeal } from "../../lib/coach/quickLog";
import { addDays } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Burst, Coach } from "./shared";
import { Icon } from "../ui/Icon";

// Placeholder IDs only. Do not transact until the Coach placement and introductory
// offers are configured and StoreKit has returned the localized products.
export const COACH_PRODUCTS = { yearly:"placeholder.coach.yearly", monthly:"placeholder.coach.monthly" };
const client = createCoachHaikuClient({ enabled:false });

export function Offer() {
  const {show,today,trialAvailable}=useTraining();
  const {restorePurchases}=usePremium();
  const [yearly,choose]=useState(true);
  const [message,notify]=useState("");
  const price=yearly?"$30 a year":"$5 a month";
  const date=new Date(addDays(today,7)+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric"});
  return <div className="tr tr-full tr-offer">
    <header className="tr-between"><button onClick={()=>show(null)} aria-label="Close"><Icon name="close" size={24}/></button>
      <strong>Coach</strong><button onClick={async()=>{
        const result=await restorePurchases();
        if(result.active)show(null);else notify("No active subscription found.");
      }}>Restore</button>
    </header>
    <div className="tr-scroll">
      <div className="tr-between"><h1>Lift with Coach</h1><Coach size={82}/></div>
      <p>Chat with Mike about lifting and meals. Get Quick Log on Today, too.</p>
      <div className="tr-card tr-example"><Coach size={38}/><div><b>Coach</b><p>Try a heavier set of 6 to 8 reps. Leave 1 or 2 reps in the tank.</p></div></div>
      <p>Workout logging, programs, demos and records stay free. Your workouts stay on this device.</p>
      <div className="tr-plans">
        {[true,false].map(y=><button key={String(y)} aria-pressed={y===yearly} onClick={()=>choose(y)}>
          <i><Icon name="check" size={16}/></i>
          <span>{y?"Yearly":"Monthly"}{y && <small>Save 50%</small>}</span>
          <span>{y?"$30 / year":"$5 / month"}{y && <small>About $2.50 / month</small>}</span>
        </button>)}
      </div>
      <small className="tr-center" role="status">{message || (trialAvailable ? <>Free for 7 days, then {price} from {date}.<br/>Cancel before then and you won’t be charged.<br/>Renews {yearly?"yearly":"monthly"}. Cancel anytime in the App Store.</> : <> {price}, renews until canceled. Cancel anytime in the App Store.</>)}</small>
    </div>
    {/* Purchases are off: Coach products are placeholders (COACH_PRODUCT_IDS_PLACEHOLDER in premiumGate.ts, SPEC §14). */}
    <button className="tr-primary" onClick={()=>notify(isNativeIOS()?"Coach purchases are coming soon. You haven’t been charged.":WEB_PREMIUM_MESSAGES.coach)}>
      {trialAvailable?"Start 7-day free trial":"Continue"}
    </button>
    <footer className="tr-links"><a href={TERMS_URL}>Terms</a> · <a href={PRIVACY_POLICY_URL}>Privacy</a></footer>
  </div>;
}

export function Introduction() {
  const {show,page,present,reward,trialAvailable}=useTraining();
  const unlocked=page==="reward";
  useEffect(()=>{if(unlocked) haptic("success");},[unlocked]);
  return <div className="tr tr-full tr-intro">
    {unlocked && <Burst/>}
    <button className="tr-back" aria-label="Close" onClick={()=>show(null)}><Icon name={unlocked?"close":"chevronLeft"}/>{!unlocked && "Train"}</button>
    <div className="tr-scroll tr-center">
      <Coach size={unlocked?136:152}/>
      <h1>{unlocked?"You earned a free week of Premium":"Meet Coach"}</h1>
      <p>{unlocked && reward.until ? "You worked out 8 times and logged food on 10 of the last 14 days. Premium is free until "+new Date(reward.until+"T12:00").toLocaleDateString("en-US",{weekday:"long",month:"short",day:"numeric"})+"." : "Mike as your lifting coach, in a chat."}</p>
      <div className="tr-card tr-benefits">
        {(unlocked ? ["Mike plans every session","Spots plateaus and suggests swaps","Quick Log is coming soon"] :
          ["Plans every session from your last one","Pushes the weight up when you’re ready","Answers questions about lifts and swaps","Includes Quick Log on Today"]).map(item=><div key={item}><Icon name="check"/>{item}</div>)}
      </div>
      {unlocked ? <small>Unlocked in Mike. No charge, no renewal. You can earn another week.</small> :
        <><strong>{trialAvailable?"7 days free, then ":""}$5 a month or $30 a year.</strong>
        <small>{trialAvailable?"Cancel in your App Store settings before the trial ends and you won’t be charged.":"Cancel anytime in the App Store."}</small></>}
    </div>
    <button className="tr-primary" onClick={()=>show(unlocked?"chat":"offer")}>{unlocked?"Meet Coach":trialAvailable?"Try Coach free":"See plans"}</button>
    {!unlocked && <div className="tr-center"><button className="tr-accent" onClick={()=>{show(null);present("progress");}}><Icon name="gift" size={16}/> Or earn a free week</button>
      <small>{reward.workouts} of 8 workouts · {reward.foodDays} of 10 food days</small></div>}
  </div>;
}

export function PremiumDraft({quick}:{quick:boolean}) {
  const {data,setData,show}=useTraining();
  const {dispatch}=useAppState();
  const key=quick?"quick":"chat";
  const value=data[key]??"";
  const type=(text:string)=>setData(old=>({...old,[key]:text.slice(0,quick?500:1000)}));
  const mic=useRef<SpeechCaptureSession>();
  const [listening,listen]=useState(false);
  const [error,report]=useState("");
  const active=useRef(true);
  useEffect(()=>{active.current=true;return ()=>{active.current=false;void mic.current?.cancel();};},[]);
  async function dictate() {
    try {
      if(mic.current) {
        const current=mic.current;mic.current=undefined;
        await current.stop();listen(false);return;
      }
      listen(true);
      const capture=await startSpeechCapture({requireOnDevice:true,onPartial:text=>{
        if(active.current) type((value?value+" ":"")+text);
      },onError:()=>{report("Dictation stopped. You can still type."); listen(false);}});
      if(active.current) mic.current=capture; else await capture.cancel();
    } catch {report("On-device dictation is unavailable. You can still type.");listen(false);}
  }
  const action=<button onClick={dictate} aria-label={listening?"Stop dictation":"Dictate"} aria-pressed={listening}><Icon name="mic"/>{quick && (listening?"Stop":"Dictate")}</button>;
  async function send() {
    if (!coachEnabled()) return;
    try { await client.sendFreeformMessage(value); }
    catch { report("Chat is coming soon. Your draft is saved on this device."); }
  }
  return <div className="tr tr-full tr-editor">
    <div className="tr-between">
      <button className="tr-back" onClick={()=>show(null)} aria-label="Back"><Icon name="chevronLeft"/>{quick?"Today":<><Coach size={38}/><span>Coach<small>Mike, your lifting coach</small></span></>}</button>
      {quick && <button className="tr-accent" onClick={()=>show(null)}>Done</button>}
    </div>
    {quick && <><h1>Quick Log</h1><p>Name the meal or Mike uses the time of day.</p></>}
    <div role="status" className="tr-draft-status">{error || (quick ? "Automatic logging is coming soon. Notes stay on this device. Use Add food to log a meal." : "Coach chat is coming soon. Your draft stays on this device.")}</div>
    <div className={quick?"tr-writing":"tr-message"}>
      <textarea aria-label={quick?"What you ate":"Message Coach"} value={value} onChange={e=>type(e.target.value)} placeholder={quick?"Type or say what you ate":"Message Coach"}/>
      {!quick && <>{action}<button aria-label="Send" className="tr-send" disabled={!value.trim()} onClick={send}><Icon name="arrowUp"/></button></>}
    </div>
    {quick && <div className="tr-between">{action}<button className="tr-accent" onClick={()=>{
      show(null);dispatch({type:"openSearch",meal:quickLogMeal(value,new Date().getHours())??undefined});
    }}>Add food</button></div>}
  </div>;
}

export function UnderConstruction({ source }: { source: "coach" | "quick" }) {
  const { show } = useTraining();
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const settle = useRef<Animation>();
  const drag = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    vx: number;
    dx: number;
    active: boolean;
  } | null>(null);

  useEffect(() => () => settle.current?.cancel(), []);

  const isQuick = source === "quick";
  const backLabel = isQuick ? "Today" : "Train";
  const close = () => show(null);

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (reduced || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const t = event.touches[0];
    if (t.clientX > 36) return;
    settle.current?.cancel();
    const el = rootRef.current;
    if (el) {
      el.style.removeProperty("transform");
      el.style.removeProperty("opacity");
    }
    drag.current = {
      id: t.identifier,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastTime: performance.now(),
      vx: 0,
      dx: 0,
      active: false,
    };
  };

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || event.touches.length !== 1) return;
    const t = event.touches[0];
    if (t.identifier !== d.id) return;
    const dx = t.clientX - d.startX;
    const dy = t.clientY - d.startY;
    if (!d.active) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        drag.current = null;
        return;
      }
      if (dx > 8 && dx > Math.abs(dy) * 1.15) {
        d.active = true;
      } else {
        return;
      }
    }
    event.stopPropagation();
    const now = performance.now();
    d.vx = (t.clientX - d.lastX) / Math.max(1, now - d.lastTime);
    d.lastX = t.clientX;
    d.lastTime = now;
    d.dx = Math.max(0, dx);
    const el = rootRef.current;
    if (el) {
      const width = el.clientWidth || window.innerWidth || 390;
      const progress = Math.min(1, d.dx / width);
      el.style.transform = `translate3d(${d.dx.toFixed(1)}px, 0, 0)`;
      el.style.opacity = String(1 - progress * 0.25);
    }
  };

  const finishSwipe = (event: TouchEvent<HTMLDivElement>, cancelled = false) => {
    const d = drag.current;
    drag.current = null;
    const el = rootRef.current;
    if (!d?.active || !el) return;
    event.stopPropagation();
    const width = el.clientWidth || window.innerWidth || 390;
    const commit = !cancelled && (d.dx >= width * 0.28 || (d.vx > 0.45 && d.dx >= 36));
    if (commit) {
      if (typeof el.animate === "function") {
        const currentTransform = el.style.transform || `translate3d(${d.dx.toFixed(1)}px, 0, 0)`;
        const currentOpacity = el.style.opacity || "1";
        const anim = el.animate(
          [
            { transform: currentTransform, opacity: currentOpacity },
            { transform: `translate3d(${width}px, 0, 0)`, opacity: "0" },
          ],
          { duration: 210, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "forwards" },
        );
        settle.current = anim;
        anim.onfinish = close;
        anim.oncancel = close;
      } else {
        close();
      }
      return;
    }
    const fromTransform = el.style.transform || `translate3d(${d.dx.toFixed(1)}px, 0, 0)`;
    const fromOpacity = el.style.opacity || "1";
    el.style.removeProperty("transform");
    el.style.removeProperty("opacity");
    if (!reduced && typeof el.animate === "function") {
      settle.current = el.animate(
        [
          { transform: fromTransform, opacity: fromOpacity },
          { transform: "translate3d(0, 0, 0)", opacity: "1" },
        ],
        { duration: 240, easing: "cubic-bezier(.22, 1, .36, 1)" },
      );
    }
  };

  return (
    <div
      ref={rootRef}
      className="tr tr-full tr-construction"
      role="dialog"
      aria-modal="true"
      aria-label={isQuick ? "Quick Log under construction" : "Coach under construction"}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={(event) => finishSwipe(event)}
      onTouchCancel={(event) => finishSwipe(event, true)}
    >
      <button className="tr-back" onClick={close} aria-label={`Back to ${backLabel}`}>
        <Icon name="chevronLeft" />
        {backLabel}
      </button>
      <div className="tr-scroll tr-center tr-construction-body">
        <div className="tr-construction-hero">
          <Coach size={156} />
          <h1>Under construction</h1>
          <p>
            {isQuick
              ? "Quick Log is still being built. You can log meals anytime with Add food on Today."
              : "Coach is still being built. Free workouts, programs, demos, and personal records are ready in Train."}
          </p>
        </div>
      </div>
      <button className="tr-primary" onClick={close}>
        Back to {backLabel}
      </button>
    </div>
  );
}
