import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "../styles/bottom-stack.css";

const HOST_ID = "bottom-stack";

/** The one fixed host at the bottom of the window for floating notices (rendered once, by SyncProvider, so it
 *  wraps the whole app). Anything that floats there (the web save confirmation, the stopped-sync notice) is
 *  portalled into it, so the host stacks them with a fixed gap and they can never overlap. A child's CSS `order`
 *  places it: the lowest order sits lowest. */
export function BottomStackHost() {
  return <div id={HOST_ID} className="bottom-stack" />;
}

/** Renders `children` into the shared bottom stack; React context still flows through the portal. Where no stack
 *  is mounted (a component rendered on its own), it renders in place. */
export function BottomStackPortal({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null | undefined>(undefined);
  useLayoutEffect(() => setHost(document.getElementById(HOST_ID)), []);
  if (host === undefined) return null;
  return host ? createPortal(children, host) : <>{children}</>;
}
