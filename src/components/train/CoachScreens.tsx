import { useEffect, useRef, useState, type TouchEvent } from "react";
import { useTraining } from "./TrainingContext";
import { usePremium } from "../../state/PremiumContext";
import { startSpeechCapture, type SpeechCaptureSession } from "../../lib/nativeSpeech";
import { TERMS_URL } from "../../lib/legalLinks";
import { PRIVACY_POLICY_URL } from "../../lib/aiConsent";
import { STORE_PAUSED_MESSAGES, WEB_PREMIUM_MESSAGES } from "../../lib/premiumGate";
import { findPackage, getRevenueCatOffering, hasNativeRevenueCat, type RevenueCatOffering } from "../../lib/revenueCat";
import { addDays } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { useExitGhost } from "../motion/exitGhost";
import { Burst, Coach } from "./shared";
import { Icon } from "../ui/Icon";

// Coach is Mike Premium (`mike_pro`): the RevenueCat `default` offering's yearly ($rc_annual) and
// monthly ($rc_monthly) packages, with prices and the intro trial from the App Store.
const PURCHASE_FAILED = "The purchase didn’t go through, and you haven’t been charged. Try again.";

export function Offer({ source = "coach" }: { source?: "coach" | "quick" }) {
  const {show,today,trialAvailable,reward,present}=useTraining();
  const {restorePurchases,purchasePackage,canPurchase}=usePremium();
  const [yearly,choose]=useState(true);
  const [message,notify]=useState("");
  const [busy,setBusy]=useState(false);
  const [restoring,setRestoring]=useState(false);
  const [offering,setOffering]=useState<RevenueCatOffering|null>(null);
  const isQuick=source==="quick";
  const active=useRef(true);
  const exit=useExitGhost<HTMLDivElement>("page", { scrollContainer: ".tr-scroll" });
  useEffect(()=>{
    active.current=true;
    return ()=>{active.current=false;};
  },[]);
  useEffect(()=>{
    if(!hasNativeRevenueCat()) return;
    let alive=true;
    void getRevenueCatOffering().then(next=>{if(alive) setOffering(next);});
    return ()=>{alive=false;};
  },[]);
  const yearlyPkg=offering?findPackage(offering,"annual"):null;
  const monthlyPkg=offering?findPackage(offering,"monthly"):null;
  const pkg=yearly?yearlyPkg:monthlyPkg;
  const storePrice=(y:boolean)=>(y?yearlyPkg:monthlyPkg)?.priceString;
  const price=storePrice(yearly)?`${storePrice(yearly)} a ${yearly?"year":"month"}`:yearly?"$30 a year":"$5 a month";
  async function buy() {
    if(busy) return;
    if(!hasNativeRevenueCat()) { notify(WEB_PREMIUM_MESSAGES.coach); return; }
    if(!canPurchase) { notify(STORE_PAUSED_MESSAGES.coach); return; }
    if(!pkg) { notify("Plans couldn’t load. Check your connection and try again."); return; }
    setBusy(true); notify("");
    try {
      const result=await purchasePackage(pkg,source);
      // The Offer may have unmounted while the purchase was in flight.
      if(!active.current) return;
      if(result.status==="purchased") { haptic("success"); show(null); }
      else if(result.status==="pending") notify(`Your purchase is waiting for approval. ${isQuick?"Quick log":"Coach"} unlocks as soon as it’s approved.`);
      else if(result.status!=="cancelled") notify(PURCHASE_FAILED);
    } finally { if(active.current) setBusy(false); }
  }
  async function restore() {
    if(restoring) return;
    setRestoring(true);
    notify("");
    try {
      const result=await restorePurchases(source);
      // The Offer may have unmounted while the restore was in flight; a stale
      // completion must not navigate or post a message onto the next screen.
      if(!active.current) return;
      if(result.active) show(null);
      else notify("No active subscription found.");
    } catch {
      if(active.current) notify("Couldn’t restore purchases. Try again.");
    } finally {
      if(active.current) setRestoring(false);
    }
  }
  const date=new Date(addDays(today,7)+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric"});
  return <div ref={exit} className="tr tr-full tr-offer" role="dialog" aria-modal="true" aria-label={isQuick?"Quick log":"Coach"}>
    <header className="tr-between"><button onClick={()=>show(null)} aria-label="Close"><Icon name="close" size={24}/></button>
      <strong>{isQuick?"Quick log":"Coach"}</strong><button onClick={restore} disabled={restoring}>{restoring?"Restoring…":"Restore"}</button>
    </header>
    <div className="tr-scroll">
      {isQuick ? <>
        <div className="tr-between"><h1>Quick log</h1><Coach size={82}/></div>
        <p>Type or say what you ate and it goes straight to your diary.</p>
        <div className="tr-card tr-example"><Coach size={38}/><div><b>Quick log</b><p>Type or say what you ate and it goes straight to your diary.</p></div></div>
        <p>Add food on Today stays free, along with workout logging, programs, demos and records.</p>
      </> : <>
        <div className="tr-between"><h1>Lift with Coach</h1><Coach size={82}/></div>
        <p>Ask Mike about lifting. Use Quick log on Today for meals.</p>
        <div className="tr-card tr-example"><Coach size={38}/><div><b>Coach</b><p>Try a heavier set of 6 to 8 reps. Leave 1 or 2 reps in the tank.</p></div></div>
        <p>Workout logging, programs, demos and records stay free.</p>
      </>}
      <div className="tr-plans">
        {[true,false].map(y=><button key={String(y)} aria-pressed={y===yearly} onClick={()=>choose(y)}>
          <i><Icon name="check" size={16}/></i>
          <span>{y?"Yearly":"Monthly"}{y && <small>Save 50%</small>}</span>
          <span>{storePrice(y)?`${storePrice(y)} / ${y?"year":"month"}`:y?"$30 / year":"$5 / month"}{y && !storePrice(true) && <small>About $2.50 / month</small>}</span>
        </button>)}
      </div>
      <small className="tr-center" role="status">{message || (trialAvailable ? <>Free for 7 days, then {price} from {date}.<br/>Cancel before then and you won’t be charged.<br/>Renews {yearly?"yearly":"monthly"}. Cancel anytime in the App Store.</> : <> {price}, renews until canceled. Cancel anytime in the App Store.</>)}</small>
      <div className="tr-center">
        <button className="tr-accent" onClick={()=>{show(null);present("progress");}}><Icon name="gift" size={16}/> Or earn a free week</button>
        <small>{reward.workouts} of 8 workouts · {reward.foodDays} of 10 food days</small>
      </div>
    </div>
    <button className="tr-primary" disabled={busy} onClick={()=>void buy()}>
      {busy?"One moment…":trialAvailable?"Start 7-day free trial":`Subscribe for ${price}`}
    </button>
    <footer className="tr-links"><a href={TERMS_URL}>Terms</a> · <a href={PRIVACY_POLICY_URL}>Privacy</a></footer>
  </div>;
}

export function Introduction() {
  const {show,page,present,reward,trialAvailable}=useTraining();
  const unlocked=page==="reward";
  const exit=useExitGhost<HTMLDivElement>("page", { scrollContainer: ".tr-scroll" });
  useEffect(()=>{if(unlocked) haptic("success");},[unlocked]);
  return <div ref={exit} className="tr tr-full tr-intro" role="dialog" aria-modal="true" aria-label={unlocked?"Your free week of Premium":"Meet Coach"}>
    {unlocked && <Burst/>}
    <button className="tr-back" aria-label="Close" onClick={()=>show(null)}><Icon name={unlocked?"close":"chevronLeft"}/>{!unlocked && "Train"}</button>
    <div className="tr-scroll tr-center">
      <Coach size={unlocked?136:152}/>
      <h1>{unlocked?"You earned a free week of Premium":"Meet Coach"}</h1>
      <p>{unlocked && reward.until ? "You worked out 8 times and logged food on 10 of the last 14 days. Premium is free until "+new Date(reward.until+"T12:00").toLocaleDateString("en-US",{weekday:"long",month:"short",day:"numeric"})+"." : "Mike as your lifting coach, in a chat."}</p>
      <div className="tr-card tr-benefits">
        {(unlocked ? ["Mike plans every session","Spots plateaus and suggests swaps","Quick log on Today"] :
          ["Plans every session from your last one","Pushes the weight up when you’re ready","Answers questions about lifts and swaps","Includes Quick log on Today"]).map(item=><div key={item}><Icon name="check"/>{item}</div>)}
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

export function PremiumDraft() {
  const {data,setData,show}=useTraining();
  const value=data.chat??"";
  const type=(text:string)=>setData(old=>({...old,chat:text.slice(0,1000)}));
  const mic=useRef<SpeechCaptureSession>();
  const pending=useRef(false);
  const baseline=useRef("");
  const session=useRef(0);
  const [listening,listen]=useState(false);
  const [error,report]=useState("");
  const active=useRef(true);
  const exit=useExitGhost<HTMLDivElement>("page");
  useEffect(()=>{
    active.current=true;
    return ()=>{
      active.current=false;
      session.current++;
      pending.current=false;
      const current=mic.current;
      mic.current=undefined;
      if(current) void current.cancel().catch(()=>{});
    };
  },[]);
  async function dictate() {
    // Stop requested while the start is still in flight: cancel the pending start.
    if(pending.current) {
      pending.current=false;
      session.current++;
      listen(false);
      return;
    }
    if(mic.current) {
      const current=mic.current;
      const mySession=session.current;
      mic.current=undefined;
      listen(false);
      try { await current.stop(); }
      catch { if(active.current && session.current===mySession) report("Dictation stopped. Your draft is saved."); }
      return;
    }
    const mySession=++session.current;
    baseline.current=value;
    pending.current=true;
    listen(true);
    report("");
    try {
      const capture=await startSpeechCapture({requireOnDevice:true,onPartial:text=>{
        if(!active.current || session.current!==mySession) return;
        const base=baseline.current;
        type((base?base+" ":"")+text);
      },onError:()=>{
        if(!active.current || session.current!==mySession) return;
        report("Dictation stopped. You can still type.");
        listen(false);
        mic.current=undefined;
        pending.current=false;
      }});
      pending.current=false;
      if(active.current && session.current===mySession) mic.current=capture;
      else await capture.cancel().catch(()=>{});
    } catch {
      pending.current=false;
      if(active.current && session.current===mySession) { report("Dictation is unavailable right now. You can still type."); listen(false); }
    }
  }
  const action=<button onClick={dictate} aria-label={listening?"Stop dictation":"Dictate"} aria-pressed={listening}><Icon name="mic"/></button>;
  return <div ref={exit} className="tr tr-full tr-editor" role="dialog" aria-modal="true" aria-label="Coach draft">
    <div className="tr-between">
      <button className="tr-back" onClick={()=>show(null)} aria-label="Back"><Icon name="chevronLeft"/><Coach size={38}/><span>Coach<small>Mike, your lifting coach</small></span></button>
    </div>
    <div role="status" className="tr-draft-status">{error || "Coach chat isn’t available yet. Your draft is saved and nothing has been sent."}</div>
    <div className="tr-message">
      <textarea aria-label="Message Coach" value={value} onChange={e=>{
        const next=e.target.value;
        // Re-baseline when the person edits mid-dictation so partials append to their text.
        if(mic.current || pending.current) baseline.current=next;
        type(next);
      }} placeholder="Message Coach"/>
      {action}
    </div>
  </div>;
}

export function UnderConstruction({ source }: { source: "coach" | "quick" }) {
  const { show } = useTraining();
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const settle = useRef<Animation>();
  const mounted = useRef(true);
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

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      settle.current?.cancel();
    };
  }, []);

  const isQuick = source === "quick";
  const backLabel = isQuick ? "Today" : "Train";
  // Guard against stale callbacks: a finish handler from an animation that
  // outlived this screen must not dismiss whatever page is shown next.
  const close = () => {
    if (mounted.current) show(null);
  };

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
        // Only a completed commit animation closes. Cancellation (a new touch
        // interrupting the settle, or unmount cleanup) must not navigate.
        anim.onfinish = close;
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
