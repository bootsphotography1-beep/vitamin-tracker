import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { useReducedMotion } from "../motion/useReducedMotion";
import { MikeElectricAura } from "../motion/MikeElectricAura";
import { FieldIcon } from "../ui/FieldIcon";
import tileFigToast from "../../assets/welcome/tile-fig-toast.jpg";
import tileWaffles from "../../assets/welcome/tile-waffles.jpg";
import tilePasta from "../../assets/welcome/tile-pasta.jpg";
import tileAvocadoToast from "../../assets/welcome/tile-avocado-toast.jpg";
import tileBreakfast from "../../assets/welcome/tile-breakfast.jpg";
import heroSourdough from "../../assets/welcome/hero-sourdough.png";
import heroAvocado from "../../assets/welcome/hero-avocado.png";
import heroEgg from "../../assets/welcome/hero-egg.png";
import heroTomatoes from "../../assets/welcome/hero-tomatoes.png";
import "./levitating-feast.css";

export interface WelcomeHandoffState {
  phase: "collage" | "expanding" | "exploded";
  displayKcal: number;
  hasCountedOnce: boolean;
  userInteracted: boolean;
}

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
  /** Optional shared state preserved across fast-shell → full-app hydration. */
  handoff?: WelcomeHandoffState;
}

/** Real USDA SR Legacy breakdown for the centerpiece Avocado Sourdough & Egg.
 *  Single source of truth so the headline total and the 4 callouts can never
 *  disagree:
 *  - Sourdough (FDC 172675, 50 g): 136 kcal
 *  - Avocado (FDC 171705, 75 g): 120 kcal
 *  - Soft-boiled egg (FDC 173424, 50 g): 78 kcal
 *  - Cherry tomatoes (FDC 170457, 65 g): 12 kcal
 *  Total = 346 kcal · Carbs 35 g · Fat 18 g · Protein 14 g. */
const HERO_INGREDIENTS = {
  sourdough: { label: "Sourdough", kcal: 136 },
  avocado: { label: "Avocado", kcal: 120 },
  egg: { label: "Soft-boiled egg", kcal: 78 },
  tomatoes: { label: "Tomatoes", kcal: 12 },
} as const;

const HERO_TOTAL_KCAL =
  HERO_INGREDIENTS.sourdough.kcal +
  HERO_INGREDIENTS.avocado.kcal +
  HERO_INGREDIENTS.egg.kcal +
  HERO_INGREDIENTS.tomatoes.kcal;

type FeastPhase = "collage" | "expanding" | "exploded";

