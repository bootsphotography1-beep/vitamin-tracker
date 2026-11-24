import { useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { MikeStage } from "../motion/MikeStage";
import { MikeWordmark } from "../motion/MikeWordmark";
import { useMascotMood } from "../motion/useMascotMood";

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
}

interface WelcomeSlide {
  id: string;
  label: string;
  title: string;
  body: string;
}

const SLIDES: readonly WelcomeSlide[] = [
  {
    id: "balance",
    label: "Macros and micronutrients",
    title: "Every macro and micronutrient.",
    body: "Log a meal in seconds and see real calories, macros, and vitamin coverage with honest USDA math.",
  },
  {
    id: "catalog",
    label: "USDA catalog and photo estimator",
    title: "Search, scan, or estimate a plate.",
    body: "Match USDA whole foods and packaged brands, scan barcodes, or estimate portions visually in grams.",
  },
  {
    id: "nutrients",
    label: "Vitamins and minerals",
    title: "See every essential nutrient.",
    body: "Track 30+ vitamins and minerals alongside calories and macros.",
  },
];

const SWIPE_THRESHOLD_PX = 36;
type SlideDir = "next" | "prev";

/** Flat, single-panel hero showcase — zero nested cards, zero rainbow pill
 *  clusters, zero all-caps eyebrows. Slide 0 gives Mike the full botanical
 *  stage matching the approved R31 Welcome frame. */
function WelcomeBentoSlide({ slideIndex, mood }: { slideIndex: number; mood: string }) {
  if (slideIndex === 0) {
    return (
      <div className="fm-bento fm-bento-hero" data-testid="fm-welcome-slide-0">
        <div className="fm-bento-mascot" aria-hidden="true">
          <MikeStage size="welcome" pose={mood === "chill" ? "chill" : "rest"} />
        </div>
      </div>
    );
  }

  if (slideIndex === 1) {
    return (
      <div className="fm-bento fm-bento-catalog" data-testid="fm-welcome-slide-1" aria-hidden="true">
        <div className="fm-bento-row">
          <span className="fm-bento-row-copy">
            <strong>Whole &amp; fresh foods</strong>
            <span>USDA SR Legacy · exact per-100 g math</span>
          </span>
        </div>
        <div className="fm-bento-row">
          <span className="fm-bento-row-copy">
            <strong>Packaged groceries &amp; barcodes</strong>
            <span>Branded labels &amp; instant UPC scan</span>
          </span>
        </div>
        <div className="fm-bento-row">
          <span className="fm-bento-row-copy">
            <strong>Photo gram estimator</strong>
            <span>Visual portion anchors &amp; prep density</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="fm-bento fm-bento-nutrients" data-testid="fm-welcome-slide-2" aria-hidden="true">
      <div className="fm-bento-row">
        <span className="fm-bento-row-copy">
          <strong>Vitamins &amp; minerals</strong>
          <span>30+ essentials beside calories and macros</span>
        </span>
      </div>
      <div className="fm-bento-row">
        <span className="fm-bento-row-copy">
          <strong>Daily coverage</strong>
          <span>See what you got enough of today</span>
        </span>
      </div>
      <div className="fm-bento-row">
        <span className="fm-bento-row-copy">
          <strong>Honest nutrition math</strong>
          <span>Unreported amounts stay —, never guessed</span>
        </span>
      </div>
    </div>
  );
}

/** The first-run welcome. First launch leads warmly through setup and ends
 *  with an account; replays from You keep their direct meal/personalize
 *  actions. There is no guest bypass. */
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
}: FirstMealWelcomeProps) {
  const [slide, setSlide] = useState(0);
  const [slideDir, setSlideDir] = useState<SlideDir>("next");
  const swipeStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const { mood } = useMascotMood({ idleMs: 28000, active: true });
  const active = SLIDES[slide];

  const goToSlide = (index: number) => {
    if (index === slide) return;
    setSlideDir(index > slide ? "next" : "prev");
    setSlide(index);
  };

  const onStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a")) return;
    swipeStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const onStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    // A vertical scroll must never be mistaken for a slide change.
    if (Math.abs(dy) > Math.abs(dx) || Math.abs(dx) < SWIPE_THRESHOLD_PX) return;
    const next = dx < 0 ? slide + 1 : slide - 1;
    if (next < 0 || next >= SLIDES.length) return;
    setSlideDir(dx < 0 ? "next" : "prev");
    setSlide(next);
  };

  return (
    <div className="fm-inner fm-welcome" data-testid="fm-welcome" data-fm-settled={settled ? "true" : "false"}>
      {fromYou ? (
        <div className="fm-top">
          <button type="button" className="fm-back" data-testid="fm-welcome-close" onClick={onExit}>
            Close
          </button>
          <MikeWordmark className="fm-wordmark" size={30} pose={mood} />
        </div>
      ) : null}
      {!fromYou ? <MikeWordmark className="fm-wordmark" size={34} pose={mood} /> : null}

      <div
        className="fm-welcome-swipe-zone"
        onPointerDown={onStagePointerDown}
        onPointerUp={onStagePointerUp}
        onPointerCancel={() => { swipeStart.current = null; }}
      >
        <div className="fm-welcome-stage">
          <div className="fm-welcome-slide-frame" key={active.id} data-slide-dir={slideDir}>
            <WelcomeBentoSlide slideIndex={slide} mood={mood} />
          </div>
        </div>

        <div className="fm-welcome-dots" role="tablist" aria-label="Onboarding highlights">
          {SLIDES.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={slide === idx}
              aria-label={item.label}
              className={`fm-welcome-dot${slide === idx ? " is-active" : ""}`}
              onClick={() => goToSlide(idx)}
            />
          ))}
        </div>

        <div className="fm-welcome-copy" key={`copy-${active.id}`} data-slide-dir={slideDir}>
          <h1 className="fm-title">{active.title}</h1>
          <p className="fm-body">{active.body}</p>
        </div>
      </div>

      {profileSaved ? <p className="mike-note" role="status">Nutrition profile saved.</p> : null}

      <div className="fm-actions">
        {fromYou ? (
          <>
            <button
              type="button"
              className="mike-button mike-button-full"
              data-testid="fm-log-a-meal"
              onClick={onStartMeal}
            >
              Log a meal
            </button>
            <button
              ref={personalizeRef}
              type="button"
              className="mike-button mike-button-full mike-button-quiet fm-personalize"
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
              className="mike-button mike-button-full"
              data-testid="fm-get-started"
              onClick={onGetStarted}
            >
              Get started
            </button>
            <button
              type="button"
              className="text-link fm-welcome-signin"
              data-testid="fm-welcome-signin"
              onClick={onSignIn}
            >
              Already have an account? Sign in
            </button>
          </>
        )}
      </div>
    </div>
  );
}
