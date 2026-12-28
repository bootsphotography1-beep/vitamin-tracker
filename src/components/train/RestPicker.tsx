import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { REST_MAX, REST_STEP, restProgress, secondsLeft, type RestTimer } from "../../lib/train/rest";
import { byId, clock, restInput, type Lift, type Row } from "../../lib/train/workout";
import { Odometer } from "../motion/Odometer";
import { usePresence } from "../motion/usePresence";
import "./restPicker.css";

/** The wheel's notches: none to 10 minutes, 15 seconds apart. */
const NOTCHES = Array.from({ length: 41 }, (_, i) => i * REST_STEP);
/** Height of one notch, as in restPicker.css. */
const NOTCH = 44;

/** A wheel of lengths. The one in the middle is the rest; `children` is the field that lies over it for typing. */
function RestWheel({ value, onTurn, children }: { value: number; onTurn: (seconds: number) => void; children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  // A typed length between two notches gets one of its own, so opening the wheel never rounds it.
  const [odd, setOdd] = useState<number>();
  if (!NOTCHES.includes(value) && odd !== value) setOdd(value);
  const notches = odd === undefined ? NOTCHES : [...NOTCHES, odd].sort((a, b) => a - b);
  const at = notches.indexOf(value);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && at >= 0 && Math.round(el.scrollTop / NOTCH) !== at) el.scrollTop = at * NOTCH;
  }, [at]);
  return <div className="tr-wheel"><div ref={list} onScroll={e => {
    const next = Math.max(0, Math.min(notches.length - 1, Math.round(e.currentTarget.scrollTop / NOTCH)));
    if (next === at) return;
    haptic("selection");
    onTurn(notches[next]);
  }}>
    {children}
    {notches.map((length, i) => <span key={length} aria-hidden="true" data-on={i === at || undefined}
      onClick={() => list.current?.scrollTo({ top: i * NOTCH, behavior: "smooth" })}>{clock(length)}</span>)}
  </div></div>;
}

/** One tap takes 15 seconds off the rest or adds them. */
export function RestStep({ delta, onAdjust }: { delta: number; onAdjust: (delta: number) => void }) {
  const t = useT();
  const seconds = Math.abs(delta);
  return <button type="button" className="tr-rest-step" onClick={() => onAdjust(delta)}
    aria-label={delta < 0 ? t("Take off {seconds} seconds", { seconds }) : t("Add {seconds} seconds", { seconds })}>
    {delta < 0 ? t("−{seconds}s", { seconds }) : t("+{seconds}s", { seconds })}
  </button>;
}

type Place = { at: "below" | "above"; x: number; y: number } | { at: "foot" };
/** Under the button that opened it, above it when there is no room, or at the foot when the button is out of view. */
function placeAt(button: Element | null): Place {
  const box = button?.getBoundingClientRect(), view = button?.closest(".tr-scroll")?.getBoundingClientRect();
  if (!box || !view || box.top < view.top || box.bottom > Math.min(view.bottom, innerHeight)) return { at: "foot" };
  const x = Math.max(10, box.left - 4);
  return box.bottom + 224 <= innerHeight ? { at: "below", x, y: box.bottom + 2 } : { at: "above", x, y: innerHeight - box.top + 2 };
}

/** The small glass card the rest is set in. It grows out of `anchor`, or out of the floating rest timer.
 * It keeps its last content while it leaves. A tap anywhere else closes it. */
export function RestPopover({ open, onClose, anchor, children }: {
  open: boolean; onClose: () => void; anchor: () => Element | null; children: ReactNode;
}) {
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
  const place = useRef<Place>({ at: "foot" }), shown = useRef(false);
  // Each opening starts afresh, also when the last one is still on its way out.
  const opening = useRef(0);
  if (open && !shown.current) {
    place.current = placeAt(anchor());
    opening.current++;
  }
  shown.current = open;
  if (!mounted) return null;
  const spot = place.current;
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
    <div ref={panelRef} className="tr-rest-pick" data-at={spot.at}
      style={spot.at === "foot" ? undefined : { left: spot.x, "--tr-y": `${spot.y}px` } as CSSProperties} role="dialog" aria-modal="true" aria-label={t("Rest timer")}
      tabIndex={-1} data-state={phase} onKeyDown={keys}>
      <Fragment key={opening.current}>{last.current}</Fragment>
    </div>
  </div>;
}

