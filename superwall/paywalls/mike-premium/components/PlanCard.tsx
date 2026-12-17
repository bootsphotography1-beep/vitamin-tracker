export interface PlanCardProps {
  selected: boolean;
  title: string;
  /** Secondary line under the title (left), e.g. the trial length. Omitted when empty. */
  detail?: string;
  /** The price (right, top). */
  price: string;
  /** Secondary line under the price (right), e.g. the monthly equivalent. */
  priceDetail?: string;
  onSelect: () => void;
}

/**
 * A subscription plan card for any product slot. Purely presentational: every
 * string arrives through props from the message catalog and product variables,
 * never hardcoded.
 *
 * Selection contract for theme.css: `.plan-ring` (the selected border and
 * fill) and `.plan-check` (the filled check) are overlay layers that
 * cross-fade ONLY `opacity`, with no border-colour transition. `data-selected`
 * is present (empty) only on the selected card; `aria-checked` mirrors it for
 * assistive tech via `role="radio"`.
 */
export function PlanCard({
  selected,
  title,
  detail,
  price,
  priceDetail,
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
        <span className="plan-check">
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.75 7.25l3.25 3.25 5.25-7" />
          </svg>
        </span>
      </span>
      <span className="plan-side plan-side--lead">
        <span className="plan-title">{title}</span>
        {detail ? <span className="plan-sub tabular">{detail}</span> : null}
      </span>
      <span className="plan-side plan-side--trail">
        <span className="plan-price tabular">{price}</span>
        {priceDetail ? <span className="plan-sub tabular">{priceDetail}</span> : null}
      </span>
    </button>
  );
}

export default PlanCard;
