import { COSMETICS, type CosmeticId, type CosmeticSlot } from "./renderers/svg/accessories";
import { t } from "../../i18n";

/** Micronutrient groups that can earn. Macros do not: rewards are for micronutrients only (Fin, 2026-12-10). */
export type Group = "vitamins" | "minerals" | "electrolytes";
export const GROUPS: readonly Group[] = ["vitamins", "minerals", "electrolytes"];
export const GROUP_LABEL: Record<Group, string> = {
  get vitamins() { return t("Vitamins"); },
  get minerals() { return t("Minerals"); },
  get electrolytes() { return t("Electrolytes"); },
};

/** What a fixed ladder awards. No randomness, no currency. Everything is free; a plan never changes it. */
export type Track = "logging" | "goal" | "first-full";
export interface CosmeticAward { track: Track; at: number; id: CosmeticId }
export const COSMETIC_LADDER: readonly CosmeticAward[] = [
  { track: "logging", at: 3, id: "bandana" },
  { track: "logging", at: 7, id: "beanie" },
  { track: "logging", at: 14, id: "round-glasses" },
  { track: "logging", at: 30, id: "medal" },
  { track: "logging", at: 60, id: "watering-can" },
  { track: "logging", at: 100, id: "party-hat" },
  { track: "goal", at: 1, id: "headband" },
  { track: "goal", at: 5, id: "scarf" },
  { track: "goal", at: 10, id: "pom-poms" },
  { track: "goal", at: 25, id: "shades" },
  { track: "goal", at: 50, id: "flag" },
  { track: "goal", at: 100, id: "sun-hat" },
  { track: "first-full", at: 1, id: "laurel" },
];

export type TrickId = "spin" | "juggle" | "backflip";
export const TRICK_LADDER: readonly { at: number; id: TrickId; name: string }[] = [
  { at: 3, id: "spin", get name() { return t("Spin"); } },
  { at: 15, id: "juggle", get name() { return t("Juggle"); } },
  { at: 40, id: "backflip", get name() { return t("Backflip"); } },
];

/** Sticker milestones: completions per group (1st, 7th, 30th, 100th) and full days (1, 5, 10, 25, 50, 100). 3 x 4 + 6 = 18. */
export const GROUP_STICKER_AT = [1, 7, 30, 100] as const;
export const FULL_STICKER_AT = [1, 5, 10, 25, 50, 100] as const;
export const STICKER_TOTAL = GROUPS.length * GROUP_STICKER_AT.length + FULL_STICKER_AT.length;

export type StickerGroup = Group | "full";
export const stickerId = (group: StickerGroup, tier: number) => `${group}:${tier}`;

export function allStickerIds(): string[] {
  const ids: string[] = [];
  GROUPS.forEach((g) => GROUP_STICKER_AT.forEach((_, i) => ids.push(stickerId(g, i + 1))));
  FULL_STICKER_AT.forEach((_, i) => ids.push(stickerId("full", i + 1)));
  return ids;
}

export function cosmeticName(id: string): string {
  return COSMETICS.find((c) => c.id === id)?.name ?? id;
}
export function cosmeticSlot(id: string): CosmeticSlot | null {
  return COSMETICS.find((c) => c.id === id)?.slot ?? null;
}
export function ladderHint(award: CosmeticAward): string {
  if (award.track === "logging") return t("Earned by {at} days logged", { at: award.at });
  if (award.track === "goal") return award.at === 1 ? t("Earned on your first goal day") : t("Earned by {at} goal days", { at: award.at });
  return t("Earned on your first full day");
}
