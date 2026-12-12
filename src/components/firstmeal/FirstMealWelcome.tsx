import { useEffect, type CSSProperties, type Ref } from "react";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { useBuddyPrefs } from "../../state/buddyStore";
import { BuddyAvatar } from "../v7/BuddyAvatar";
import { buddyById } from "../v7/buddies";
import { MikePillMark } from "../v7/MikePillMark";
import "../../styles/v7/intro.css";
import {
  HEADLINE_IN_MS,
  FAMILY_LIGHT_TIMES,
  SPLASH_LANDED_EVENT,
  useWelcomeReveal,
  WELCOME_ENTRANCE_STYLE,
  WelcomeNutrientRing,
  type WelcomeHandoffState,
} from "./WelcomeNutrientRing";
import "../../styles/onboarding-motion.css";
import "../../styles/onboarding-v3-shell.css";
import { haptic } from "../../lib/haptics";
import { familyColor, type NutrientFamily } from "../../lib/nutrientFamilies";
import { FoodGlyph, type FoodGlyphName } from "./foodGlyphs";

/** Four of Mike's own food drawings fly into the ring while it lights: food
 *  is what fills the ring. Each lands in the centre at `landAt` (ms into the
 *  reveal) from a point off to one side of the ring, and lands with a tick. */
const FEED: readonly { glyph: FoodGlyphName; family: NutrientFamily; landAt: number; x: number; y: number; turn: number }[] = [
  { glyph: "banana", family: "sun", landAt: 640, x: 51, y: -46, turn: 18 },
  { glyph: "egg", family: "berry", landAt: 1040, x: -51, y: 45, turn: -14 },
  { glyph: "avocado", family: "leaf", landAt: 1440, x: 51, y: 42, turn: 14 },
  { glyph: "strawberry", family: "coral", landAt: 1840, x: -51, y: -42, turn: -22 },
];
/** How long one food takes to fly in. */
const FEED_FLIGHT_MS = 620;

export type { WelcomeHandoffState };

export interface FirstMealWelcomeProps {
  /** Leave the walkthrough (replays opened from You can close back to You). */
  onExit: () => void;
  /** Begin the guided setup: Make it yours → Foods to leave out → first meal. */
  onGetStarted: () => void;
  /** Returning user: open sign-in directly. */
  onSignIn: () => void;
  onStartMeal: () => void;
  onPersonalize: () => void;
  personalizeRef: Ref<HTMLButtonElement>;
  settled: boolean;
  /** True when the tour was opened from You (a replay) rather than the true
   *  first launch. Replays keep their close/meal/personalize actions. */
  fromYou: boolean;
  profileSaved: boolean;
  /** The reveal's timeline, shared across fast-shell → full-app hydration so
   *  the sweep neither restarts nor plays twice. */
  handoff?: WelcomeHandoffState;
  /** True when the user arrived via V7Intro (its last step hands off to this
   *  screen), so shared CTA chrome stays visible without re-running the
   *  actions blur-in. */
  fromIntro?: boolean;
}

/** First-launch welcome: the Today score ring, drawn flat, lights up the 28
 *  vitamins and minerals one at a time (see WelcomeNutrientRing), then the
 *  headline blurs in. The buttons are real and live from the first frame.
 *  Tapping the ring replays the reveal. */
