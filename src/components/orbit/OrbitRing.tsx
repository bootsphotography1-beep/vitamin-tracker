import type { ReactNode } from "react";
import "../../styles/orbit.css";

/** One arc of a ring. `from` and `length` are shares of the whole circle (0 to 1), clockwise from the top. */
export interface OrbitArc {
  key: string;
  from: number;
  length: number;
  /** A CSS colour, normally one of the --orb-* tokens in orbit.css. */
  color: string;
  opacity?: number;
}

export interface OrbitTrack {
  /** Distance from the outer edge of the drawing to the outer edge of this ring, in px. */
  inset?: number;
  width: number;
  arcs: readonly OrbitArc[];
  /** Draw the quiet full circle behind the arcs. */
  track?: boolean;
}

const clamp = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Flat rings for the food search rows, the food detail and its targets. Decorative: the caller says the numbers in
 *  text. Arcs glide to a new length on the S-curve (orbit.css), and stand still under Reduce Motion. */
export function OrbitRing({ size, rings, children, className, dither = false }: { size: number; rings: readonly OrbitTrack[]; children?: ReactNode; className?: string; /** Mike's dither on the arcs, one flat step since they are this thin. The quiet circle behind them stays plain. */ dither?: boolean }) {
  const c = size / 2;
  const drawing = (track: boolean, arcs: boolean) => (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} focusable="false" className={dither && arcs ? "dth-flat" : undefined}>
      <g transform={`rotate(-90 ${c} ${c})`} fill="none">
        {rings.map((ring, i) => {
          const r = c - (ring.inset ?? 0) - ring.width / 2;
          return (
            <g key={i} strokeWidth={ring.width}>
              {track && ring.track ? <circle cx={c} cy={c} r={r} stroke="var(--orb-track)" /> : null}
              {arcs ? ring.arcs.map((arc) => (
                <circle
                  key={arc.key}
                  className="orb-arc"
                  cx={c}
                  cy={c}
                  r={r}
                  pathLength={100}
                  stroke={arc.color}
                  style={{
                    strokeDasharray: `${(clamp(arc.length) * 100).toFixed(2)} 200`,
                    strokeDashoffset: (-clamp(arc.from) * 100).toFixed(2),
                    opacity: arc.length > 0.0005 ? arc.opacity ?? 1 : 0,
                  }}
                />
              )) : null}
            </g>
          );
        })}
      </g>
    </svg>
  );
  return (
    <span className={`orb-ring${className ? ` ${className}` : ""}`} style={{ width: size, height: size }} aria-hidden="true">
      {dither ? <>{drawing(true, false)}{drawing(false, true)}</> : drawing(true, true)}
      {children != null ? <span className="orb-centre">{children}</span> : null}
    </span>
  );
}

/** Protein, carbs and fat as arcs of the calories they carry (4, 4 and 9 kcal per gram), with a small gap between them.
 *  Always the same three keys, so a changing food or amount animates instead of redrawing. */
export function macroArcs(protein: number | null | undefined, carbs: number | null | undefined, fat: number | null | undefined, gap = 0.02): OrbitArc[] {
  const kcal = [(protein ?? 0) * 4, (carbs ?? 0) * 4, (fat ?? 0) * 9].map((n) => (Number.isFinite(n) && n > 0 ? n : 0));
  const total = kcal.reduce((sum, n) => sum + n, 0);
  const only = kcal.filter((n) => n > 0).length === 1;
  const space = only ? 0 : gap;
  let from = 0;
  return (["protein", "carbs", "fat"] as const).map((key, i) => {
    const share = total > 0 ? kcal[i]! / total : 0;
    const length = Math.max(0, share - space);
    const arc = { key, from: Math.min(from + space / 2, 1 - length), length, color: `var(--orb-${key})` };
    from += share;
    return arc;
  });
}
