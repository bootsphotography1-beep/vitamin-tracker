import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createHapticTicker, haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon, type IconName } from "../ui/Icon";

/** Parts the three canvas directions share. */

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
/** Mike's S-curve, cubic-bezier(0.65, 0, 0.35, 1), for values a script moves. */
const sCurve = (t: number) => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;

/** A number and its unit: same size family, the unit steps back. */
export function Val({ children, unit }: { children: ReactNode; unit?: string }) {
  return <span className="cv-val">{children}{unit ? <small> {unit}</small> : null}</span>;
}

/** Fades in what replaced something else in the same place. */
export function Swap({ id, children }: { id: string; children: ReactNode }) {
  return <span key={id} className="cv-swap">{children}</span>;
}

/** Opens in place, height and all, on the S-curve. Closed content is out of reach. */
export function Reveal({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  return <div className="cv-reveal" id={id} data-open={open || undefined} {...(open ? {} : { inert: "", "aria-hidden": true })}><div>{children}</div></div>;
}

/** One choice out of a few, as words on the canvas. The outline slides to the picked one. */
export function Chips<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (id: T) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = row.current, on = el?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!el || !on) return;
    const place = () => { el.style.setProperty("--x", `${on.offsetLeft}px`); el.style.setProperty("--w", `${on.offsetWidth}px`); };
    place();
    on.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(place);
    ro.observe(on);
    return () => ro.disconnect();
  }, [value, options.length]);
  const keys = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = options[(options.findIndex(([id]) => id === value) + by + options.length) % options.length]!;
    onChange(next[0]);
    row.current?.querySelector<HTMLElement>(`[data-id="${next[0]}"]`)?.focus();
  };
  return <div ref={row} className="cv-chips" role="radiogroup" aria-label={label} data-page-swipe-ignore onKeyDown={keys}>
    {options.map(([id, name]) => <button key={id} type="button" role="radio" data-id={id} aria-checked={id === value} tabIndex={id === value ? 0 : -1}
      onClick={() => { if (id !== value) onChange(id); }}>{name}</button>)}
  </div>;
}

export function Round({ icon, label, onClick, disabled }: { icon: IconName; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="cv-round" aria-label={label} disabled={disabled} onClick={onClick}><Icon name={icon} size={16}/></button>;
}

/** − and + on the canvas, 44pt each, close together. */
export function Stepper({ less, more, onStep, canLess = true, canMore = true, children }: { less: string; more: string; onStep: (by: -1 | 1) => void; canLess?: boolean; canMore?: boolean; children?: ReactNode }) {
  return <span className="cv-stepper">
    <Round icon="minus" label={less} disabled={!canLess} onClick={() => onStep(-1)}/>
    {children}
    <Round icon="plus" label={more} disabled={!canMore} onClick={() => onStep(1)}/>
  </span>;
}

/** Text that works as a button: an icon and a word, no box. */
export function TextAction({ icon, children, onClick }: { icon: IconName; children: ReactNode; onClick: (from: HTMLButtonElement) => void }) {
  return <button type="button" className="cv-action" onClick={e => onClick(e.currentTarget)}><Icon name={icon} size={20}/><span>{children}</span></button>;
}

const arrows = (e: KeyboardEvent, index: number, last: number): number | null => {
  const next = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, PageUp: index + 7, PageDown: index - 7, Home: 0, End: last }[e.key];
  if (next === undefined) return null;
  e.preventDefault();
  return clamp(next, 0, last);
};

/** A dial that turns under a fixed lens. The element's --at is the tick under the lens, with decimals; `onChange` gets whole
 *  ticks from the hand and from the glide after it. The finger holds the ticks 1:1, a flick carries on at the speed it left
 *  with, a plain release settles on the S-curve, and touching the dial stops it where it is. */
