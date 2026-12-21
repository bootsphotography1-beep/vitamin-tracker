import { t } from "../../../../i18n";

/** The 13 earned cosmetics and the sticker badge, drawn once on a 40 x 40 grid (shared by the app and the Figma page). */
export type CosmeticSlot = "head" | "face" | "neck" | "hand";
export type CosmeticId =
  | "headband" | "sun-hat" | "beanie" | "party-hat" | "laurel"
  | "round-glasses" | "shades"
  | "bandana" | "scarf" | "medal"
  | "pom-poms" | "flag" | "watering-can";

export interface CosmeticDef { id: CosmeticId; slot: CosmeticSlot; name: string }

export const COSMETICS: readonly CosmeticDef[] = [
  { id: "headband", slot: "head", get name() { return t("Headband"); } },
  { id: "sun-hat", slot: "head", get name() { return t("Sun hat"); } },
  { id: "beanie", slot: "head", get name() { return t("Beanie"); } },
  { id: "party-hat", slot: "head", get name() { return t("Party hat"); } },
  { id: "laurel", slot: "head", get name() { return t("Laurel"); } },
  { id: "round-glasses", slot: "face", get name() { return t("Round glasses"); } },
  { id: "shades", slot: "face", get name() { return t("Shades"); } },
  { id: "bandana", slot: "neck", get name() { return t("Bandana"); } },
  { id: "scarf", slot: "neck", get name() { return t("Scarf"); } },
  { id: "medal", slot: "neck", get name() { return t("Medal"); } },
  { id: "pom-poms", slot: "hand", get name() { return t("Pom-poms"); } },
  { id: "flag", slot: "hand", get name() { return t("Flag"); } },
  { id: "watering-can", slot: "hand", get name() { return t("Watering can"); } },
];

const RED = "#E5483B", BLUE = "#4DA3FF", GOLD = "#FFB020", GREEN = "#34D399", INK = "#1A1A1A", WHITE = "#FFFFFF", CREAM = "#F2D9A0", GREY = "#8A8A8A", PURPLE = "#A78BFA";

/** Inner markup on the 40 x 40 grid. */
function inner(id: CosmeticId): string {
  switch (id) {
    case "headband":
      return `<path d="M4 24C10 14 30 14 36 24" stroke="${RED}" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M13 17.5L15 22M20 16.5V21.5M27 17.5L25 22" stroke="${WHITE}" stroke-width="1.8" stroke-linecap="round"/>`;
    case "sun-hat":
      return `<ellipse cx="20" cy="26" rx="18" ry="5" fill="${CREAM}"/><path d="M9 25C9 12 31 12 31 25Z" fill="${CREAM}"/><path d="M9.5 23.5C15 25.5 25 25.5 30.5 23.5V21C25 23 15 23 9.5 21Z" fill="${RED}"/>`;
    case "beanie":
      return `<path d="M5 27C5 11 35 11 35 27Z" fill="${BLUE}"/><rect x="4" y="25" width="32" height="6" rx="3" fill="#2F7FD6"/><circle cx="20" cy="10" r="4" fill="${WHITE}"/>`;
    case "party-hat":
      return `<path d="M20 4L31 32H9Z" fill="${PURPLE}"/><path d="M14.5 20L25.5 20M12 26.5L28 26.5" stroke="${GOLD}" stroke-width="2.6" stroke-linecap="round"/><circle cx="20" cy="4.5" r="3" fill="${GOLD}"/>`;
    case "laurel":
      return `<path d="M6 30C2 22 4 14 10 9M34 30C38 22 36 14 30 9" stroke="${GREEN}" stroke-width="2" stroke-linecap="round" fill="none"/><path d="M5.5 26l-3-1.5M4.5 20.5l-3.5-.5M6.5 15l-3-2.5M8.5 10.5L6.5 7.5M34.5 26l3-1.5M35.5 20.5l3.5-.5M33.5 15l3-2.5M31.5 10.5l2-3" stroke="${GREEN}" stroke-width="3" stroke-linecap="round"/>`;
    case "round-glasses":
      return `<circle cx="11" cy="20" r="7" stroke="${INK}" stroke-width="2.4" fill="${WHITE}" fill-opacity="0.25"/><circle cx="29" cy="20" r="7" stroke="${INK}" stroke-width="2.4" fill="${WHITE}" fill-opacity="0.25"/><path d="M18 20H22" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`;
    case "shades":
      return `<rect x="3" y="14" width="15" height="11" rx="5" fill="${INK}"/><rect x="22" y="14" width="15" height="11" rx="5" fill="${INK}"/><path d="M18 18H22" stroke="${INK}" stroke-width="2.4"/><path d="M6.5 17.5L10 17.5" stroke="${WHITE}" stroke-opacity="0.5" stroke-width="1.6" stroke-linecap="round"/>`;
    case "bandana":
      return `<path d="M3 10H37L20 31Z" fill="${RED}"/><circle cx="12" cy="14" r="1.4" fill="${WHITE}"/><circle cx="20" cy="15" r="1.4" fill="${WHITE}"/><circle cx="28" cy="14" r="1.4" fill="${WHITE}"/><circle cx="20" cy="22" r="1.4" fill="${WHITE}"/>`;
    case "scarf":
      return `<rect x="3" y="9" width="34" height="8" rx="4" fill="${GREEN}"/><path d="M25 15H33V32H25Z" fill="#26A97B"/><path d="M27 32V35M30 32V35M33 32V35" stroke="#26A97B" stroke-width="1.6" stroke-linecap="round"/>`;
    case "medal":
      return `<path d="M12 4L20 18L28 4" stroke="${RED}" stroke-width="5" stroke-linejoin="round" fill="none"/><circle cx="20" cy="26" r="9" fill="${GOLD}"/><circle cx="20" cy="26" r="5.5" stroke="${WHITE}" stroke-opacity="0.7" stroke-width="1.6" fill="none"/>`;
    case "pom-poms":
      return `<circle cx="20" cy="20" r="11" fill="${GOLD}"/><path d="M12 16L16 20M20 10V15M28 16L24 20M11 24H16M24 24H29M16 30L18 26M24 30L22 26" stroke="#E09400" stroke-width="2" stroke-linecap="round"/><rect x="17.5" y="28" width="5" height="9" rx="2.5" fill="${GREY}"/>`;
    case "flag":
      return `<path d="M10 4V37" stroke="${GREY}" stroke-width="3" stroke-linecap="round"/><path d="M12 6H33L28 13L33 20H12Z" fill="${BLUE}"/>`;
    case "watering-can":
      return `<path d="M6 17H26V32C26 34 24.5 35 23 35H9C7.5 35 6 34 6 32Z" fill="${GREEN}"/><path d="M26 22L35 14" stroke="${GREEN}" stroke-width="3.4" stroke-linecap="round"/><path d="M6 20C0 20 0 28 6 28" stroke="${GREEN}" stroke-width="3" fill="none"/><path d="M11 17C11 8 21 8 21 17" stroke="#26A97B" stroke-width="2.6" fill="none"/><path d="M35 14L37 16M36.5 11.5L39 12.5" stroke="${BLUE}" stroke-width="1.6" stroke-linecap="round"/>`;
  }
}

