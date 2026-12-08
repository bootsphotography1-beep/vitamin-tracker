export interface BenefitItem {
  id: string;
  label: string;
}

export interface BenefitListProps {
  listLabel: string;
  items: readonly BenefitItem[];
}

/**
 * The paywall's benefit list. Purely presentational: every label arrives
 * through props from the message catalog (`benefits.*`), never hardcoded.
 *
 * Layout contract for theme.css: `.benefit-row` is a flex row;
 * `.benefit-icon` must never shrink (`flex-shrink: 0` is enforced inline)
 * and `.benefit-text` may ellipsis or wrap (`min-width: 0` is enforced
 * inline). The check inherits its accent color from CSS via
 * `currentColor` on `.benefit-icon`.
 */
export function BenefitList({ listLabel, items }: BenefitListProps) {
  return (
    <ul className="benefits" aria-label={listLabel}>
      {items.map((item) => (
        <li key={item.id} className="benefit-row">
          <span className="benefit-icon" aria-hidden="true" style={{ flexShrink: 0 }}>
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2.75 7.25l3.25 3.25 5.25-7" />
            </svg>
          </span>
          <span className="benefit-text" style={{ minWidth: 0 }}>
            {item.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default BenefitList;
