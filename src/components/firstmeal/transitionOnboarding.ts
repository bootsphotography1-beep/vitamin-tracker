import { flushSync } from "react-dom";

/** Snapshot the outgoing step without keeping a second live form in the DOM. */
export function transitionOnboarding(
  direction: "forward" | "back",
  update: () => void,
  scope: "journey" | "setup" | "food" = "journey",
): void {
  const root = document.documentElement;
  if (!document.startViewTransition || root.dataset.mikeJourney
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    update();
    return;
  }

  root.dataset.mikeJourney = scope;
  root.dataset.mikeDirection = direction;
  const transition = document.startViewTransition(() => flushSync(update));
  const clear = () => {
    delete root.dataset.mikeJourney;
    delete root.dataset.mikeDirection;
  };
  void transition.finished.then(clear, clear);
}
