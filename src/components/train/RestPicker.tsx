import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { REST_MAX, REST_STEP, restProgress, secondsLeft, type RestTimer } from "../../lib/train/rest";
import { byId, clock, restInput, type Lift, type Row } from "../../lib/train/workout";
import { Odometer } from "../motion/Odometer";
import { usePresence } from "../motion/usePresence";
import "./restPicker.css";

const PRESETS = [60, 90, 120, 180];

/** One tap takes 15 seconds off the rest or adds them. */
export function RestStep({ delta, onAdjust }: { delta: number; onAdjust: (delta: number) => void }) {
  const t = useT();
  const seconds = Math.abs(delta);
  return <button type="button" className="tr-rest-step" onClick={() => onAdjust(delta)}
    aria-label={delta < 0 ? t("Take off {seconds} seconds", { seconds }) : t("Add {seconds} seconds", { seconds })}>
    {delta < 0 ? t("−{seconds}s", { seconds }) : t("+{seconds}s", { seconds })}
  </button>;
}

/** The slim bar at the foot of the screen, grown out of the floating rest timer.
 * It keeps its last content while it leaves. A tap anywhere else closes it. */
export function RestPickerBar({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const t = useT();
  const { mounted, phase, panelRef } = usePresence(open);
  const last = useRef(children);
  if (open) last.current = children;
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (open) {
      opener.current = document.activeElement;
      return;
    }
    // Give the focus back, unless it has already moved on.
    if (panelRef.current?.contains(document.activeElement) && opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
  }, [open, panelRef]);
  useEffect(() => { if (open && mounted) panelRef.current?.focus({ preventScroll: true }); }, [open, mounted, panelRef]);
  if (!mounted) return null;
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab") return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
    const edge = e.shiftKey ? stops[0] : stops.at(-1);
    if (document.activeElement !== edge && document.activeElement !== e.currentTarget) return;
    e.preventDefault();
    (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
  };
  return <div className="tr tr-rest-layer" {...(!open ? { inert: "" } : {})}>
    <div className="tr-rest-away" aria-hidden="true" onClick={() => { haptic("light"); onClose(); }}/>
    <div ref={panelRef} className="tr-rest-pick" role="dialog" aria-modal="true" aria-label={t("Rest timer")}
      tabIndex={-1} data-state={phase} onKeyDown={keys}>
      {last.current}
    </div>
  </div>;
}

/** Set, start, adjust or skip one rest. The big number is the length, and the countdown once it runs. */
export function RestPicker({ lift, row, timer, ended, now, onlySet, onClose, onStart, onSkip, onAdjust, onApply }: {
  lift: Lift; row: Row; timer?: RestTimer; ended: boolean; now: number;
  /** Opened from one set: a new length starts out as that set's alone. */
  onlySet?: boolean;
  onClose: () => void; onStart: (seconds: number, all: boolean) => void; onSkip: () => void;
  onAdjust: (delta: number) => void; onApply: (seconds: number, all: boolean) => void;
}) {
  const t = useT();
  const exercise = byId.get(lift.slot.exerciseId);
  const name = exercise ? t(exercise.name) : "";
  const [same, setSame] = useState(!onlySet);
  /** What is in the field while it is being typed in. */
  const [typed, type] = useState<string>();
  const seconds = typed === undefined ? row.rest : restInput(typed);
  const apply = (length: number | null, all = same) => {
    if (length === null) return;
    if (all ? lift.rows.some(r => r.rest !== length) : row.rest !== length) onApply(length, all);
  };
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => {
    if (!ended) return;
    const timeout = setTimeout(() => closing.current(), 1200);
    return () => clearTimeout(timeout);
  }, [ended]);

  const live = !!timer && !ended;
  const counting = live && typed === undefined;
  const adjust = (delta: number) => {
    if (live) { onAdjust(delta); return; }
    haptic("light");
    type(undefined);
    apply(Math.max(0, Math.min(REST_MAX, (seconds ?? row.rest) + delta)));
  };
  return <form className="tr-rest-form" onSubmit={e => { e.preventDefault(); if (seconds === null) return; apply(seconds); onClose(); }}
    {...(ended ? { inert: "" } : {})}>
    <p className="tr-rest-for" role="status">{seconds === null ? t("Use minutes and seconds, like 2:30.")
      : t("{exercise} · after set {index}", { exercise: name, index: lift.rows.indexOf(row) + 1 })}</p>
    <div className="tr-rest-main">
      <RestStep delta={-REST_STEP} onAdjust={adjust}/>
      <div className="tr-rest-digits" data-live={live} data-ended={ended}>
        <i aria-hidden="true" style={{ transform: `scaleX(${live ? restProgress(timer.endAt, timer.seconds, now) : 0})` }}/>
        {ended ? <b>{t("Rest is up")}</b> : <>
          <input aria-label={t("Rest length, minutes and seconds")} inputMode="numeric" autoComplete="off" className="tr-rest-input"
            data-behind={counting || undefined} value={typed ?? clock(row.rest)}
            onFocus={e => { type(clock(row.rest)); const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
            onBlur={() => { apply(seconds); type(undefined); }}
            onChange={e => {
              const digits = e.target.value.replace(/\D/g, "").slice(-4);
              type(digits.length < 3 ? digits : digits.slice(0, -2) + ":" + digits.slice(-2));
            }}/>
          {counting && <b><Odometer value={clock(secondsLeft(timer.endAt, now))} testId="rest-odometer"/></b>}
        </>}
      </div>
      <RestStep delta={REST_STEP} onAdjust={adjust}/>
      {live || ended
        ? <button key="main" type="button" className="tr-rest-go" data-quiet="true" aria-label={t("Skip rest")} onClick={onSkip}>{t("Skip")}</button>
        : <button key="main" type="button" className="tr-rest-go" aria-label={t("Start rest")} disabled={!seconds}
            onClick={() => { if (seconds) onStart(seconds, same); }}>{t("Start")}</button>}
    </div>
    <div className="tr-rest-more">
      {PRESETS.map(length => <button key={length} type="button" className="tr-rest-chip" aria-pressed={seconds === length}
        onClick={() => { haptic("selection"); type(undefined); apply(length); }}>{clock(length)}</button>)}
      <button type="button" role="switch" aria-checked={same} className="tr-rest-every"
        aria-label={t("Same rest for every set of {exercise}", { exercise: name })}
        onClick={() => { haptic("selection"); setSame(!same); if (!same) apply(seconds, true); }}>
        <span>{t("Every set")}</span><i/></button>
    </div>
  </form>;
}
