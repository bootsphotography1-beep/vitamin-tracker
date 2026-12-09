import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { findMikeTheme } from "../../lib/mikeCustomization";
import { cue, preloadSfx } from "../../lib/sfx";
import { ONBOARDING_SFX } from "../../lib/sfxKit";
import { useReducedMotion } from "../motion/useReducedMotion";
import { FoodNutrientWheel } from "./FoodNutrientWheel";

export interface JourneyStartsMomentProps {
  /** The person's first name, when they gave one. */
  firstName?: string | null;
  /** Mike's active theme id, so the dome wears the chosen colourway. */
  themeId?: string | null;
  /** True when the person signed in to an account they already had. */
  returning?: boolean;
  /** Short, true sentences about what is already set up for the person.
   *  At most two are shown, in the order given. */
  highlights?: readonly string[];
  /** The journey starts: continue the walkthrough, or open the diary at the end. */
  onBegin: () => void;
  /** The one button's words. "Let's set you up" right after the name step;
   *  "Start tracking" when the moment closes the walkthrough. */
  ctaLabel?: string;
}

/** One line of the welcome sequence. */
export interface JourneyBeat {
  id: string;
  /** "hello" is the big greeting; "line" is a quieter sentence. */
  kind: "hello" | "line";
  text: string;
  /** How long the line stays on screen, fade in and out included. */
  ms: number;
}

/** The sequence's timing, in milliseconds. The greeting holds longest; the
 *  exit is the dome swelling into the diary. `helloSound` is when the bell
 *  chord rings — as "Hi" sharpens out of the blur — and `wheelIn` is when
 *  the food wheel floats in after the sunrise begins. */
export const JOURNEY_TIMING = {
  hello: 2700,
  line: 2100,
  highlight: 1900,
  exit: 640,
  helloSound: 560,
  wheelIn: 900,
} as const;

/** The lines the welcome plays before the journey moment, in order.
 *
 *  Every line is either a greeting or something that is already true: the
 *  highlights come from the caller, which only passes what really
 *  happened (a saved meal, saved targets, Apple Health in charge). */
export function journeyBeats({
  firstName,
  returning = false,
  highlights = [],
}: Pick<JourneyStartsMomentProps, "firstName" | "returning" | "highlights">): JourneyBeat[] {
  const name = (firstName ?? "").trim();
  const hello = returning
    ? name ? `Welcome back, ${name}.` : "Welcome back."
    : name ? `Hi, ${name}.` : "Hi.";
  const line = returning ? "Mike’s missed you." : "Mike’s making this place yours.";
  return [
    { id: "hello", kind: "hello", text: hello, ms: JOURNEY_TIMING.hello },
    { id: "line", kind: "line", text: line, ms: JOURNEY_TIMING.line },
    ...highlights
      .map((text) => text.trim())
      .filter(Boolean)
      .slice(0, 2)
      .map((text, index): JourneyBeat => ({
        id: `highlight-${index}`,
        kind: "line",
        text,
        ms: JOURNEY_TIMING.highlight,
      })),
  ];
}

/**
 * The first sign-in moment (Phase 2 · Pillar 2C, reworked as a welcome
 * sequence).
 *
 * Like a computer's first sign-in: the screen dims to night, the greeting
 * arrives on its own ("Hi, Sam."), a line or two says what Mike already set
 * up, and then the night lifts like a sunrise as Mike rises from the bottom
 * edge in the colourway the person chose. One button opens the diary, and
 * Mike swells into it on the way out.
 *
 * It is shown once, right after the person gives their name (or, for someone
 * who never saw the name step, at the end of the first run), and never on a
 * replay. A
 * tap, Enter, Space or Escape skips straight to the end, and Reduce Motion
 * goes there directly with nothing moving.
 *
 * SOUND AND TOUCH (design-log 2026-12-01 · "Onboarding sound kit"): a deep
 * swell as the night falls, a bell chord as "Hi" arrives, a breath of air
 * under each new line, rising bells as Mike rises (a haptic on each bell),
 * soft pops as the food wheel floats in, and a whoosh into a soft thud as
 * Mike swells into the diary.
 */
