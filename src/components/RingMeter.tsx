import type { CSSProperties, ReactNode } from "react";
import { haptic } from "../lib/haptics";
import { STEP_COUNT } from "./dither/steps";
import { Tones } from "./dither/Tones";
import "../styles/ring-meter.css";

/**
 * The Trends macro and micronutrient circles: 48 radial ticks and the breakdown rows under them.
 *
 * RingDial is the ring itself (drawn in the Trends square and again, large, in the card it grows into);
 * RingRows are the breakdown, where a tap lights that part of the ring. CSS does the motion
 * (ring-meter.css): inside an open card the ticks settle into their colours and the bars fill with a
 * short stagger.
 */

export interface RingMeterPart {
  id: string;
  label: string;
  /** This part's share of the ring, in the same unit as `limit`. */
  amount: number;
  /** CSS colour, from the Mike tokens. */
  color: string;
  /** Right-hand value in the breakdown ("86 g", "8 of 13"). */
  valueText: string;
  /** Bar fill in the breakdown, 0..1. */
  fill: number;
  /** Line under the ring while this part is picked. */
  caption?: string;
}

export const RING_TICKS = 48;

/** Which part owns each tick: parts fill the ring in order, by their share of
 *  `limit`; ticks past the total belong to no part (-1). */
export function tickOwners(parts: readonly Pick<RingMeterPart, "amount">[], limit: number, count = RING_TICKS): number[] {
  const max = Math.max(1e-9, Number.isFinite(limit) ? limit : 0);
  let total = 0;
  const ends = parts.map((p) => { total += Math.max(0, Number.isFinite(p.amount) ? p.amount : 0); return total / max; });
  return Array.from({ length: count }, (_, i) => ends.findIndex((end) => end > (i + 0.5) / count));
}

/** "82%", capped for display at "999%+". An em dash with nothing to compare against. */
export function ringPercentText(total: number, limit: number): string {
  if (!(limit > 0) || !Number.isFinite(total)) return "—";
  const pct = Math.round((total / limit) * 100);
  return pct > 999 ? "999%+" : `${pct}%`;
}

/** The ring with its number in the middle. It fills the box it is given and stays round. */
export function RingDial({ parts, limit, center, picked = -1 }: {
  parts: readonly RingMeterPart[];
  limit: number;
  center: string;
  /** The part whose ticks stand out; -1 for none. */
  picked?: number;
}) {
  const owners = tickOwners(parts, limit);
  const chosen = parts[picked] != null;
  const look = (owner: number, i: number) => {
    const lit = chosen && owner === picked;
    return {
      x1: 40, y1: 3, x2: 40, y2: 15,
      "data-lit": lit ? "" : undefined,
      "data-dim": chosen && !lit ? "" : undefined,
      style: { "--tick-color": parts[owner]?.color ?? "var(--mike-track)", "--tick-i": i } as CSSProperties,
    };
  };
  /** Which of the five dither steps a tick takes: densest at the last tick of its part. */
  const stepAt = (i: number) => {
    const owner = owners[i], first = owners.indexOf(owner), last = owners.lastIndexOf(owner);
    return Math.floor((last - i) / (last - first + 1) * STEP_COUNT);
  };
  return (
    <span className="rm-dial" aria-hidden="true">
      <svg viewBox="0 0 80 80">
        {owners.map((owner, i) => (
          <g key={i} transform={`rotate(${(360 * i) / RING_TICKS} 40 40)`}>
            <line className="ring-meter-tick" data-owner={owner < 0 ? "none" : "part"} {...look(owner, i)} />
          </g>
        ))}
        <Tones box={[0, 0, 80, 80]} cell={0.77}>{(step) => owners.map((owner, i) => owner < 0 || stepAt(i) !== step ? null : (
          <g key={i} transform={`rotate(${(360 * i) / RING_TICKS} 40 40)`}><line className="ring-meter-tone" {...look(owner, i)} /></g>
        ))}</Tones>
      </svg>
      <span key={center} className="ring-meter-pct">{center}</span>
    </span>
  );
}

/** One row per part: dot, name, bar, amount. Tapping a row picks it, tapping it again lets go. */
export function RingRows({ parts, picked, onPick, testId }: {
  parts: readonly RingMeterPart[];
  picked: number;
  onPick: (index: number) => void;
  testId: string;
}) {
  return (
    <div className="rm-list">
      {parts.map((part, i) => (
        <button
          key={part.id}
          type="button"
          className="ring-meter-row"
          aria-pressed={picked === i}
          data-active={picked === i ? "" : undefined}
          style={{ "--row-i": Math.min(i, 5), "--row-color": part.color } as CSSProperties}
          onClick={() => { haptic("selection"); onPick(picked === i ? -1 : i); }}
          data-testid={`${testId}-row-${part.id}`}
        >
          <span className="ring-meter-dot" aria-hidden="true" />
          <span className="ring-meter-row-label">{part.label}</span>
          <span className="ring-meter-bar" aria-hidden="true">
            <span className="dth-end" style={{ "--fill": Math.max(0, Math.min(1, part.fill || 0)) } as CSSProperties} />
          </span>
          <span className="ring-meter-row-value">{part.valueText}</span>
        </button>
      ))}
    </div>
  );
}

export function RingFoot({ label, value }: { label?: string; value?: ReactNode }) {
  if (!label) return null;
  return (
    <div className="ring-meter-foot">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