export function useDial({ count, value, onChange, step }: { count: number; value: number; onChange: (index: number) => void; /** Finger travel per tick, px. */ step: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const last = count - 1;
  const at = useRef(value), told = useRef(value), frame = useRef(0);
  const drag = useRef<{ id: number; x: number; from: number; moves: [number, number][] } | null>(null);
  const ticker = useRef(createHapticTicker());
  const now = useRef({ last, onChange });
  now.current = { last, onChange };

  const paint = (next: number, tell: boolean) => {
    at.current = next;
    ref.current?.style.setProperty("--at", next.toFixed(3));
    const index = clamp(Math.round(next), 0, now.current.last);
    if (!tell || index === told.current) return;
    told.current = index;
    ticker.current.tick();
    now.current.onChange(index);
  };
  const move = (to: number, tell: boolean, speed = 0) => {
    cancelAnimationFrame(frame.current);
    const from = at.current, far = to - from;
    if (reduced || Math.abs(far) < .001) { paint(to, tell); return; }
    // Same direction as the finger: exponential decay that starts at its speed. Anything else: the S-curve.
    const tau = speed && Math.sign(speed) === Math.sign(far) ? clamp(far / speed, 90, 320) : 0;
    const ms = tau ? tau * 5 : clamp(260 + Math.abs(far) * 14, 260, 720);
    let start = 0;
    const run = (t: number) => {
      start ||= t;
      const p = Math.min(1, (t - start) / ms);
      paint(p === 1 ? to : tau ? to - far * Math.exp(-(t - start) / tau) : from + far * sCurve(p), tell);
      if (p < 1) frame.current = requestAnimationFrame(run);
    };
    frame.current = requestAnimationFrame(run);
  };

  useLayoutEffect(() => { paint(told.current, false); return () => cancelAnimationFrame(frame.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Moved from outside (another metric, new data): glide there without reporting the ticks in between.
  useLayoutEffect(() => {
    if (value === told.current && at.current <= last) return;
    told.current = value;
    move(value, false);
  }, [value, last]); // eslint-disable-line react-hooks/exhaustive-deps

  const release = (e: PointerEvent) => {
    const held = drag.current;
    if (!held || held.id !== e.pointerId) return;
    drag.current = null;
    ref.current?.removeAttribute("data-held");
    const recent = held.moves.filter(([t]) => e.timeStamp - t < 90), first = recent[0], end = recent[recent.length - 1];
    const speed = first && end && end[0] > first[0] ? (first[1] - end[1]) / step / (end[0] - first[0]) : 0;
    const flick = Math.abs(speed) > .01 ? speed : 0;
    move(clamp(Math.round(at.current + flick * 180), 0, last), true, flick);
  };
  return {
    ref, "data-page-swipe-ignore": true, "data-long-press": "off", role: "slider", tabIndex: 0, "aria-valuemin": 0, "aria-valuemax": last, "aria-valuenow": value,
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button || (e.target as HTMLElement).closest("button")) return;
      cancelAnimationFrame(frame.current);
      drag.current = { id: e.pointerId, x: e.clientX, from: at.current, moves: [[e.timeStamp, e.clientX]] };
      ticker.current.reset();
      ref.current?.setAttribute("data-held", "");
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* optional */ }
    },
    onPointerMove: (e: PointerEvent) => {
      const held = drag.current;
      if (!held || held.id !== e.pointerId) return;
      held.moves.push([e.timeStamp, e.clientX]);
      if (held.moves.length > 12) held.moves.shift();
      const raw = held.from + (held.x - e.clientX) / step, inside = clamp(raw, 0, last);
      paint(inside + (raw - inside) * .3, true); // past either end it only gives a little
    },
    onPointerUp: release, onPointerCancel: release,
    onKeyDown: (e: KeyboardEvent) => {
      const next = arrows(e, told.current, last);
      if (next !== null && next !== told.current) { cancelAnimationFrame(frame.current); told.current = next; now.current.onChange(next); move(next, false); }
    },
  } as const;
}

/** A playhead over something wide: the finger's place is the value, 0 to `count` - 1. Up and down still scrolls the page. */
export function useScrub({ count, value, onChange, slots }: { count: number; value: number; onChange: (index: number) => void; /** Bars side by side, not points on a line: the finger is in one of them. */ slots?: boolean }) {
  const ticker = useRef(createHapticTicker());
  const [held, setHeld] = useState(false);
  const pick = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const x = (e.clientX - box.left) / box.width, next = clamp(slots ? Math.floor(x * count) : Math.round(x * (count - 1)), 0, count - 1);
    if (next !== value) { ticker.current.tick(); onChange(next); }
  };
  const drop = () => setHeld(false);
  return {
    "data-page-swipe-ignore": true, "data-long-press": "off", "data-held": held || undefined, role: "slider", tabIndex: 0,
    "aria-valuemin": 0, "aria-valuemax": count - 1, "aria-valuenow": value,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button) return;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* optional */ }
      ticker.current.reset();
      // A finger may be starting a scroll: it picks once it moves sideways or lifts. A mouse picks at once.
      if (e.pointerType !== "touch") pick(e);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => { if (e.buttons || e.pointerType === "touch") { if (!held) setHeld(true); pick(e); } },
    onPointerUp: (e: PointerEvent<HTMLElement>) => { pick(e); drop(); }, onPointerCancel: drop,
    onKeyDown: (e: KeyboardEvent) => { const next = arrows(e, value, count - 1); if (next !== null && next !== value) { haptic("selection"); onChange(next); } },
  } as const;
}

/** The time, once a minute. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(timer); }, []);
  return now;
}
