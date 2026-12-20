import { useLayoutEffect, useRef, type ReactNode } from "react";
import { usePresence } from "./usePresence";
import "./inlineReveal.css";

/** Keep the final frame while collapsing, but immediately retire its controls. */
export function InlineReveal({ children }: { children: ReactNode }) {
  const open = !!children;
  const { mounted, panelRef, phase } = usePresence(open);
  const previous = useRef<ReactNode>(null);
  useLayoutEffect(() => {
    if (open || !mounted) previous.current = children;
  }, [children, open, mounted]);
  if (!mounted) return null;
  return <div className="mike-inline-reveal" ref={panelRef} data-state={phase}
    aria-hidden={!open} {...(!open ? { inert: "" } : {})}>
    <div>{open ? children : previous.current}</div>
  </div>;
}
