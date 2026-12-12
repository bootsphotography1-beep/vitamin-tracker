import { getBuddyPrefs, type BuddyId } from "../state/buddyStore";
import { getLedger } from "../components/mascot/rewardLedger";

/**
 * Who stands in the launch ring. The native launch frame is always the original M (iOS draws the storyboard before any app
 * code runs and cannot read localStorage), so this only decides what the WEB splash swaps to under the veil dissolve.
 *
 *   returning user with a buddy, buddy shown  ->  that buddy
 *   no buddy picked yet (first launch)        ->  "mark", the original M
 *   buddy turned off in Settings              ->  "mark", and no flight to the header perch
 */
export type SplashFigure = "mark" | BuddyId;

export interface SplashFigureInput {
  buddy: BuddyId | null;
  introDone: boolean;
  /** Settings, Buddy: "Show buddy on Today". */
  showBuddy: boolean;
}

export function pickSplashFigure(input: SplashFigureInput): SplashFigure {
  if (!input.buddy || !input.introDone || !input.showBuddy) return "mark";
  return input.buddy;
}

/** Read synchronously from the device-only stores so the first web frame is right. */
export function readSplashFigure(): SplashFigure {
  try {
    const prefs = getBuddyPrefs();
    return pickSplashFigure({ buddy: prefs.buddy, introDone: prefs.introDone, showBuddy: getLedger().settings.show });
  } catch {
    return "mark";
  }
}

/** True when the buddy should fly to the header perch at the end of the splash. */
export function splashFliesToPerch(figure: SplashFigure): boolean {
  return figure !== "mark";
}
