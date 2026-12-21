import type { View } from "../state/AppStateContext";
import { msg, t } from "../i18n";

export type NavItemId = "diary" | "nutrients" | "recommendations";

export interface NavItem {
  id: NavItemId;
  /** Visible label under the icon. */
  label: string;
  /** The page this item opens. */
  view: View;
}

/** The floating glass pill: three destinations. The "You" page is reached
 *  from the avatar in the Today header, not from the bar. */
export const NAV_ITEMS: NavItem[] = [
  { id: "diary", get label() { return t("Today"); }, view: "diary" },
  { id: "nutrients", get label() { return t("Trends"); }, view: "nutrients" },
  { id: "recommendations", get label() { return t("Train"); }, view: "recommendations" },
];

/** The separate floating "+" beside the pill. It opens food search and is
 *  not a destination. */
export const NAV_ADD_LABEL = msg("Add food");

/** The item with this id. */
export function navItem(id: NavItemId): NavItem | undefined {
  return NAV_ITEMS.find((item) => item.id === id);
}
