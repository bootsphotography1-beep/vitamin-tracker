import type { View } from "../state/AppStateContext";

export type NavItemId = "diary" | "nutrients" | "add" | "eat" | "you";

export interface NavItem {
  id: NavItemId;
  /** Visible label under the icon. */
  label: string;
  /** CSS class that binds the exact v4 export as a mask. */
  iconClass: string;
  /** The page this item opens. "add" is an action, not a page. */
  view: View | null;
}

/** The v4 dock order: Diary, Nutrients, Add food, Eat better, You. */
export const NAV_ITEMS: NavItem[] = [
  { id: "diary", label: "Diary", iconClass: "nav-icon-diary", view: "diary" },
  { id: "nutrients", label: "Nutrients", iconClass: "nav-icon-nutrients", view: "nutrients" },
  { id: "add", label: "Add food", iconClass: "", view: null },
  { id: "eat", label: "Eat better", iconClass: "nav-icon-eat", view: "recommendations" },
  { id: "you", label: "You", iconClass: "nav-icon-you", view: "preferences" },
];

/** The centre action. It is NOT a destination: a scrub across it keeps the
 *  last real tab selected and never opens search. Only a deliberate tap
 *  opens it. */
export const NAV_ACTION_ID: NavItemId = "add";

/** The item with this id. */
export function navItem(id: NavItemId): NavItem | undefined {
  return NAV_ITEMS.find((item) => item.id === id);
}

/** Is this the centre action? */
export function isNavAction(item: NavItem): boolean {
  return item.id === NAV_ACTION_ID;
}
