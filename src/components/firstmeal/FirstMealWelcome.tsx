import type { Ref } from "react";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { MikeStage } from "../motion/MikeStage";

export interface FirstMealWelcomeProps {
  api: FirstMealApi;
  /** Leave the walkthrough and open the diary. */
  onExit: () => void;
  onPersonalize: () => void;
  personalizeRef: Ref<HTMLButtonElement>;
  settled: boolean;
}

/** The first-run welcome (design: Welcome).
 *
 *  "Log a meal and see the nutrients it contributed to your day." The
 *  walkthrough never records anything by itself.
 *
 *  Mike is SETTLED here: on a true first launch the launch intro has
 *  already jumped him onto the floor, and a walkthrough that is replayed
 *  from You shows him standing. The stage never walks again, so the
 *  welcome can never collide with the header's walk.
 *
 *  The title and the controls are readable and usable at once: nothing
 *  waits for the figure, and leaving the screen takes effect at once. */
export function FirstMealWelcome({ api, onExit, onPersonalize, personalizeRef, settled }: FirstMealWelcomeProps) {
  return (
    <div className="fm-inner fm-welcome" data-testid="fm-welcome" data-fm-settled={settled ? "true" : "false"}>
      <p className="fm-wordmark">mike</p>
      <div className="fm-welcome-stage">
        <MikeStage size="welcome" pose="rest" />
      </div>
      <h1 className="fm-title">See what your food adds up to.</h1>
      <p className="fm-body">
        Log a meal you ate and see the nutrients it contributed to your day.
      </p>
      <div className="fm-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-log-a-meal"
          onClick={() => api.chooseMealScreen()}
        >
          Log a meal
        </button>
        <button
          ref={personalizeRef}
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="fm-personalize-nutrition"
          onClick={onPersonalize}
        >
          Personalize nutrition
        </button>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="fm-do-this-later"
          onClick={() => {
            api.defer();
            onExit();
          }}
        >
          Do this later
        </button>
      </div>
    </div>
  );
}
