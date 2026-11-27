import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { useReducedMotion } from "./useReducedMotion";
import "../../styles/mike-delight-motion.css";

export type MikeGemsVariant = "compact" | "regular";

export interface MikeGemsBurstProps {
  variant?: MikeGemsVariant;
  /** Share of the real goal achieved, from 0 to 1. */
  progress?: number;
  /** How many milestones the track carries. */
  milestones?: number;
  /** The real number that rolls up. `null` shows no counter at all. */
  count?: number | null;
  /** The words under the rolled-up number. */
  countLabel?: string;
  /** The spoken name of the progress track. */
  progressLabel?: string;
  progressText?: string;
  className?: string;
}

type GemTone = "ocean" | "sky" | "mint";

interface GemSpec {
  id: string;
  tone: GemTone;
  /** Left edge inside the pile, in percent of the pile width. */
  left: number;
  /** Top edge inside the pile, in px. */
  top: number;
  w: number;
  h: number;
  /** The resting tilt of the crystal, in degrees. */
  rotate: number;
  /** When this crystal starts to fall, in ms. */
  delay: number;
}

/* The nine crystals of the pile: a back row, a small crest and a front
 * row, so the heap reads as one tidy mound rather than a scatter. Each
 * crystal is drawn from the same four-facet cut and only differs in size,
 * tilt and hue. */
const GEMS: GemSpec[] = [
  { id: "gem-1", tone: "sky", left: 30, top: 14, w: 12, h: 16, rotate: -11, delay: 0 },
  { id: "gem-2", tone: "mint", left: 46, top: 13, w: 14, h: 18, rotate: 7, delay: 70 },
  { id: "gem-3", tone: "ocean", left: 62, top: 14, w: 12, h: 16, rotate: -5, delay: 140 },
  { id: "gem-4", tone: "mint", left: 37, top: 1, w: 12, h: 16, rotate: 9, delay: 210 },
  { id: "gem-5", tone: "ocean", left: 53, top: 0, w: 13, h: 17, rotate: -8, delay: 280 },
  { id: "gem-6", tone: "ocean", left: 11, top: 27, w: 14, h: 18, rotate: -12, delay: 350 },
  { id: "gem-7", tone: "sky", left: 29, top: 25, w: 16, h: 21, rotate: 5, delay: 420 },
  { id: "gem-8", tone: "mint", left: 47, top: 27, w: 13, h: 17, rotate: -7, delay: 490 },
  { id: "gem-9", tone: "sky", left: 65, top: 26, w: 15, h: 19, rotate: 10, delay: 560 },
];

/** How long the counter takes to reach its real value. */
const ROLL_MS = 620;

/* One crystal: a four-facet cut. The crown catches the light, the two
 * shoulders fall away from it and the pavilion closes the point. */
function Gem() {
  return (
    <svg className="mike-gem-art" viewBox="0 0 14 18" aria-hidden="true" focusable="false">
      <polygon className="mike-gem-crown" points="7,0.4 13.2,5.2 7,7.6 0.8,5.2" />
      <polygon className="mike-gem-left" points="0.8,5.2 7,7.6 4.6,17.6" />
      <polygon className="mike-gem-right" points="13.2,5.2 9.4,17.6 7,7.6" />
      <polygon className="mike-gem-pavilion" points="4.6,17.6 9.4,17.6 7,7.6" />
    </svg>
  );
}

/** The reward crystals.
 *
 *  The pile is the celebration, the track is the truth: the fill only
 *  ever shows real progress towards real milestones, and the counter
 *  rolls up to the number that was actually earned. Nothing here
 *  invents a stat.
 *
 *  The counter is written straight onto its own node by a bounded
 *  requestAnimationFrame loop — no React state per frame — and the loop
 *  is cancelled the moment the component unmounts or the system asks for
 *  reduced motion. With reduced motion the real number is on screen from
 *  the first frame. */
export function MikeGemsBurst({
  variant = "regular",
  progress,
  milestones = 3,
  count = null,
  countLabel = "",
  progressLabel = "Progress",
  progressText,
  className,
}: MikeGemsBurstProps) {
  const reduced = useReducedMotion();
  const countRef = useRef<HTMLSpanElement>(null);

  const ratio = Math.max(0, Math.min(1, progress ?? 0));
  const reached = Math.floor(ratio * milestones);

  useLayoutEffect(() => {
    const node = countRef.current;
    if (!node || count == null) return;
    if (reduced || typeof requestAnimationFrame !== "function") {
      node.textContent = String(count);
      return;
    }

    let frame = 0;
    let start: number | null = null;
    node.textContent = "0";

    const tick = (now: number) => {
      if (start == null) start = now;
      const t = Math.max(0, Math.min(1, (now - start) / ROLL_MS));
      const eased = 1 - Math.pow(1 - t, 3);
      node.textContent = String(Math.round(count * eased));
      if (t < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        node.textContent = String(count);
      }
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [count, reduced]);

  const rootClass = ["mike-gems", `mike-gems--${variant}`, className].filter(Boolean).join(" ");

  return (
    <div className={rootClass} data-mike-gems={variant}>
      <div className="mike-gems-pile" aria-hidden="true">
        <span className="mike-gems-shadow" />
        {GEMS.map((gem) => (
          <span
            key={gem.id}
            className={`mike-gem mike-gem--${gem.tone}`}
            style={
              {
                left: `${gem.left}%`,
                top: `${gem.top}px`,
                width: `${gem.w}px`,
                height: `${gem.h}px`,
                "--mike-gem-rotate": `${gem.rotate}deg`,
                "--mike-gem-delay": `${gem.delay}ms`,
              } as CSSProperties
            }
          >
            <Gem />
          </span>
        ))}
        <svg className="mike-gems-glint" viewBox="0 0 12 12" width="12" height="12" focusable="false">
          <path
            d="M6 0.6c.7 2.9 1.9 4.1 4.8 4.8-2.9.7-4.1 1.9-4.8 4.8-.7-2.9-1.9-4.1-4.8-4.8 2.9-.7 4.1-1.9 4.8-4.8Z"
            fill="var(--mike-delight-amber)"
          />
        </svg>
      </div>

      {progress != null ? (
        <div className="mike-gems-progress">
          <div
            className="mike-gems-track"
            role="progressbar"
            aria-label={progressLabel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ratio * 100)}
            aria-valuetext={progressText}
          >
            <div className="mike-gems-track-base">
              <div
                className="mike-gems-track-fill"
                style={{ "--mike-gems-progress": ratio } as CSSProperties}
              >
                <span className="mike-gems-track-sheen" />
              </div>
            </div>
            {Array.from({ length: milestones }, (_, index) => index + 1).map((step) => (
              <span
                key={step}
                className={`mike-gems-node${step <= reached ? " is-reached" : ""}`}
                style={{ "--mike-gems-node": step / milestones } as CSSProperties}
                aria-hidden="true"
              />
            ))}
          </div>
          {count != null ? (
            <p className="mike-gems-count" aria-hidden="true">
              <span className="mike-gems-count-value" ref={countRef}>
                {count}
              </span>
              {countLabel ? <span className="mike-gems-count-label">{countLabel}</span> : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
