import type { RigBuddy, RigTheme } from "./svg/rigSvg";
import type { CosmeticSlot } from "./svg/accessories";

/**
 * The seam between the controller (what the buddy feels, and when) and the art layer (how its face changes).
 * v1 draws the face as layered SVG and animates only transform and opacity with the Web Animations API.
 * The face is anchored in Today's scroll content, so nothing here ever moves the buddy. A Rive renderer can
 * replace it later without touching the controller.
 */
export type Reaction = "tap" | "giggle" | "dizzy" | "nod" | "cheer" | "bloom" | "sweep" | "wave" | "yawn" | "trick" | "glance";
export type SleepMode = "off" | "drowse" | "deep";

export interface ReactionOptions {
  moment?: "group" | "full";
  color?: string;
  trick?: "spin" | "juggle" | "backflip";
  wake?: boolean;
  stretch?: boolean;
}

export interface BuddyRenderer {
  setBuddy(id: RigBuddy, theme: RigTheme): void;
  /** -1..1 on each axis: where the pupils drift. */
  look(x: number, y: number): void;
  /** An expression swap with a small scale pulse on the face. Resolves when the face is back at rest. */
  play(reaction: Reaction, options?: ReactionOptions): Promise<void>;
  setSleep(mode: SleepMode): void;
  setQuiet(on: boolean): void;
  setPaused(on: boolean): void;
  setSettled(on: boolean): void;
  equip(slots: Partial<Record<CosmeticSlot, string>>): void;
  /** Reduce Motion: reactions become a static expression swap, with no scale and no travel. */
  setReducedMotion(on: boolean): void;
  destroy(): void;
}
