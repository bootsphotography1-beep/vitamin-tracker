import type { ButtonHTMLAttributes } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary";
};

/** Mike's Stone & Tide button: `.button` in design/base.css — primary fills with the Stone CTA (`--color-cta` / `--color-on-cta`). */
export function Button({ variant = "secondary", className, type = "button", ...props }: ButtonProps) {
  const classes = ["button", variant === "primary" ? "button--primary" : "", className ?? ""].filter(Boolean).join(" ");
  return <button type={type} className={classes} {...props} />;
}