/** The accessory's inner markup, for placing inside a buddy's SVG. */
export function accessoryMarkup(id: CosmeticId): string {
  return `<g id="accessory-${id}">${inner(id)}</g>`;
}

export function accessorySvg(id: CosmeticId, size = 40): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" overflow="visible"><g id="accessory-${id}">${inner(id)}</g></svg>`;
}

/** Placement on the 107.1 buddy grid: where the 40 x 40 art goes (x, y of its top-left) and its scale, per buddy. */
export const COSMETIC_PLACE: Record<"cap" | "sprig" | "ringo", Record<CosmeticSlot, { x: number; y: number; s: number }>> = {
  cap: { head: { x: 34, y: 2, s: 0.8 }, face: { x: 35, y: 35, s: 0.58 }, neck: { x: 40, y: 58, s: 0.55 }, hand: { x: 85, y: 18, s: 0.62 } },
  sprig: { head: { x: 36, y: 8, s: 0.75 }, face: { x: 31, y: 51, s: 0.56 }, neck: { x: 36, y: 76, s: 0.58 }, hand: { x: 78, y: 20, s: 0.62 } },
  ringo: { head: { x: 34, y: 0, s: 0.8 }, face: { x: 29, y: 43, s: 0.53 }, neck: { x: 38, y: 72, s: 0.55 }, hand: { x: 82, y: 14, s: 0.6 } },
};

export type StickerGroup = "vitamins" | "minerals" | "electrolytes" | "macros" | "full";

const GROUP_FILL: Record<StickerGroup, string> = { vitamins: "#FFB020", minerals: "#4DA3FF", electrolytes: "#34D399", macros: "#8A8A8A", full: "#FFB020" };

/** A flat badge in the group colour. `tier` 1 to 6 sets how many notches ring it. */
export function stickerSvg(group: StickerGroup, tier: number, size = 56, locked = false): string {
  const fill = locked ? "#8A8A8A" : GROUP_FILL[group];
  const op = locked ? 0.25 : 1;
  const notches = Array.from({ length: Math.min(6, Math.max(1, tier)) }, (_, i) => {
    const a = (i / Math.min(6, Math.max(1, tier))) * Math.PI * 2 - Math.PI / 2;
    return `<circle cx="${(28 + Math.cos(a) * 21).toFixed(1)}" cy="${(28 + Math.sin(a) * 21).toFixed(1)}" r="2.2" fill="#FFFFFF" fill-opacity="${locked ? 0.4 : 0.9}"/>`;
  }).join("");
  const glyph = group === "full"
    ? `<path d="M19 28.5L25.5 35L37.5 21" stroke="#FFFFFF" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<circle cx="28" cy="28" r="9" stroke="#FFFFFF" stroke-width="4.2" fill="none"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 56 56" fill="none"><g id="sticker-${group}-${tier}"><circle cx="28" cy="28" r="26" fill="${fill}" fill-opacity="${op}"/>${locked ? "" : glyph}${notches}</g></svg>`;
}
