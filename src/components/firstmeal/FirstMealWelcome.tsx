import { useEffect, type CSSProperties, type Ref } from "react";
import { useReducedMotion } from "../motion/useReducedMotion";
import { FieldIcon } from "../ui/FieldIcon";
import {
  useWelcomeReveal,
  WELCOME_ENTRANCE_STYLE,
  WelcomeNutrientRing,
  type WelcomeHandoffState,
} from "./WelcomeNutrientRing";
import "../../styles/onboarding-motion.css";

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
}: FirstMealWelcomeProps) {
  const reduced = useReducedMotion();
  const reveal = useWelcomeReveal(reduced, settled, handoff);

  // Notify native iOS launch veil immediately once the Welcome DOM paints.
  useEffect(() => {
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
    if (typeof requestAnimationFrame === "function") {
      const raf = requestAnimationFrame(notify);
      return () => cancelAnimationFrame(raf);
    }
    notify();
    return undefined;
  }, []);

  return (
    <div
      className="lf-welcome"
      data-testid="fm-welcome"
      data-motion={reduced ? "still" : "animated"}
      data-fm-settled={settled ? "true" : "false"}
      data-arrival={reveal.arriving ? "playing" : "done"}
      data-held={reveal.held ? "true" : undefined}
      style={{ ...WELCOME_ENTRANCE_STYLE, "--wnr-arrival-elapsed": `${Math.round(reveal.arrivalElapsed)}ms` } as CSSProperties}
    >
      {fromYou ? (
        <button
          type="button"
          className="lf-replay-close"
          data-testid="fm-welcome-close"
          aria-label="Close"
          onClick={onExit}
        >
          <FieldIcon name="close" size={18} />
        </button>
      ) : null}

      <div className="lf-stage" data-testid="lf-stage">
        <WelcomeNutrientRing reveal={reveal} reduced={reduced} />
      </div>

      <footer className="lf-footer">
        <h1 className="lf-headline">Every vitamin and mineral, measured.</h1>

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
