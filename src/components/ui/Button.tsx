import type { ButtonHTMLAttributes } from "react";
import { haptic, type HapticKind } from "../../lib/haptics";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary";
  /** full-width of the parent column, as in the design */
  full?: boolean;
  /** Haptic fired on tap. Defaults to "light" for primary CTAs and none for
   *  secondary buttons. Pass `false` to silence it. */
  hapticKind?: HapticKind | false;
}

/** Local implementation of the design system Button referenced in the Figma
 *  export ("primitives" library import). Primary: green fill, white text.
 *  Secondary: white fill, 1px border, primary text. 48px tall, 44px min touch. */
export function Button({
  variant = "primary",
  full = true,
  className = "",
  children,
  hapticKind,
  onClick,
  ...rest
}: ButtonProps) {
  const cls = ["btn", variant === "primary" ? "btn-primary" : "btn-secondary", full ? "btn-full" : "", className]
    .filter(Boolean)
    .join(" ");
  const kind = hapticKind ?? (variant === "primary" ? "light" : false);
  return (
    <button
      type="button"
      className={cls}
      // An explicit `hapticKind={false}` also silences the global tap buzz.
      data-haptic={hapticKind === false ? "off" : undefined}
      onClick={(event) => {
        if (kind) haptic(kind);
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