/** Set, start, adjust or skip one rest: a wheel of lengths, and the countdown once it runs. */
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
  /** Where the wheel stands, until the draft has it. */
  const [turned, setTurned] = useState<number>();
  useEffect(() => setTurned(undefined), [row.rest]);
  const length = turned ?? row.rest;
  const seconds = typed === undefined ? length : restInput(typed);
  const apply = (to: number | null, all = same) => {
    if (to === null) return;
    if (all ? lift.rows.some(r => r.rest !== to) : row.rest !== to) onApply(to, all);
  };
  // The wheel saves once it rests, or when the picker goes away first.
  const wheel = useRef<{ pending?: number; timeout?: number; started?: boolean }>({}).current;
  const settle = useRef(() => {});
  settle.current = () => {
    window.clearTimeout(wheel.timeout);
    const { pending } = wheel;
    wheel.pending = undefined;
    if (pending !== undefined) apply(pending);
  };
  useEffect(() => () => settle.current(), []);
  const turn = (to: number) => {
    // A wheel still rolling when Start is tapped must not change the rest that runs.
    if (wheel.started) return;
    setTurned(to);
    wheel.pending = to;
    window.clearTimeout(wheel.timeout);
    wheel.timeout = window.setTimeout(() => settle.current(), 160);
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
    wheel.pending = undefined;
    apply(Math.max(0, Math.min(REST_MAX, (seconds ?? length) + delta)));
  };
  /** The tap that opens the field puts its own caret in: select again once it lands. */
  const fresh = useRef(false);
  const field = <input aria-label={t("Rest length, minutes and seconds")} inputMode="numeric" autoComplete="off" size={5} className="tr-rest-input"
    data-behind={counting || undefined} value={typed ?? clock(length)}
    onFocus={e => { type(clock(length)); fresh.current = true; const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
    onClick={e => { if (fresh.current) e.currentTarget.select(); fresh.current = false; }}
    onBlur={() => { apply(seconds); type(undefined); }}
    onKeyDown={e => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      adjust(e.key === "ArrowUp" ? REST_STEP : -REST_STEP);
    }}
    onChange={e => {
      const digits = e.target.value.replace(/\D/g, "").slice(-4);
      type(digits.length < 3 ? digits : digits.slice(0, -2) + ":" + digits.slice(-2));
    }}/>;
  return <form className="tr-rest-form" onSubmit={e => { e.preventDefault(); if (seconds === null) return; apply(seconds); onClose(); }}
    {...(ended ? { inert: "" } : {})}>
    <p className="tr-rest-for" role="status" data-error={seconds === null || undefined}>{seconds === null ? t("Use minutes and seconds, like 2:30.")
      : t("{exercise} · after set {index}", { exercise: name, index: lift.rows.indexOf(row) + 1 })}</p>
    {live || ended ? <div className="tr-rest-main">
      <RestStep delta={-REST_STEP} onAdjust={adjust}/>
      <div className="tr-rest-digits" data-live={live} data-ended={ended}>
        <i aria-hidden="true" style={{ transform: `scaleX(${live ? restProgress(timer.endAt, timer.seconds, now) : 0})` }}/>
        {ended ? <b>{t("Rest is up")}</b> : <>
          {field}
          {counting && <b><Odometer value={clock(secondsLeft(timer.endAt, now))} testId="rest-odometer"/></b>}
        </>}
      </div>
      <RestStep delta={REST_STEP} onAdjust={adjust}/>
    </div> : <RestWheel value={length} onTurn={turn}>{field}</RestWheel>}
    <div className="tr-rest-more">
      <button type="button" role="switch" aria-checked={same} className="tr-rest-every"
        aria-label={t("Same rest for every set of {exercise}", { exercise: name })}
        onClick={() => { haptic("selection"); setSame(!same); if (!same) apply(seconds, true); }}>
        <span>{t("Every set")}</span><i/></button>
      {live || ended
        ? <button key="main" type="button" className="tr-rest-go" data-quiet="true" aria-label={t("Skip rest")} onClick={onSkip}>{t("Skip")}</button>
        : <button key="main" type="button" className="tr-rest-go" aria-label={t("Start rest")} disabled={!seconds}
            onClick={() => { if (!seconds) return; wheel.started = true; wheel.pending = undefined; onStart(seconds, same); }}>{t("Start")}</button>}
    </div>
  </form>;
}
