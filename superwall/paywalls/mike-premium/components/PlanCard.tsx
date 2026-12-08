export interface PlanCardProps {
  selected: boolean;
  title: string;
  detail: string;
  badge?: string;
  trailingPrice?: string;
  onSelect: () => void;
}

/**
 * A single subscription plan card, usable for any product slot.
 * Purely presentational: title, detail, badge and trailing price all
 * arrive through props from the message catalog and product variables —
 * never hardcoded.
 *
 * Selection contract for theme.css: `.plan-ring` is a dedicated overlay
 * layer (inset ring) so the selected state cross-fades ONLY `opacity`
 * (`150ms ease`) with zero border-color transition:
 *
 *   .plan-card .plan-ring { opacity: 0; transition: opacity 150ms ease; }
 *   .plan-card[data-selected] .plan-ring { opacity: 1; }
 *
 * `data-selected` is present (empty) only on the selected card;
 * `aria-checked` mirrors it for assistive tech via `role="radio"`.
 */
export function PlanCard({
  selected,
  title,
  detail,
  badge,
  trailingPrice,
  onSelect,
}: PlanCardProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-selected={selected ? "" : undefined}
      className="plan-card"
      onClick={onSelect}
    >
      <span className="plan-ring" aria-hidden="true" />
      <span className="plan-radio" aria-hidden="true">
        <span className="plan-radio-dot" />
      </span>
      <span className="plan-body">
        <span className="plan-head">
          <span className="plan-title">{title}</span>
          {badge ? <span className="plan-badge">{badge}</span> : null}
        </span>
        <span className="plan-detail tabular">{detail}</span>
      </span>
      {trailingPrice ? (
        <span className="plan-trailing tabular">{trailingPrice}</span>
      ) : null}
    </button>
  );
}

export default PlanCard;
