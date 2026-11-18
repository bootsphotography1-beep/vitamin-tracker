import type { ReactNode } from "react";

export function Chip({
  selected,
  onClick,
  children,
  className = "",
  ariaLabel,
}: {
  selected?: boolean;
  onClick?: () => void;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      className={`chip ${selected ? "chip-selected" : ""} ${className}`.trim()}
      aria-pressed={selected ? "true" : "false"}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