export function FirstMealWelcome({
  onExit,
  onGetStarted,
  onSignIn,
  onStartMeal,
  onPersonalize,
  personalizeRef,
  settled,
  fromYou,
  profileSaved,
  handoff,
  fromIntro,
}: FirstMealWelcomeProps) {
  const reduced = useReducedMotion();
  const buddy = buddyById(useBuddyPrefs().buddy);
  const reveal = useWelcomeReveal(reduced, settled, handoff);

  // The held first frame and Reduce Motion stay silent.
  useEffect(() => {
    if (reveal.mode !== "playing" || reveal.held) return;
    const timers: number[] = [];
    for (const lightAt of FAMILY_LIGHT_TIMES.values()) {
      const wait = lightAt - reveal.elapsed;
      if (wait >= 0) timers.push(window.setTimeout(() => haptic("selection"), wait));
    }
    // A light tap as the headline lands, to close the reveal.
    const headlineAt = HEADLINE_IN_MS - reveal.elapsed;
    if (headlineAt >= 0) timers.push(window.setTimeout(() => haptic("light"), headlineAt));
    return () => timers.forEach((id) => window.clearTimeout(id));
    // Re-armed by a replay (`run`) or when the veil lifts (`held`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal.mode, reveal.held, reveal.run]);

  // Notify native iOS launch veil immediately once the Welcome DOM paints.
  // On a first native launch the cold-start splash is up over this Welcome and
  // it is the splash that tells the veil it has painted (the veil must not lift
  // before there is something under it), so this waits for the splash to land.
  useEffect(() => {
    let raf = 0;
    const notify = () => {
      try {
        const webkit = (window as unknown as {
          webkit?: { messageHandlers?: { mikeFirstPaint?: { postMessage: (v: unknown) => void } } };
        }).webkit;
        webkit?.messageHandlers?.mikeFirstPaint?.postMessage(null);
      } catch {
        // Non-iOS web runtime
      }
    };
    const schedule = () => {
      if (typeof requestAnimationFrame === "function") raf = requestAnimationFrame(notify);
      else notify();
    };
    if (handoff?.holdForSplash) {
      window.addEventListener(SPLASH_LANDED_EVENT, schedule);
      return () => {
        window.removeEventListener(SPLASH_LANDED_EVENT, schedule);
        if (raf) cancelAnimationFrame(raf);
      };
    }
    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
    // Once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="lf-welcome"
      data-testid="fm-welcome"
      data-motion={reduced ? "still" : "animated"}
      data-fm-settled={settled ? "true" : "false"}
      data-arrival={reveal.arriving ? "playing" : "done"}
      data-held={reveal.held ? "true" : undefined}
      data-from-splash={handoff?.fromSplash ? "true" : undefined}
      data-from-intro={fromIntro ? "true" : undefined}
      style={{ ...WELCOME_ENTRANCE_STYLE, "--wnr-arrival-elapsed": `${Math.round(reveal.arrivalElapsed)}ms` } as CSSProperties}
    >
      {!fromYou ? (
        <div className="v7 v7-intro-top lf-onb-header" data-onb-header>
          {buddy ? (
            <span className="v7-buddy-chip">
              <BuddyAvatar buddy={buddy.id} size={36} />
              <span className="v7-buddy-chip-name">{buddy.name}</span>
            </span>
          ) : (
            <span className="v7-mike-mark">
              <span className="v7-mike-mark-tile"><MikePillMark size={22} /></span>
              <span className="v7-mike-mark-name">Mike</span>
            </span>
          )}
          <OnboardingProgress chapter={1} fill={1} className="v7-intro-progress" />
        </div>
      ) : null}
      {fromYou ? (
        <button
          type="button"
          className="lf-replay-close"
          data-testid="fm-welcome-close"
          aria-label="Close"
          onClick={onExit}
        >
          <Icon name="close" size={20} />
        </button>
      ) : null}

      <div className="lf-stage" data-testid="lf-stage">
        <div className="lf-ring-anchor">
          <WelcomeNutrientRing reveal={reveal} reduced={reduced} />
          {!fromYou ? (
            <div
              className="lf-feed"
              aria-hidden="true"
              data-reveal={reveal.mode}
              style={{ "--feed-elapsed": `${Math.round(reveal.elapsed)}ms` } as CSSProperties}
              key={reveal.run}
            >
              {FEED.map((food) => (
                <span
                  key={food.glyph}
                  className="lf-feed-food"
                  style={{
                    "--feed-x": food.x / 100,
                    "--feed-y": food.y / 100,
                    "--feed-color": familyColor(food.family),
                    "--feed-turn": `${food.turn}deg`,
                    "--feed-at": `${food.landAt - FEED_FLIGHT_MS}ms`,
                    "--feed-ms": `${FEED_FLIGHT_MS}ms`,
                  } as CSSProperties}
                >
                  <FoodGlyph glyph={food.glyph} size={36} />
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <footer className="lf-footer">
        <h1 className="lf-headline">Mike tracks all 28 vitamins and minerals.</h1>

        {profileSaved ? <p className="lf-saved-note" role="status">Nutrition profile saved.</p> : null}

        <div className="lf-actions">
          {fromYou ? (
            <>
              <button
                type="button"
                className="lf-cta-primary"
                data-testid="fm-log-a-meal"
                onClick={onStartMeal}
              >
                Log a meal
              </button>
              <button
                ref={personalizeRef}
                type="button"
                className="lf-cta-secondary lf-cta-quiet-card fm-personalize"
                data-testid="fm-personalize-nutrition"
                onClick={onPersonalize}
              >
                Personalize nutrition
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="lf-cta-primary"
                data-testid="fm-get-started"
                data-onb-cta
                onClick={onGetStarted}
              >
                Get started
              </button>
              <button
                type="button"
                className="lf-cta-secondary fm-welcome-signin"
                data-testid="fm-welcome-signin"
                onClick={onSignIn}
              >
                Already have an account? Sign in
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
