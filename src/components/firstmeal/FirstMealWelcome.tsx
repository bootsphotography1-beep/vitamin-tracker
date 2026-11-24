import { useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { MikeStage } from "../motion/MikeStage";
import { MikeWordmark } from "../motion/MikeWordmark";
import { useMascotMood } from "../motion/useMascotMood";

export interface FirstMealWelcomeProps {
  /** Leave the walkthrough and open the diary. */
  onExit: () => void;
  onStartMeal: () => void;
  onPersonalize: () => void;
  personalizeRef: Ref<HTMLButtonElement>;
  settled: boolean;
  /** True when the tour was opened from You (a replay) rather than the true
   *  first launch. Replays can close back to You. First launch opens the diary. */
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
    body: "Log a meal in seconds and see real calories, macros, and vitamin coverage with zero guesswork.",
  },
  {
    id: "catalog",
    label: "USDA catalog and photo estimator",
    title: "Search, scan, or estimate a plate.",
    body: "Match USDA whole foods and packaged brands, scan barcodes, or estimate portions visually in grams.",
  },
  {
    id: "guest",
    label: "Private guest logging",
    title: "Start as a guest, sign up anytime.",
    body: "Track meals privately on this device with no account required. Create an account later for custom foods.",
  },
];

const SWIPE_THRESHOLD_PX = 36;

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
    <div className="fm-bento fm-bento-guest" data-testid="fm-welcome-slide-2" aria-hidden="true">
      <div className="fm-bento-row">
        <span className="fm-bento-row-copy">
          <strong>Log meals right away</strong>
          <span>Saved on this device · no sign-up wall</span>
        </span>
      </div>
      <div className="fm-bento-row">
        <span className="fm-bento-row-copy">
          <strong>Unlock custom foods later</strong>
          <span>Optional free account whenever you add your own labels</span>
        </span>
      </div>
    </div>
  );
}

/** The first-run welcome. All actions remain immediately usable — nothing
 *  blocks entry, and leaving the screen takes effect at once. */
export function FirstMealWelcome({
  onExit,
  onStartMeal,
  onPersonalize,
  personalizeRef,
  settled,
  fromYou,
  profileSaved,
}: FirstMealWelcomeProps) {
  const [slide, setSlide] = useState(0);
  const swipeStart = useRef<{ id: number; x: number } | null>(null);
  const { mood } = useMascotMood({ idleMs: 28000, active: true });
  const active = SLIDES[slide];

  const onStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    swipeStart.current = { id: event.pointerId, x: event.clientX };
  };

  const onStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return;
    if (dx < 0) setSlide((prev) => (prev + 1) % SLIDES.length);
    else setSlide((prev) => (prev - 1 + SLIDES.length) % SLIDES.length);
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
        className="fm-welcome-stage"
        onPointerDown={onStagePointerDown}
        onPointerUp={onStagePointerUp}
        onPointerCancel={() => { swipeStart.current = null; }}
      >
        <div className="fm-welcome-slide-frame" key={active.id}>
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
            onClick={() => setSlide(idx)}
          />
        ))}
      </div>

      <div className="fm-welcome-copy" key={`copy-${active.id}`}>
        <h1 className="fm-title">{active.title}</h1>
        <p className="fm-body">{active.body}</p>
      </div>

      {profileSaved ? <p className="mike-note" role="status">Nutrition profile saved.</p> : null}

      <div className="fm-actions">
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
        {!fromYou ? (
          <button
            type="button"
            className="text-link fm-welcome-skip"
            data-testid="fm-do-this-later"
            onClick={onExit}
          >
            Go to diary
          </button>
        ) : null}
        {!fromYou ? (
          <p className="fm-guest-hint">No account required · continue as guest</p>
        ) : null}
      </div>
    </div>
  );
}
