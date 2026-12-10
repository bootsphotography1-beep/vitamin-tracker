/** The Mike pill mark: a capsule on the diagonal, upper half gold, lower half the ink colour. */
export function MikePillMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id="v7-pill-clip">
          <rect x="14" y="34" width="72" height="32" rx="16" />
        </clipPath>
      </defs>
      <g transform="rotate(-45 50 50)">
        <g clipPath="url(#v7-pill-clip)">
          <rect x="14" y="34" width="36" height="32" fill="#E8A92B" />
          <rect x="50" y="34" width="36" height="32" fill="currentColor" />
        </g>
      </g>
    </svg>
  );
}
