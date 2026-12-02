import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { haptic } from "../../lib/haptics";
import { MikeMascot } from "./MikeMascot";
import type { MikePose } from "./motionModel";

export type MikeFigureExpression = "happy" | "wave" | "celebrate" | "curious" | "sleepy" | "thinking";

export const MIKE_FIGURE_EXPRESSIONS: readonly MikeFigureExpression[] = [
  "happy",
  "wave",
  "celebrate",
  "curious",
  "sleepy",
  "thinking",
];

export interface MikeFigureProps {
  expression: MikeFigureExpression;
  /** Rendered width in px. */
  size?: number;
  className?: string;
  /** Accessible name. Defaults to "Mike, <expression>". */
  label?: string;
}

const HOP_MS = 320;

/** Each expression is one of the original mascot's poses. */
const POSE_FOR: Record<MikeFigureExpression, MikePose> = {
  happy: "smile",
  wave: "walk",
  celebrate: "celebrate",
  curious: "smile",
  sleepy: "chill",
  thinking: "rest",
};

/**
 * Mike in a scene (Today, check-in, tutorial, chat). He is the original green
 * mascot (MikeMascot); this wrapper adds the tap hop with a light haptic and
 * the idle styling from mike-figure CSS. Under prefers-reduced-motion it is
 * static.
 */
export function MikeFigure({ expression, size = 96, className, label }: MikeFigureProps) {
  const [hopping, setHopping] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
  }, []);

  const handleTap = useCallback(() => {
    haptic("light");
    setHopping(false);
    window.requestAnimationFrame(() => {
      setHopping(true);
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setHopping(false), HOP_MS);
    });
  }, []);

  const classes = ["mike-figure", hopping ? "is-hopping" : "", className ?? ""].filter(Boolean).join(" ");
  const style: CSSProperties = { width: size };

  return (
    <span
      className={classes}
      data-expression={expression}
      role="img"
      aria-label={label ?? `Mike, ${expression}`}
      style={style}
      onClick={handleTap}
    >
      <MikeMascot size={size} pose={POSE_FOR[expression]} variant="stage" shadow={false} />
    </span>
  );
}
