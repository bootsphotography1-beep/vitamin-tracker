import { describe, expect, it } from "vitest";
import { dockSwipeFrame, planDockSwipe } from "../src/components/motion/dockSwipeFollow";

describe("stacked dock tabs", () => {
  const tabs = [36, 63, 24].map((labelWidth, index) => ({
    left: index * 84, width: 84, iconLeft: index * 84 + 30,
    labelLeft: index * 84 + (84 - labelWidth) / 2, labelWidth,
  }));

  it.each(["next", "previous"] as const)("moves only the capsule toward the %s tab", direction => {
    const plan = planDockSwipe(tabs, 1, direction, { left: 86, right: 166 })!;
    const sign = direction === "next" ? 1 : -1;
    for (const q of [0, 0.25, 0.5, 0.75, 1]) {
      expect(dockSwipeFrame(plan, q)).toMatchObject({
        iconTx: [0, 0, 0], labelTx: [0, 0, 0],
        pillDl: sign * 84 * q, pillDr: sign * 84 * q,
        outLabel: 1, inLabel: 1,
      });
    }
  });
});
