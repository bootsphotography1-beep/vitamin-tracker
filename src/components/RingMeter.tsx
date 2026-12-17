import { useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "./ui/Icon";
import { haptic } from "../lib/haptics";
import "../styles/ring-meter.css";

/**
 * The Trends macro and micronutrient circles (Pass 1, item 3), opened with
 * the ContextMeter motion (refs/mike-animations/ContextMeter.tsx):
 *
 *  - one 360 ms critically damped spring, bounce 0 (--mike-spring-360);
 *  - radial ticks grow out from the small ring into the large one, changing
 *    length and shifting from a muted closed colour to each part's colour;
 *  - the centre percentage fades and scales in;
 *  - the breakdown panel expands smoothly (grid rows 0fr -> 1fr), its bars
 *    filling with a short stagger.
 *
 * CSS does the motion (ring-meter.css), so it is interruptible: tapping
 * again mid-open retargets every transition from where it is.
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
  /** Headline caption while this part is picked. */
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

export function RingMeter({
  title,
  parts,
  limit,
  summary,
  caption,
  footLabel,
  footValue,
  detailsLabel,
  onOpenDetails,
  testId,
  centerText,
}: {
  title: string;
  parts: RingMeterPart[];
  limit: number;
  /** Closed line beside the small ring ("82% of 2,000 kcal"). */
  summary: string;
  /** Open caption under the title ("1,640 of 2,000 kcal"). */
  caption: string;
  footLabel?: string;
  footValue?: string;
  detailsLabel: string;
  onOpenDetails: (from: HTMLButtonElement) => void;
  testId: string;
  /** The number in the middle when open; defaults to the share of `limit`. */
  centerText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(-1);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const owners = tickOwners(parts, limit);
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.amount || 0), 0);
  const chosen = parts[picked];
  const center = chosen ? ringPercentText(chosen.amount, limit) : centerText ?? ringPercentText(total, limit);

  const toggle = () => {
    haptic("light");
    if (open) setPicked(-1);
    setOpen(!open);
  };

  return (
    <div
      className="ring-meter"
      data-open={open ? "true" : "false"}
      data-picked={chosen ? "true" : undefined}
      data-testid={testId}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) { e.preventDefault(); toggle(); button.current?.focus({ preventScroll: true }); }
      }}
    >
      <button
        ref={button}
        type="button"
        className="ring-meter-head"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        data-testid={`${testId}-toggle`}
      >
        <span className="ring-meter-ring" aria-hidden="true">
          <svg viewBox="0 0 80 80" width="100%" height="100%">
            {owners.map((owner, i) => {
              const part = parts[owner];
              const lit = chosen ? owner === picked : false;
              return (
                <g key={i} transform={`rotate(${(360 * i) / RING_TICKS} 40 40)`}>
                  <line
                    className="ring-meter-tick"
                    x1="40" y1="3" x2="40" y2="15"
                    data-owner={owner < 0 ? "none" : "part"}
                    data-lit={lit ? "" : undefined}
                    data-dim={chosen && !lit ? "" : undefined}
                    style={{
                      "--tick-color": part?.color ?? "var(--mike-track)",
                      "--tick-i": i,
                    } as CSSProperties}
                  />
                </g>
              );
            })}
          </svg>
          <span className="ring-meter-pct">{center}</span>
        </span>
        <span className="ring-meter-words">
          <span className="ring-meter-closed">
            <span className="ring-meter-title">{title}</span>
            <span className="ring-meter-sub">{summary}</span>
          </span>
          <span className="ring-meter-opened">
            <span className="ring-meter-title">{chosen?.label ?? title}</span>
            <span className="ring-meter-sub">{chosen?.caption ?? caption}</span>
          </span>
        </span>
        <span className="ring-meter-chevron" aria-hidden="true"><Icon name="chevronDown" size={20} /></span>
      </button>
      <div className="ring-meter-panel" id={id} aria-hidden={!open} {...(!open ? { inert: "" } : {})}>
        <div className="ring-meter-panel-clip">
          <div className="ring-meter-list">
            {parts.map((part, i) => (
              <button
                key={part.id}
                type="button"
                className="ring-meter-row"
                aria-pressed={picked === i}
                data-active={picked === i ? "" : undefined}
                style={{ "--row-i": Math.min(i, 5), "--row-color": part.color } as CSSProperties}
                onClick={() => { haptic("selection"); setPicked(picked === i ? -1 : i); }}
                data-testid={`${testId}-row-${part.id}`}
              >
                <span className="ring-meter-dot" aria-hidden="true" />
                <span className="ring-meter-row-label">{part.label}</span>
                <span className="ring-meter-bar" aria-hidden="true">
                  <span style={{ "--fill": Math.max(0, Math.min(1, part.fill || 0)) } as CSSProperties} />
                </span>
                <span className="ring-meter-row-value">{part.valueText}</span>
              </button>
            ))}
            <RingFoot label={footLabel} value={footValue} />
            <button
              type="button"
              className="ring-meter-details"
              onClick={(e) => { haptic("light"); onOpenDetails(e.currentTarget); }}
              data-testid={`${testId}-details`}
            >
              {detailsLabel}
              <Icon name="chevronRight" size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function RingFoot({ label, value }: { label?: string; value?: ReactNode }) {
  if (!label) return null;
  return (
    <div className="ring-meter-foot">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
