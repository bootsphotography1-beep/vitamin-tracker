import { startTransition } from "react";

/** Keep the current step visible while the next step's code loads. */
export function transitionOnboarding(
  direction: "forward" | "back",
  update: () => void,
  scope: "journey" | "setup" | "food" = "journey",
): void {
  void direction;
  if (scope === "journey") startTransition(update);
  else update();
}
