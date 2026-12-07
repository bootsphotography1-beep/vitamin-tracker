import type { CSSProperties } from "react";

export interface SegmentedRingProps {
  size: number;
  radius: number;
  strokeWidth: number;
  segments: number;
  gapDeg: number;
  animateFill?: boolean;
  durationMs?: number;
  className?: string;
  ariaLabel?: string;
}

const TEAL_RGB = [92, 198, 204] as const;
const GREEN_RGB = [123, 228, 149] as const;

function interpolateSegmentColor(index: number, count: number): string {
  const t = count > 1 ? index / (count - 1) : 0;
  const r = Math.round(TEAL_RGB[0] + (GREEN_RGB[0] - TEAL_RGB[0]) * t);
  const g = Math.round(TEAL_RGB[1] + (GREEN_RGB[1] - TEAL_RGB[1]) * t);
  const b = Math.round(TEAL_RGB[2] + (GREEN_RGB[2] - TEAL_RGB[2]) * t);
  return `rgb(${r},${g},${b})`;
}

/** Segmented teal→green ring matching the Round 11 paywall and claimed mockups. */
export function SegmentedRing({
  size,
  radius,
  strokeWidth,
  segments,
  gapDeg,
  animateFill = false,
  durationMs = 700,
  className,
  ariaLabel,
}: SegmentedRingProps) {
  const center = size / 2;
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={className}
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
    >
      {Array.from({ length: segments }, (_, i) => {
        const a0 = (i / segments) * 360 + gapDeg / 2 - 90;
        const a1 = ((i + 1) / segments) * 360 - gapDeg / 2 - 90;
        const x0 = center + radius * Math.cos(toRad(a0));
        const y0 = center + radius * Math.sin(toRad(a0));
        const x1 = center + radius * Math.cos(toRad(a1));
        const y1 = center + radius * Math.sin(toRad(a1));
        const t = segments > 1 ? i / (segments - 1) : 0;
        const delayMs = segments > 1 ? Math.round((i / segments) * durationMs) : 0;
        const style: CSSProperties = {
          ["--pw-seg-t" as string]: String(t),
          ...(animateFill ? { ["--pw-seg-delay" as string]: `${delayMs}ms` } : {}),
        };

        return (
          <path
            key={i}
            d={`M${x0} ${y0}A${radius} ${radius} 0 0 1 ${x1} ${y1}`}
            stroke={interpolateSegmentColor(i, segments)}
            strokeWidth={strokeWidth}
            fill="none"
            strokeLinecap="butt"
            className={`pw-ring-seg${animateFill ? " is-animated" : ""}`}
            style={style}
          />
        );
      })}
    </svg>
  );
}
