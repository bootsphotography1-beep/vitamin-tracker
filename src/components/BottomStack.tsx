import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import "../styles/bottom-stack.css";

const HOST_ID = "bottom-stack";

/** The one fixed host at the bottom of the window for floating notices. Anything that floats there
 *  (the web save confirmation, the stopped-sync notice) is portalled into it, so the host stacks
 *  them with a fixed gap and they can never overlap. Lowest in the stack = lowest `--stack-order`. */
function bottomStackHost(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = HOST_ID;
    host.className = "bottom-stack";
    document.body.appendChild(host);
  }
  return host;
}

/** Renders `children` into the shared bottom stack. React context still flows through the portal. */
export function BottomStackPortal({ children }: { children: ReactNode }) {
  const host = bottomStackHost();
  return host ? createPortal(children, host) : null;
}
