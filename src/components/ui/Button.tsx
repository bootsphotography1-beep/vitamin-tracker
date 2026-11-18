import type { ButtonHTMLAttributes } from "react";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary";
  /** full-width of the parent column, as in the design */
  full?: boolean;
}

/** Local implementation of the design system Button referenced in the Figma
 *  export ("primitives" library import). Primary: green fill, white text.
 *  Secondary: white fill, 1px border, primary text. 48px tall, 44px min touch. */
export function Button({ variant = "primary", full = true, className = "", children, ...rest }: ButtonProps) {
  const cls = ["btn", variant === "primary" ? "btn-primary" : "btn-secondary", full ? "btn-full" : "", className]
    .filter(Boolean)
    .join(" ");
  return (
    <button type="button" className={cls} {...rest}>
      {children}
    </button>
  );
}
