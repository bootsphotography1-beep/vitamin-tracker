import type { View } from "../state/AppStateContext";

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
  { id: "diary", label: "Today", view: "diary" },
  { id: "nutrients", label: "Trends", view: "nutrients" },
  { id: "recommendations", label: "Mike", view: "recommendations" },
];

/** The separate floating "+" beside the pill. It opens the Log sheet and is
 *  not a destination. */
export const NAV_ADD_LABEL = "Add food";

/** The item with this id. */
export function navItem(id: NavItemId): NavItem | undefined {
  return NAV_ITEMS.find((item) => item.id === id);
}
