import type { RigBuddy, RigTheme } from "./svg/rigSvg";
import type { CosmeticSlot } from "./svg/accessories";

/**
 * The seam between the controller (where the buddy is, what it does) and the art layer (how its body moves).
 * v1 draws layered SVG with the Web Animations API. A Rive renderer can replace it later without touching the controller.
 */
export type Locomotion = "idle" | "walk" | "hop" | "sit" | "peek" | "held" | "sleep";
export type Reaction = "tap" | "giggle" | "dizzy" | "nod" | "cheer" | "bloom" | "sweep" | "wave" | "yawn" | "trick" | "glance";

export interface ReactionOptions {
  moment?: "group" | "full";
  color?: string;
  trick?: "spin" | "juggle" | "backflip";
  wake?: boolean;
  stretch?: boolean;
}

export interface BuddyRenderer {
  setBuddy(id: RigBuddy, theme: RigTheme): void;
  setLocomotion(kind: Locomotion, speed?: number): void;
  setFacing(dir: -1 | 1): void;
  /** -1..1 on each axis. */
  look(x: number, y: number): void;
  play(reaction: Reaction, options?: ReactionOptions): Promise<void>;
  setSleep(deep: boolean): void;
  setQuiet(on: boolean): void;
  setPaused(on: boolean): void;
  land(): void;
  setSettled(on: boolean): void;
  equip(slots: Partial<Record<CosmeticSlot, string>>): void;
  setReducedMotion(on: boolean): void;
  destroy(): void;
}
