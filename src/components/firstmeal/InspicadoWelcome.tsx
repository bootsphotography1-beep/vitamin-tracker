import { FOOD_ART } from "../../lib/foodIconArt";
import { buddyById } from "../v7/buddies";
import glintOrange from "../../assets/onboarding/glint-orange.svg";
import glintGreen from "../../assets/onboarding/glint-green.svg";
import glintBlue from "../../assets/onboarding/glint-blue.svg";
import "../../styles/v7/v7.css";
import "../../styles/onboarding-inspicado.css";
import { useReducedMotion } from "../motion/useReducedMotion";
import type { FirstMealWelcomeProps } from "./FirstMealWelcome";
import { useVeilFirstPaint } from "./useVeilFirstPaint";

const foods = ["avocado", "berries-red", "banana", "egg", "berries-blue"] as const;

/** The splash and the fast shell both look for this layout before handing off. */
export function InspicadoWelcome({ onGetStarted, onSignIn, settled, handoff }: FirstMealWelcomeProps) {
  const reduced = useReducedMotion();
  useVeilFirstPaint(handoff);
  const mike = buddyById("sprig")!;
  return (
    <div className="ob-insp" data-testid="fm-welcome" data-layout="inspicado"
      data-motion={reduced ? "still" : "animated"} data-fm-settled={settled}
      data-from-splash={handoff?.fromSplash || undefined}>
      <div className="ob-insp-scroll">
        <div className="ob-insp-board" aria-hidden="true">
          <div className="ob-insp-halo" />
          <div className="ob-insp-sprig">
            <img className="v7-art-light" src={mike.light} alt="" />
            <img className="v7-art-dark" src={mike.dark} alt="" />
          </div>
          {foods.map((food, i) => (
            <span className="ob-insp-food" key={food} data-food-icon={food}>
              <img src={FOOD_ART[food]} alt="" style={{ animationDelay: `-${i * 0.83}s` }} />
            </span>
          ))}
          <img className="ob-star ob-star-sun" src={glintOrange} alt="" />
          <img className="ob-star ob-star-leaf" src={glintGreen} alt="" />
          <img className="ob-star ob-star-sky" src={glintBlue} alt="" />
        </div>
        <h1 className="ob-insp-headline">Welcome to Mike</h1>
        <p className="ob-insp-body">Log your first meal and see how it adds up across 28 vitamins and minerals.</p>
        <div className="ob-insp-actions">
          <button type="button" className="ob-insp-cta" data-testid="fm-get-started" data-onb-cta onClick={onGetStarted}>
            Next
          </button>
          <button type="button" className="ob-insp-link" data-testid="fm-welcome-signin" onClick={onSignIn}>
            Already have an account? <strong>Sign in</strong>
          </button>
        </div>
      </div>
    </div>
  );
}
