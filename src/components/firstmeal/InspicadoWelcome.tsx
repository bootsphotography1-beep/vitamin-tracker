import type { CSSProperties } from "react";
import { FoodTile } from "../v7/FoodTile";
import { buddyById } from "../v7/buddies";
import orbitLight from "../../assets/onboarding/orbit-light.svg";
import orbitDark from "../../assets/onboarding/orbit-dark.svg";
import glintOrange from "../../assets/onboarding/glint-orange.svg";
import glintGreen from "../../assets/onboarding/glint-green.svg";
import glintBlue from "../../assets/onboarding/glint-blue.svg";
import "../../styles/v7/v7.css";
import "../../styles/onboarding-inspicado.css";
import { useReducedMotion } from "../motion/useReducedMotion";
import type { FirstMealWelcomeProps } from "./FirstMealWelcome";
import { useVeilFirstPaint } from "./useVeilFirstPaint";
import {
  WELCOME_EXAMPLE_INGREDIENTS,
  WELCOME_EXAMPLE_TOTALS,
  welcomeExampleEnergyShares,
  welcomeExampleSummary,
} from "./welcomeExample";

/** The orbit illustration is drawn on a 354 x 190 pt board (Figma 289:5515 / 289:5704). Every part is placed in percent of it,
 *  so the picture scales down on narrow phones and never exceeds 354 pt. */
const BOARD_W = 354;
const BOARD_H = 190;
const at = (x: number, y: number, size: number): CSSProperties => ({
  left: `${(x / BOARD_W) * 100}%`,
  top: `${(y / BOARD_H) * 100}%`,
  width: `${(size / BOARD_W) * 100}%`,
});

const TILES: readonly { ingredient: number; x: number; y: number; size: number }[] = [
  { ingredient: 0, x: 0, y: 58, size: 70 },
  { ingredient: 1, x: 275, y: 25, size: 78 },
  { ingredient: 2, x: 59, y: 122, size: 66 },
];

const MACROS = [
  { key: "protein", label: "Protein", grams: WELCOME_EXAMPLE_TOTALS.protein },
  { key: "carbs", label: "Carbs", grams: WELCOME_EXAMPLE_TOTALS.carbs },
  { key: "fat", label: "Fat", grams: WELCOME_EXAMPLE_TOTALS.fat },
] as const;

/** First-launch welcome (Fin's Dec 14 Figma, Onboarding light 289:5515 / dark 289:5704): the question, an example breakfast
 *  with its macros and one vitamin, and the two ways in. The buttons are real from the first frame.
 *
 *  Splash hand-off: this screen has no nutrient ring for the cold-start splash to land on. The splash sees
 *  `data-layout="inspicado"` and cross-fades to this screen instead (ColdStartSplash). The native launch veil still waits for
 *  the splash (`useVeilFirstPaint`). */
export function InspicadoWelcome({ onGetStarted, onSignIn, settled, handoff, fromIntro }: FirstMealWelcomeProps) {
  const reduced = useReducedMotion();
  useVeilFirstPaint(handoff);
  const sprig = buddyById("sprig");
  const shares = welcomeExampleEnergyShares();

  return (
    <div
      className="ob-insp"
      data-testid="fm-welcome"
      data-layout="inspicado"
      data-motion={reduced ? "still" : "animated"}
      data-fm-settled={settled ? "true" : "false"}
      data-from-splash={handoff?.fromSplash ? "true" : undefined}
      data-from-intro={fromIntro ? "true" : undefined}
    >
      <div className="ob-insp-scroll">
        <p className="ob-insp-brand">Mike</p>

        <div className="ob-insp-board" aria-hidden="true">
          <img className="ob-insp-orbit v7-art-light" src={orbitLight} alt="" />
          <img className="ob-insp-orbit v7-art-dark" src={orbitDark} alt="" />
          <img className="ob-insp-fill" style={at(86, 22, 20)} src={glintOrange} alt="" />
          <img className="ob-insp-fill" style={at(246, 132, 22)} src={glintGreen} alt="" />
          <img className="ob-insp-fill" style={at(265, 119, 10)} src={glintBlue} alt="" />
          <span className="ob-insp-dot" style={{ ...at(43, 149, 7), background: "#f0604d" }} />
          <span className="ob-insp-dot" style={{ ...at(219, 13, 6), background: "#4c7df0" }} />
          {TILES.map(({ ingredient, x, y, size }) => (
            <span key={ingredient} className="ob-insp-tile" style={at(x, y, size)}>
              <FoodTile name={WELCOME_EXAMPLE_INGREDIENTS[ingredient]!.tileName} size={size} radius={size * 0.275} fluid />
            </span>
          ))}
          {sprig ? (
            <span className="ob-insp-sprig" style={at(124, 40, 106)}>
              <img className="v7-art-light" src={sprig.light} alt="" />
              <img className="v7-art-dark" src={sprig.dark} alt="" />
            </span>
          ) : null}
        </div>

        <h1 className="ob-insp-headline">What’s in your meal?</h1>
        <p className="ob-insp-body">Log a meal to see its macros, vitamins and minerals in one place.</p>

        <section className="ob-insp-card" aria-label="Example breakfast">
          <div className="ob-insp-card-head">
            <h2>Breakfast</h2>
            <span className="ob-insp-num">{Math.round(WELCOME_EXAMPLE_TOTALS.kcal)} kcal</span>
          </div>
          <p className="ob-insp-card-foods">{welcomeExampleSummary()}</p>
          <div className="ob-insp-bar" aria-hidden="true">
            {MACROS.map((m) => (
              <span key={m.key} data-macro={m.key} style={{ flexGrow: shares[m.key] }} />
            ))}
          </div>
          <dl className="ob-insp-macros">
            {MACROS.map((m) => (
              <div key={m.key}>
                <dt><span className="ob-insp-key" data-macro={m.key} aria-hidden="true" />{m.label}</dt>
                <dd className="ob-insp-num">{m.grams.toFixed(1)} g</dd>
              </div>
            ))}
          </dl>
          <div className="ob-insp-rule" />
          <div className="ob-insp-vitamin">
            <span className="ob-insp-vitamin-dot" aria-hidden="true" />
            <span className="ob-insp-vitamin-name">Vitamin B12</span>
            <span className="ob-insp-num">{WELCOME_EXAMPLE_TOTALS.vitaminB12Mcg.toFixed(2)} mcg</span>
          </div>
        </section>

        <div className="ob-insp-actions">
          <button type="button" className="ob-insp-cta" data-testid="fm-get-started" data-onb-cta onClick={onGetStarted}>
            Log my first meal
          </button>
          <button type="button" className="ob-insp-link" data-testid="fm-welcome-signin" onClick={onSignIn}>
            I already have an account
          </button>
        </div>
      </div>
    </div>
  );
}