/** Full-bleed "Levitating Feast" first-launch welcome.
 *
 *  Opens immediately into a living tilted editorial food collage, performs one
 *  choreographed centerpiece deconstruction on arrival (lifting out of the
 *  grid, separating its 4 photographic layers, rolling up real USDA calories
 *  once to 346 kcal, filling the macro bar, and pinning hairline callouts),
 *  and then rests calmly until the user taps to collapse or re-inspect. */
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
  const [phase, setPhase] = useState<FeastPhase>(() =>
    reduced ? "exploded" : (handoff?.phase ?? "collage"),
  );
  const [displayKcal, setDisplayKcal] = useState<number>(() =>
    reduced ? HERO_TOTAL_KCAL : (handoff?.displayKcal ?? 0),
  );
  const arrivalTimers = useRef<number[]>([]);
  const userInteracted = useRef(handoff?.userInteracted ?? false);
  const hasCountedOnce = useRef(reduced || (handoff?.hasCountedOnce ?? false));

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

  // Keep fast-shell handoff state synced so hydration preserves exact frame state.
  useEffect(() => {
    if (!handoff) return;
    handoff.phase = phase;
    handoff.displayKcal = displayKcal;
    handoff.hasCountedOnce = hasCountedOnce.current;
    handoff.userInteracted = userInteracted.current;
  }, [handoff, phase, displayKcal]);

  const clearArrivalTimers = useCallback(() => {
    for (const id of arrivalTimers.current) window.clearTimeout(id);
    arrivalTimers.current = [];
  }, []);

  // One-shot choreographed entrance on mount (never loops unattended under the
  // user's finger; cancelled immediately if the user taps the card early).
  useEffect(() => {
    clearArrivalTimers();
    if (reduced) {
      setPhase("exploded");
      return;
    }
    if (userInteracted.current || handoff?.phase === "exploded") return;

    const expandDelay = handoff?.phase === "expanding" ? 0 : 1250;
    const explodeDelay = handoff?.phase === "expanding" ? 320 : 1800;

    const t1 = window.setTimeout(() => {
      if (userInteracted.current) return;
      setPhase("expanding");
    }, expandDelay);

    const t2 = window.setTimeout(() => {
      if (userInteracted.current) return;
      setPhase("exploded");
    }, explodeDelay);

    arrivalTimers.current = [t1, t2];
    return clearArrivalTimers;
  }, [reduced, clearArrivalTimers, handoff]);

  // Dedicated, uninterruptible calorie roll-up keyed solely to `phase`:
  // decoupled from `userInteracted` / arrival timers so tapping the card early
  // can NEVER cancel the counter at 0 kcal. Counts up once smoothly on first
  // reveal, then stays deterministically at HERO_TOTAL_KCAL (346).
  useEffect(() => {
    if (phase !== "exploded") return;

    if (reduced || hasCountedOnce.current || typeof requestAnimationFrame !== "function") {
      hasCountedOnce.current = true;
      setDisplayKcal(HERO_TOTAL_KCAL);
      return;
    }

    let rafId: number | null = null;
    let active = true;
    const durationMs = 680;
    let startTs: number | null = null;

    const finish = () => {
      if (!active) return;
      hasCountedOnce.current = true;
      setDisplayKcal(HERO_TOTAL_KCAL);
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const doneTimer = window.setTimeout(finish, durationMs + 60);

    const tick = (now: number) => {
      if (!active) return;
      if (startTs == null) startTs = now;
      const t = Math.max(0, Math.min(1, (now - startTs) / durationMs));
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(HERO_TOTAL_KCAL * eased);
      setDisplayKcal(next);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        window.clearTimeout(doneTimer);
        finish();
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      active = false;
      window.clearTimeout(doneTimer);
      if (rafId != null) cancelAnimationFrame(rafId);
    };
  }, [phase, reduced]);

  const toggleHeroCard = () => {
    userInteracted.current = true;
    clearArrivalTimers();
    const currentlyOpen = phase === "expanding" || phase === "exploded";
    if (currentlyOpen) {
      setPhase("collage");
    } else {
      setPhase("exploded");
    }
  };

  const isExpanded = phase === "expanding" || phase === "exploded";
  const isExploded = phase === "exploded";

  return (
    <div
      className="lf-welcome"
      data-testid="fm-welcome"
      data-fm-settled={settled ? "true" : "false"}
      data-hero-expanded={isExpanded ? "true" : "false"}
      data-hero-exploded={isExploded ? "true" : "false"}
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
        {/* Full-bleed tilted editorial food collage */}
        <div className="lf-collage" aria-hidden="true">
          <div className="lf-tile lf-tile--a">
            <img src={tileAvocadoToast} alt="" loading="eager" decoding="sync" />
          </div>
          <div className="lf-tile lf-tile--b">
            <img src={tileWaffles} alt="" loading="eager" decoding="sync" />
          </div>
          <div className="lf-tile lf-tile--c">
            <img src={tileFigToast} alt="" loading="eager" decoding="sync" />
          </div>
          <div className="lf-tile lf-tile--d">
            <img src={tilePasta} alt="" loading="eager" decoding="sync" />
          </div>
          <div className="lf-tile lf-tile--hero-slot" />
          <div className="lf-tile lf-tile--e">
            <img src={tileBreakfast} alt="" loading="eager" decoding="sync" />
          </div>
        </div>

        {/* Centerpiece interactive & auto-choreographed meal deconstruction card */}
        <button
          type="button"
          className="lf-hero-card"
          data-testid="lf-hero-card"
          aria-pressed={isExpanded}
          aria-label={
            isExpanded
              ? `Avocado sourdough, ${HERO_TOTAL_KCAL} kilocalories. Carbs 35 grams, Fat 18 grams, Protein 14 grams. Sourdough ${HERO_INGREDIENTS.sourdough.kcal}, Avocado ${HERO_INGREDIENTS.avocado.kcal}, Soft-boiled egg ${HERO_INGREDIENTS.egg.kcal}, Cherry tomatoes ${HERO_INGREDIENTS.tomatoes.kcal}. Tap to return to collage.`
              : "Inspect Avocado sourdough nutrition breakdown"
          }
          onClick={toggleHeroCard}
        >
          <div className="lf-hero-hud" aria-hidden="true">
            <p className="lf-hero-dish">Avocado sourdough</p>
            <p className="lf-hero-kcal">
              <strong>{displayKcal}</strong>
              <span>kcal</span>
            </p>
            <div className="lf-hero-bar">
              <span className="lf-hero-bar-seg is-carbs" />
              <span className="lf-hero-bar-seg is-fat" />
              <span className="lf-hero-bar-seg is-protein" />
            </div>
            <ul className="lf-hero-macros">
              <li><span className="lf-macro-dot is-carbs" />Carbs 35 g</li>
              <li><span className="lf-macro-dot is-fat" />Fat 18 g</li>
              <li><span className="lf-macro-dot is-protein" />Protein 14 g</li>
            </ul>
          </div>

          <div className="lf-dish-layers" aria-hidden="true">
            <img className="lf-layer lf-layer--sourdough" src={heroSourdough} alt="" loading="eager" decoding="sync" />
            <img className="lf-layer lf-layer--avocado" src={heroAvocado} alt="" loading="eager" decoding="sync" />
            <img className="lf-layer lf-layer--egg" src={heroEgg} alt="" loading="eager" decoding="sync" />
            <img className="lf-layer lf-layer--tomatoes" src={heroTomatoes} alt="" loading="eager" decoding="sync" />
          </div>

          <div className="lf-callouts" aria-hidden="true">
            <svg className="lf-callout-lines" viewBox="0 0 366 446" fill="none" preserveAspectRatio="none">
              {/* Egg pointer — clean horizontal hairline stopping clear of label at large & AXL */}
              <line x1="212" y1="98" x2="236" y2="98" stroke="rgba(33,20,17,0.38)" strokeWidth="1" />
              <circle className="lf-callout-dot" cx="212" cy="98" r="3" />
              {/* Avocado pointer — clean horizontal hairline left of emerald slices */}
              <line x1="74" y1="224" x2="108" y2="224" stroke="rgba(33,20,17,0.38)" strokeWidth="1" />
              <circle className="lf-callout-dot" cx="108" cy="224" r="3" />
              {/* Tomatoes pointer — clean horizontal hairline touching middle cherry tomato */}
              <line x1="248" y1="238" x2="282" y2="238" stroke="rgba(33,20,17,0.38)" strokeWidth="1" />
              <circle className="lf-callout-dot" cx="248" cy="238" r="3" />
              {/* Sourdough pointer — clean diagonal hairline touching golden sourdough crust */}
              <line x1="178" y1="344" x2="270" y2="396" stroke="rgba(33,20,17,0.38)" strokeWidth="1" />
              <circle className="lf-callout-dot" cx="178" cy="344" r="3" />
            </svg>

            <div className="lf-callout lf-callout--egg">
              <strong>{HERO_INGREDIENTS.egg.label}</strong>
              <span>{HERO_INGREDIENTS.egg.kcal} kcal</span>
            </div>
            <div className="lf-callout lf-callout--avocado">
              <strong>{HERO_INGREDIENTS.avocado.label}</strong>
              <span>{HERO_INGREDIENTS.avocado.kcal} kcal</span>
            </div>
            <div className="lf-callout lf-callout--tomatoes">
              <strong>{HERO_INGREDIENTS.tomatoes.label}</strong>
              <span>{HERO_INGREDIENTS.tomatoes.kcal} kcal</span>
            </div>
            <div className="lf-callout lf-callout--sourdough">
              <strong>{HERO_INGREDIENTS.sourdough.label}</strong>
              <span>{HERO_INGREDIENTS.sourdough.kcal} kcal</span>
            </div>
          </div>
        </button>

        {/* Seamless gradient dissolve into the bottom canvas */}
        <div className="lf-stage-fade" aria-hidden="true" />
      </div>

      <footer className="lf-footer">
        <h1 className="lf-headline">
          Better eating,<br />beautifully simple.
        </h1>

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
                className="lf-cta-primary mike-aura-host"
                data-testid="fm-get-started"
                onClick={onGetStarted}
              >
                Get started
                <MikeElectricAura variant="button" />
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
