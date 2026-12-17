import { useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "./useReducedMotion";
import "../../styles/odometer.css";

/**
 * Slot-machine digits for timers (the rest timer first).
 *
 * Every digit sits in its own fixed-width tabular column, clipped to exactly
 * one line. When a digit changes, its column rolls upward through each
 * number in between (a countdown 0 -> 9 passes nothing; 1:12 -> 0:00 rolls
 * the ones 2 -> 1 -> 0), easing in and out with no bounce or overshoot, and
 * a vertical motion blur that peaks at the middle, where the roll is
 * fastest. Digits that did not change never move. Separators (":") are
 * static.
 */

export type RollDirection = "up" | "down";

/** The digits a column passes on its way from `from` to `to`, both ends
 *  included. "down" counts down (a countdown), "up" counts up; both wrap. */
export function rollSequence(from: number, to: number, direction: RollDirection): number[] {
  const out = [from];
  let d = from;
  for (let i = 0; i < 10 && d !== to; i++) {
    d = direction === "down" ? (d + 9) % 10 : (d + 1) % 10;
    out.push(d);
  }
  return out;
}

/** Roll length: one step reads as a quick tick, longer rolls get more time but stay under a second. */
export function rollDuration(steps: number): number {
  return Math.min(780, 380 + 55 * Math.max(0, steps - 1));
}

/** The digit's own colour at 45%, for the smear above and below it. */
function smear(el: HTMLElement): string {
  const match = /rgba?\(([^)]+)\)/.exec(getComputedStyle(el).color);
  const [r = "0", g = "0", b = "0"] = match ? match[1].split(/[,\s/]+/).filter(Boolean) : [];
  return `rgba(${r}, ${g}, ${b}, 0.45)`;
}

const numeric = (text: string) => {
  const digits = text.replace(/\D/g, "");
  return digits ? Number(digits) : 0;
};

export function Odometer({ value, className = "", testId }: { value: string; className?: string; testId?: string }) {
  const reduce = useReducedMotion();
  const previous = useRef(value);
  const direction = useRef<RollDirection>("down");
  if (previous.current !== value) {
    direction.current = numeric(value) < numeric(previous.current) ? "down" : "up";
    previous.current = value;
  }
  // Keyed from the right, so "10:00" -> "9:59" keeps the seconds' columns.
  const chars = Array.from(value);
  return (
    <span className={`odo ${className}`.trim()} data-testid={testId} role="img" aria-label={value}>
      <span className="odo-face">
        {chars.map((ch, i) => {
          const key = chars.length - i;
          return /\d/.test(ch)
            ? <OdometerDigit key={`d${key}`} digit={Number(ch)} direction={direction.current} reduce={reduce} />
            : <span key={`s${key}`} className="odo-sep">{ch}</span>;
        })}
      </span>
    </span>
  );
}

function OdometerDigit({ digit, direction, reduce }: { digit: number; direction: RollDirection; reduce: boolean }) {
  const [seq, setSeq] = useState<number[]>([digit]);
  const shown = useRef(digit);
  const strip = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (digit === shown.current) return;
    const from = shown.current;
    shown.current = digit;
    setSeq(reduce ? [digit] : rollSequence(from, digit, direction));
  }, [digit, direction, reduce]);

  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    // Settled (or a new roll is about to start): drop any finished roll before paint.
    el.getAnimations?.().forEach((a) => a.cancel());
    if (seq.length < 2 || typeof el.animate !== "function") return;
    const steps = seq.length - 1;
    const duration = rollDuration(steps);
    // The strip holds steps + 1 cells; moving it up by steps / (steps + 1) of its height lands on the last one.
    const end = `translateY(${(-100 * steps) / (steps + 1)}%)`;
    const roll = el.animate([{ transform: "translateY(0)" }, { transform: end }], {
      duration,
      easing: "cubic-bezier(0.65, 0, 0.35, 1)",
      fill: "forwards",
    });
    // Motion blur along the roll, strongest at peak speed (the middle of an ease-in-out).
    el.animate(
      [
        { filter: "blur(0px)", textShadow: "0 0 0 transparent" },
        {
          offset: 0.5,
          filter: `blur(${steps > 1 ? 0.7 : 0.45}px)`,
          textShadow: `0 -0.14em 0.06em ${smear(el)}, 0 0.14em 0.06em ${smear(el)}`,
        },
        { filter: "blur(0px)", textShadow: "0 0 0 transparent" },
      ],
      { duration, easing: "linear" },
    );
    let live = true;
    roll.onfinish = () => { if (live) setSeq([shown.current]); };
    return () => { live = false; };
  }, [seq]);

  return (
    <span className="odo-col" data-rolling={seq.length > 1 ? "" : undefined}>
      <span ref={strip} className="odo-strip">
        {seq.map((d, i) => <span key={i} className="odo-cell">{d}</span>)}
      </span>
    </span>
  );
}
