import type { ReactNode } from "react";

export type StateTone = "blue" | "plum" | "teal" | "amber" | "soft";

/** The reusable state vocabulary.
 *
 *  These are not a gallery of debug states: each one is rendered by the
 *  screen that actually has that condition, with the condition's own
 *  wording. */
export function PlanStateCard({
  tone = "soft",
  title,
  body,
  children,
}: {
  tone?: StateTone;
  title: string;
  body?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`state-card state-card-${tone}`} aria-label={title}>
      <p className="state-card-title">{title}</p>
      {body ? <p className="state-card-body">{body}</p> : null}
      {children}
    </section>
  );
}