export function JourneyStartsMoment({
  firstName,
  themeId,
  returning = false,
  highlights,
  onBegin,
  ctaLabel = "Start tracking",
}: JourneyStartsMomentProps) {
  const gradientId = `fm2-dome-${useId().replace(/:/g, "")}`;
  const theme = findMikeTheme(themeId);
  const bodyLeft = theme?.bodyLeft ?? "#31DEB6";
  const bodyRight = theme?.bodyRight ?? "#AFF36A";
  const sproutDark = theme?.sproutDark ?? "#38A95B";
  const sproutLight = theme?.sproutLight ?? "#69C94B";
  const name = (firstName ?? "").trim();

  const reduced = useReducedMotion();
  // The lines are settled when the moment opens, so nothing shifts mid-way.
  const [beats] = useState(() => journeyBeats({ firstName, returning, highlights }));
  const [beat, setBeat] = useState(() => (reduced ? beats.length : 0));
  const [played] = useState(() => !reduced);
  const [leaving, setLeaving] = useState(false);
  const [wheelIn, setWheelIn] = useState(() => reduced);
  const intro = beat < beats.length;
  const current = intro ? beats[beat] : null;

  const finalLayer = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const leaveTimer = useRef<number | null>(null);

  const skip = () => setBeat(beats.length);

  // The night falls with a deep swell, and a bell chord rings as "Hi"
  // sharpens. Reduce Motion lands on the moment itself, with the chord alone.
  useEffect(() => {
    preloadSfx(ONBOARDING_SFX);
    if (!played) {
      cue("hello", { haptics: false });
      return;
    }
    cue("night");
    const timer = window.setTimeout(() => cue("hello"), JOURNEY_TIMING.helloSound);
    return () => window.clearTimeout(timer);
  }, [played]);

  // Each later line arrives on a breath of air.
  useEffect(() => {
    if (current && beat > 0) cue("line");
  }, [current, beat]);

  // The sunrise: rising bells as Mike rises, then the wheel floats in.
  useEffect(() => {
    if (intro || !played) return;
    cue("dawn");
    const timer = window.setTimeout(() => setWheelIn(true), JOURNEY_TIMING.wheelIn);
    return () => window.clearTimeout(timer);
  }, [intro, played]);

  // Reduce Motion switched on mid-sequence: go straight to the end.
  useEffect(() => {
    if (reduced && intro) setBeat(beats.length);
  }, [reduced, intro, beats.length]);

  // Each line hands over to the next on its own.
  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => setBeat((index) => index + 1), current.ms);
    return () => window.clearTimeout(timer);
  }, [current]);

  // Enter, Space or Escape skips the sequence, wherever focus is.
  useEffect(() => {
    if (!intro) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " " && event.key !== "Escape") return;
      event.preventDefault();
      cue("tap");
      setBeat(beats.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [intro, beats.length]);

  // The journey moment is out of reach until the sequence ends.
  useLayoutEffect(() => {
    const layer = finalLayer.current;
    if (!layer) return;
    if (intro) layer.setAttribute("inert", "");
    else layer.removeAttribute("inert");
  }, [intro]);

  // When the sequence ends, the heading takes focus so a screen reader
  // lands on the moment rather than on nothing.
  useEffect(() => {
    if (!intro && played) title.current?.focus({ preventScroll: true });
  }, [intro, played]);

  useEffect(() => () => {
    if (leaveTimer.current != null) window.clearTimeout(leaveTimer.current);
  }, []);

  const begin = () => {
    if (leaving) return;
    cue("begin");
    if (reduced) {
      onBegin();
      return;
    }
    setLeaving(true);
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = null;
      onBegin();
    }, JOURNEY_TIMING.exit);
  };

  const phase = leaving ? "leaving" : intro ? "intro" : "final";
  const themeVars = {
    "--fm2-journey-a": bodyLeft,
    "--fm2-journey-b": bodyRight,
    "--fm2-journey-c": sproutDark,
  } as CSSProperties;
  const heading = returning
    ? name ? `You’re all set, ${name}.` : "You’re all set."
    : name ? `Your journey starts now, ${name}.` : "Your journey starts now.";

  return (
    <section
      className="fm2-journey"
      data-testid="fm-journey-starts"
      data-phase={phase}
      data-played={played ? "true" : undefined}
      style={themeVars}
    >
      {/* The night the greeting plays on. It lifts like a sunrise. */}
      <div className="fm2-journey-night" aria-hidden="true">
        <span className="fm2-journey-orb fm2-journey-orb--a" />
        <span className="fm2-journey-orb fm2-journey-orb--b" />
        <span className="fm2-journey-orb fm2-journey-orb--c" />
      </div>

      {current ? (
        <div
          className="fm2-journey-intro"
          data-testid="fm-journey-intro"
          onClick={() => {
            cue("tap");
            skip();
          }}
        >
          <div className="fm2-journey-beats" aria-live="polite">
            <p
              key={current.id}
              className="fm2-journey-beat"
              data-kind={current.kind}
              data-testid="fm-journey-beat"
              style={{ "--fm2-beat-ms": `${current.ms}ms` } as CSSProperties}
            >
              {current.text}
            </p>
          </div>
          <button
            type="button"
            className="fm2-journey-skip"
            data-testid="fm-journey-skip"
            data-sfx="none"
            onClick={(event) => {
              event.stopPropagation();
              cue("tap");
              skip();
            }}
          >
            Skip
          </button>
        </div>
      ) : null}

      <div ref={finalLayer} className="fm2-journey-final" aria-hidden={intro ? true : undefined}>
        <div className="fm2-journey-copy">
          <p className="fm2-eyebrow">Take a breath</p>
          <h1 ref={title} className="fm2-journey-title" data-testid="fm-journey-title" tabIndex={-1}>
            {heading}
          </h1>
          <p className="fm2-subtitle">One honest meal at a time. Mike’s right here with you.</p>
        </div>

        <div className="fm2-journey-stage">
          <div className="fm2-journey-glow" aria-hidden="true" />
          <FoodNutrientWheel entered={wheelIn && !intro} still={reduced} />
          <div className="fm2-dome-rise">
            <svg
              className="fm2-dome"
              viewBox="0 0 390 320"
              preserveAspectRatio="xMidYMax meet"
              role="img"
              aria-label="Mike rises from the bottom of the screen, smiling calmly"
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor={bodyLeft} />
                  <stop offset="1" stopColor={bodyRight} />
                </linearGradient>
              </defs>

              {/* Mike's dome, rising across the full width. */}
              <path
                className="fm2-dome-body"
                d="M0 320 V190 C0 106 87 40 195 40 C303 40 390 106 390 190 V320 Z"
                fill={`url(#${gradientId})`}
              />

              {/* The botanical sprout, cresting over the apex. */}
              <path
                className="fm2-dome-stem"
                d="M195 46 C195 28 190 16 180 6"
                fill="none"
                stroke={sproutDark}
                strokeWidth="8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path className="fm2-dome-leaf" d="M188 24 C168 22 156 10 158 0 C174 2 190 12 188 24 Z" fill={sproutDark} />
              <path className="fm2-dome-leaf" d="M192 18 C196 4 210 0 226 2 C224 16 210 24 192 18 Z" fill={sproutLight} />

              {/* Peaceful closed eyes and a serene smile. */}
              <g className="fm2-dome-face" fill="none" stroke="#102B3F" strokeWidth="9" strokeLinecap="round">
                <path d="M118 150 Q142 176 166 150" />
                <path d="M224 150 Q248 176 272 150" />
                <path d="M160 208 Q195 234 230 208" />
              </g>
            </svg>
          </div>

          <div className="fm2-journey-cta">
            <button
              type="button"
              className="fm2-journey-btn"
              data-testid="fm-journey-begin"
              data-sfx="none"
              disabled={leaving}
              onClick={begin}
            >
              {ctaLabel}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
