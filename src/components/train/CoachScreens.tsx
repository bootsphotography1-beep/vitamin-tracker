import { useEffect, useRef, useState, type TouchEvent } from "react";
import { useTraining } from "./TrainingContext";
import { startSpeechCapture, type SpeechCaptureSession } from "../../lib/nativeSpeech";
import { useReducedMotion } from "../motion/useReducedMotion";
import { useExitGhost, useMergedRefs } from "../motion/exitGhost";
import { Coach } from "./shared";
import { Icon } from "../ui/Icon";
import { useT } from "../../i18n";

export function PremiumDraft() {
  const t = useT();
  const {data,setData,show,backLabel}=useTraining();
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
      catch { if(active.current && session.current===mySession) report(t("Dictation stopped. Your draft is saved.")); }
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
        report(t("Dictation stopped. You can still type."));
        listen(false);
        mic.current=undefined;
        pending.current=false;
      }});
      pending.current=false;
      if(active.current && session.current===mySession) mic.current=capture;
      else await capture.cancel().catch(()=>{});
    } catch {
      pending.current=false;
      if(active.current && session.current===mySession) { report(t("Dictation is unavailable right now. You can still type.")); listen(false); }
    }
  }
  const action=<button onClick={dictate} aria-label={listening?t("Stop dictation"):t("Dictate")} aria-pressed={listening}><Icon name="mic"/></button>;
  return <div ref={exit} className="tr tr-full tr-editor" role="dialog" aria-modal="true" aria-label={t("Coach draft")}>
    <div className="tr-between">
      <button className="tr-back" onClick={()=>show(null)} aria-label={t("Back to {label}", { label: backLabel })}><Icon name="chevronLeft"/>{backLabel}<Coach size={38}/><span>{t("Coach")}<small>{t("Mike, your lifting coach")}</small></span></button>
    </div>
    <div role="status" className="tr-draft-status">{error || t("Coach chat isn’t available yet. Your draft is saved and nothing has been sent.")}</div>
    <div className="tr-message">
      <textarea aria-label={t("Message Coach")} value={value} onChange={e=>{
        const next=e.target.value;
        // Re-baseline when the person edits mid-dictation so partials append to their text.
        if(mic.current || pending.current) baseline.current=next;
        type(next);
      }} placeholder={t("Message Coach")}/>
      {action}
    </div>
  </div>;
}

/**
 * The calm stand-in screen for Coach and Quick Log. `construction`: the feature is switched off.
 * `unavailable`: it's on, but only for Premium and founding members, and upgrades are not on sale
 * (`paywall_enabled` off), so there is nothing to buy. Never a paywall.
 */
export function UnderConstruction({ source, reason = "construction" }: { source: "coach" | "quick"; reason?: "construction" | "unavailable" }) {
  const t = useT();
  const { show, backLabel } = useTraining();
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const exit = useExitGhost<HTMLDivElement>("page", { scrollContainer: ".tr-scroll" });
  const panel = useMergedRefs(rootRef, exit);
  const settle = useRef<Animation>();
  const mounted = useRef(true);
  const drag = useRef<{
    id: number;
    width: number;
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
  const unavailable = reason === "unavailable";
  // Guard against stale callbacks: a finish handler from an animation that
  // outlived this screen must not dismiss whatever page is shown next.
  const close = () => {
    if (mounted.current) show(null);
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (reduced || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const touch = event.touches[0];
    if (touch.clientX > 36) return;
    settle.current?.cancel();
    const el = rootRef.current;
    if (el) {
      el.style.removeProperty("transform");
      el.style.removeProperty("opacity");
    }
    drag.current = {
      id: touch.identifier,
      width: el?.clientWidth || window.innerWidth || 390,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastTime: performance.now(),
      vx: 0,
      dx: 0,
      active: false,
    };
  };

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch.identifier !== d.id) return;
    const dx = touch.clientX - d.startX;
    const dy = touch.clientY - d.startY;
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
    d.vx = (touch.clientX - d.lastX) / Math.max(1, now - d.lastTime);
    d.lastX = touch.clientX;
    d.lastTime = now;
    d.dx = Math.max(0, dx);
    const el = rootRef.current;
    if (el) {
      const width = d.width;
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
    const width = d.width;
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
        anim.onfinish = () => {
          // Already offscreen. Skip the normal tap-to-close exit copy.
          el.style.visibility = "hidden";
          close();
        };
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
      ref={panel}
      className={`tr tr-full tr-construction${unavailable ? " tr-unavailable" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={unavailable
        ? isQuick ? t("Quick Log not available") : t("Coach not available")
        : isQuick ? t("Quick Log under construction") : t("Coach under construction")}
      data-testid={unavailable ? `${source}-unavailable` : undefined}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={(event) => finishSwipe(event)}
      onTouchCancel={(event) => finishSwipe(event, true)}
    >
      <button className="tr-back" onClick={close} aria-label={t("Back to {label}", { label: backLabel })}>
        <Icon name="chevronLeft" />
        {backLabel}
      </button>
      <div className="tr-scroll tr-center tr-construction-body">
        <div className="tr-construction-hero">
          <Coach size={156} />
          <h1>{unavailable ? t("Not available yet") : t("Under construction")}</h1>
          <p>
            {unavailable
              ? isQuick
                ? t("Quick Log is included for founding members. You can log meals anytime with Add food on Today.")
                : t("Coach is included for founding members. Free workouts, programs, demos, and personal records are ready in Train.")
              : isQuick
                ? t("Quick Log is still being built. You can log meals anytime with Add food on Today.")
                : t("Coach is still being built. Free workouts, programs, demos, and personal records are ready in Train.")}
          </p>
        </div>
      </div>
      <button className="tr-primary" onClick={close}>
        {t("Back to {label}", { label: backLabel })}
      </button>
    </div>
  );
}
