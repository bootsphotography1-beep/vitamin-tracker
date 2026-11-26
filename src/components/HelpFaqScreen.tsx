import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { MikeMascot } from "./motion/MikeMascot";
import { FieldIcon } from "./ui/FieldIcon";
import {
  FOOD_SCALE_PICKS,
  amazonScaleUrl,
  dismissPostOnboardingHelp,
  hasAffiliateScaleLinks,
} from "../lib/foodScalePicks";
import { trackEvent } from "../lib/analytics";
import "../styles/mike-help.css";

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FOOD_SCALE_STEPS: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "Put your bowl on first, then tap Tare (Zero)",
    body: "Pressing Tare resets the display to 0 so you only weigh the food you add — no extra dishes to wash.",
  },
  {
    title: "Weigh in grams, ounces, or milliliters",
    body: "Every food in Mike supports g, oz, lb, ml, fl oz, tsp, tbsp, and cups in the Serving Size picker — use whichever unit feels most natural.",
  },
  {
    title: "Use negative tare for jars & sauces",
    body: "Place the peanut butter jar or oil bottle on the scale, tap Tare, scoop or pour what you need, and set it back down. The negative number (like -32 g) is your exact serving.",
  },
  {
    title: "Match raw vs. cooked",
    body: "Meats and grains change weight as they cook. Pick the raw or cooked search result that matches how you weighed it.",
  },
];

const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: "units",
    question: "Can I track in grams, ounces, ml, or cups for any food?",
    answer:
      "Yes. Open any food and tap Serving Size to switch between grams, oz, lb, ml, fl oz, tsp, tbsp, cups, or that food's package servings. Mike converts the amount automatically.",
  },
  {
    id: "barcode",
    question: "How does barcode scanning work?",
    answer:
      "Tap the barcode symbol beside the search box in Add food to scan a package with your camera, or type the barcode digits manually. Mike checks USDA FoodData Central and Open Food Facts for exact matches.",
  },
  {
    id: "photo",
    question: "How does Snap meal photo work?",
    answer:
      "On iOS, Mike separates your food cleanly on-device with Apple Vision and estimates portion weight so you can confirm or fine-tune grams before logging. Photos stay on your device.",
  },
  {
    id: "delete",
    question: "How do I edit or remove a logged food?",
    answer:
      "Tap any food row in Diary to adjust its portion or meal, or swipe left on a row to reveal Delete. Removing a food immediately shows an Undo bar at the bottom if you change your mind.",
  },
  {
    id: "missing-micros",
    question: "Why do some vitamins or minerals show a dash (—)?",
    answer:
      "A dash means the food's nutrition label or database record did not report that nutrient. Mike leaves unreported values blank instead of pretending they are zero.",
  },
  {
    id: "privacy",
    question: "Where is my nutrition diary stored?",
    answer:
      "Your diary, custom foods, and nutrition profile stay saved privately on your device.",
  },
];

/** Help & FAQ screen (reachable from You -> Help & FAQ and Mike's
 *  post-onboarding pointer). Features the Food Scale Guide, simple affordable
 *  scale suggestions, and searchable/expandable answers. */
export function HelpFaqScreen() {
  const { dispatch } = useAppState();
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0].id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hasAffiliateTag = hasAffiliateScaleLinks();

  useLayoutEffect(() => {
    for (const scroller of document.querySelectorAll<HTMLElement>(".scroll-viewport, .desktop-main-inner")) {
      scroller.scrollTop = 0;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    dismissPostOnboardingHelp();
    trackEvent("help_faq_opened", { surface: "you" });
  }, []);

  const close = () => dispatch({ type: "navigate", view: "preferences" });

  return (
    <div className="mike-help-screen" data-testid="help-faq-screen">
      <div className="screen-head">
        <h1 ref={headingRef} className="mike-page-title" tabIndex={-1}>
          Help &amp; FAQ
        </h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={close}
        >
          <FieldIcon name="close" size={18} />
        </button>
      </div>

      <section className="mike-help-hero" aria-label="Welcome to Help and FAQ">
        <div className="mike-help-hero-mascot" aria-hidden="true">
          <MikeMascot size={46} variant="stage" pose="smile" shadow={false} />
        </div>
        <div className="mike-help-hero-copy">
          <h2>Track faster, skip the guesswork</h2>
          <p>Quick tips for using a food scale and getting the most out of Mike.</p>
        </div>
      </section>

      <section className="mike-help-section" aria-labelledby="help-food-scale-heading" data-testid="food-scale-guide">
        <h2 id="help-food-scale-heading" className="mike-help-section-title">
          How to use a food scale
        </h2>
        <p className="mike-help-section-sub">
          A basic digital kitchen scale takes seconds per meal and makes portions way easier than measuring cups.
        </p>

        <ol className="mike-scale-steps">
          {FOOD_SCALE_STEPS.map((step, index) => (
            <li key={step.title} className="mike-scale-step">
              <span className="mike-scale-step-num" aria-hidden="true">{index + 1}</span>
              <div className="mike-scale-step-body">
                <strong>{step.title}</strong>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="mike-help-section" aria-labelledby="help-scale-picks-heading" data-testid="food-scale-picks">
        <h2 id="help-scale-picks-heading" className="mike-help-section-title">
          Simple, affordable scales
        </h2>
        <p className="mike-help-section-sub">
          You don’t need anything fancy — just a reliable Tare button and easy gram/oz switching.
        </p>

        <div className="mike-scale-picks">
          {FOOD_SCALE_PICKS.map((pick) => (
            <a
              key={pick.id}
              className="mike-scale-pick"
              href={amazonScaleUrl(pick)}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`scale-pick-${pick.id}`}
              onClick={() =>
                trackEvent("food_scale_link_clicked", {
                  scale_id: pick.id,
                  surface: "help_faq",
                })
              }
            >
              <span className="mike-scale-pick-copy">
                <span className="mike-scale-pick-top">
                  <span className="mike-scale-pick-name">{pick.name}</span>
                  <span className="mike-scale-pick-price">{pick.badge}</span>
                </span>
                <span className="mike-scale-pick-desc">{pick.highlight}</span>
              </span>
              <span className="mike-scale-pick-arrow" aria-hidden="true">
                <FieldIcon name="external" size={16} />
              </span>
            </a>
          ))}
        </div>
        <p className="mike-scale-disclosure">
          {hasAffiliateTag
            ? "Links open on Amazon. As an Amazon Associate, Mike may earn from qualifying purchases."
            : "Links open on Amazon for convenience — any basic digital kitchen scale with a Tare button works great."}
        </p>
      </section>

      <section className="mike-help-section" aria-labelledby="help-faq-heading">
        <h2 id="help-faq-heading" className="mike-help-section-title">
          Frequently asked questions
        </h2>
        <div className="mike-faq-list">
          {FAQ_ITEMS.map((item) => {
            const expanded = openFaqId === item.id;
            return (
              <div key={item.id} className="mike-faq-item">
                <button
                  type="button"
                  className="mike-faq-trigger"
                  aria-expanded={expanded}
                  aria-controls={`faq-panel-${item.id}`}
                  onClick={() => setOpenFaqId(expanded ? null : item.id)}
                >
                  <span>{item.question}</span>
                  <span className={`mike-chevron${expanded ? "" : " is-collapsed"}`} aria-hidden="true">
                    ⌃
                  </span>
                </button>
                {expanded ? (
                  <p id={`faq-panel-${item.id}`} className="mike-faq-answer">
                    {item.answer}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
