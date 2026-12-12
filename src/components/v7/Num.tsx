import type { ReactNode } from "react";

/** Every number in v7 is the system sans with tabular figures (never the serif). */
export function Num({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={className ? `v7-num ${className}` : "v7-num"}>{children}</span>;
}
