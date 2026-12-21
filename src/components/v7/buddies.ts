import type { BuddyId } from "../../state/buddyStore";
import capLight from "../../assets/v7/buddies/cap-light.svg";
import capDark from "../../assets/v7/buddies/cap-dark.svg";
import sprigLight from "../../assets/v7/buddies/sprig-light.svg";
import sprigDark from "../../assets/v7/buddies/sprig-dark.svg";
import ringoLight from "../../assets/v7/buddies/ringo-light.svg";
import ringoDark from "../../assets/v7/buddies/ringo-dark.svg";
import { t } from "../../i18n";

export interface BuddyDef {
  id: BuddyId;
  name: string;
  blurb: string;
  light: string;
  dark: string;
}

export const BUDDIES: readonly BuddyDef[] = [
  { id: "cap", name: "Cap", get blurb() { return t("Upbeat and encouraging. Cheers every win."); }, light: capLight, dark: capDark },
  { id: "sprig", name: "Sprig", get blurb() { return t("Gentle and calm. Grows with you."); }, light: sprigLight, dark: sprigDark },
  { id: "ringo", name: "Ringo", get blurb() { return t("Focused and precise. Fills in as you go."); }, light: ringoLight, dark: ringoDark },
];

export function buddyById(id: BuddyId | null | undefined): BuddyDef | null {
  return BUDDIES.find((b) => b.id === id) ?? null;
}
