/** Snapshot the outgoing step without keeping a second live form in the DOM. */
export function transitionOnboarding(
  direction: "forward" | "back",
  update: () => void,
  scope: "journey" | "setup" | "food" = "journey",
): void {
  // Do NOT use document.startViewTransition here: it snapshots the outgoing
  // step and re-plays the entrance animation after the transition finishes,
  // causing a visible snap-back. Invoke update synchronously so React's keyed
  // .fm-step-host plays a single clean CSS GPU-composited entrance animation.
  void direction;
  void scope;
  update();
}