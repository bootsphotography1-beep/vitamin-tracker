import { act } from "react";

/** Menus and popovers stay mounted through their exit (src/components/motion/usePresence.ts) and unmount on the
 *  closing element's own transitionend. happy-dom runs no CSS transitions, so a test that checks a menu is gone
 *  finishes the exits first, the way the browser would. */
export function finishExits(root: ParentNode = document): void {
  act(() => {
    root.querySelectorAll('[data-state="closing"]').forEach((el) => {
      const end = new Event("transitionend", { bubbles: true });
      Object.defineProperty(end, "propertyName", { value: "opacity" });
      el.dispatchEvent(end);
    });
  });
}
