import { useEffect, useLayoutEffect, useRef } from "react";
import { useDisclosureState } from "../lib/disclosureState";
import { FOOD_SCALE_PROMPT } from "../lib/mikeChat";
import { useAppState } from "../state/AppStateContext";
import { MikeMascot } from "./motion/MikeMascot";
import { Icon } from "./ui/Icon";
import {
  FOOD_SCALE_PICKS,
  amazonScaleUrl,
  hasAffiliateScaleLinks,
} from "../lib/foodScalePicks";
import {
  MEASURING_GUIDES,
  type MeasuringGuideAnchor,
  consumePendingHelpAnchor,
  isMeasuringGuideAnchor,
} from "../data/measuringGuides";
import { recordMeasuringGuideOpened } from "../lib/gettingStartedModel";
import { trackEvent } from "../lib/analytics";
import { msg, useT } from "../i18n";
import "../styles/help-guides.css";

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: "units",
    question: msg("Can I track in grams, ounces, ml, or cups for any food?"),
    answer: msg(
      "Yes — tap Serving Size on any food to switch between grams, oz, lb, ml, fl oz, tsp, tbsp, cups, or package servings, and Mike converts automatically.",
    ),
  },
  {
    id: "barcode",
    question: msg("How does barcode scanning work?"),
    answer: msg(
      "Tap the barcode icon in Add food to scan with your camera or enter digits manually, and Mike checks USDA FoodData Central and Open Food Facts for matches.",
    ),
  },
  {
    id: "delete",
    question: msg("How do I edit or remove a logged food?"),
    answer: msg(
      "Tap any food row on Today to adjust its portion or meal, or swipe left to Delete with an instant Undo bar.",
    ),
  },
  {
    id: "missing-micros",
    question: msg("Why do some vitamins or minerals show a dash (—)?"),
    answer: msg(
      "A dash means the label or database did not report that nutrient, so Mike leaves it blank instead of pretending it is zero.",
    ),
  },
  {
    id: "privacy",
    question: msg("Where is my food log stored?"),
    answer: msg(
      "On your iPhone. If you sign in, Mike also backs up your diary, custom foods, goals and preferences to your account so they sync between devices. More › Privacy lists everything that leaves your iPhone, including Mike’s optional cloud AI.",
    ),
  },
];

/** Resolve any pending measuring-guide anchor or valid URL hash once per mount. */
function resolveHelpAnchor(): MeasuringGuideAnchor | null {
  const pendingAnchor = consumePendingHelpAnchor();
  if (pendingAnchor) return pendingAnchor;
  const rawHash =
    typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") : "";
  return isMeasuringGuideAnchor(rawHash) ? rawHash : null;
}

/** Scroll the active viewport to a measuring guide section and move focus without scrolling again. */
function scrollToHelpAnchor(
  anchor: MeasuringGuideAnchor,
  headingFallback: HTMLElement | null,
): void {
  const targetSection = document.getElementById(anchor);
  const scroller =
    targetSection?.closest<HTMLElement>(".scroll-viewport, .desktop-main-inner") ??
    document.querySelector<HTMLElement>(".scroll-viewport, .desktop-main-inner");

  if (targetSection && scroller) {
    const sectionRect = targetSection.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const nextTop = Math.max(
      0,
      scroller.scrollTop + (sectionRect.top - scrollerRect.top) - 12,
    );
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion || typeof scroller.scrollTo !== "function") {
      scroller.scrollTop = nextTop;
    } else {
      scroller.scrollTo({ top: nextTop, behavior: "instant" });
    }
  }

  const targetHeading = document.getElementById(`${anchor}-heading`);
  if (targetHeading instanceof HTMLElement) {
    targetHeading.focus({ preventScroll: true });
  } else {
    headingFallback?.focus({ preventScroll: true });
  }
}

/** Help & FAQ screen (reachable from You -> Help & FAQ and Mike's
 *  post-onboarding pointer). Features the Measuring Cups & Spoons guide and
 *  a way to ask Mike how to use a food scale, short tutorial videos, simple affordable scale picks, and
 *  concise expandable answers. */
export function HelpFaqScreen() {
  const t = useT();
  const { dispatch } = useAppState();
  const [openFaqId, setOpenFaqId] = useDisclosureState<string | null>("help-faq-open", null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const resolvedAnchorRef = useRef<MeasuringGuideAnchor | null | undefined>(undefined);
  const hasAffiliateTag = hasAffiliateScaleLinks();

  useLayoutEffect(() => {
    // Cache the resolved anchor in a ref on first layout effect so StrictMode
    // double-invocation does not lose a one-shot consumed pending anchor.
    if (resolvedAnchorRef.current === undefined) {
      resolvedAnchorRef.current = resolveHelpAnchor();
    }
    const anchor = resolvedAnchorRef.current;

    if (anchor) {
      recordMeasuringGuideOpened();
      scrollToHelpAnchor(anchor, headingRef.current);
      return;
    }

    for (const scroller of document.querySelectorAll<HTMLElement>(
      ".scroll-viewport, .desktop-main-inner",
    )) {
      scroller.scrollTop = 0;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const reportedOpenRef = useRef(false);
  useEffect(() => {
    if (!reportedOpenRef.current) {
      reportedOpenRef.current = true;
      trackEvent("help_faq_opened", { surface: "you" });
    }

    const anchor = resolvedAnchorRef.current;
    if (!anchor) return;

    // Re-apply after sibling RoutePresentation's useLayoutEffect restores tab scroll.
    scrollToHelpAnchor(anchor, headingRef.current);

    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      return;
    }
    const frameId = window.requestAnimationFrame(() => {
      scrollToHelpAnchor(anchor, headingRef.current);
    });
    return () => {
      if (typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, []);

  const close = () => dispatch({ type: "navigate", view: "preferences" });

  return (
    <div className="mike-help-screen" data-testid="help-faq-screen">
      <div className="screen-head">
        <h1 ref={headingRef} className="mike-page-title" tabIndex={-1}>
          {t("Help & FAQ")}
        </h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label={t("Close")}
          onClick={close}
        >
          <Icon name="close" size={20} />
        </button>
      </div>

      <section className="mike-help-hero" aria-label={t("Welcome to Help and FAQ")}>
        <div className="mike-help-hero-mascot" aria-hidden="true">
          <MikeMascot size={46} variant="stage" pose="smile" shadow={false} />
        </div>
        <div className="mike-help-hero-copy">
          <h2>{t("Track faster, skip the guesswork")}</h2>
          <p>{t("Quick guides, short videos, and answers.")}</p>
        </div>
      </section>

      <section className="mike-more-list-card" aria-label={t("Ask Mike")}>
        <button
          type="button"
          className="settings-row"
          data-testid="help-ask-mike"
          onClick={() => dispatch({ type: "navigate", view: "recommendations" })}
        >
          <span className="settings-row-icon" data-icon="mikeChat">
            <Icon name="mikeChat" size={20} />
          </span>
          <span className="settings-row-copy">
            <strong>{t("Ask Mike")}</strong>
            <span>{t("Questions about your numbers? Mike can explain.")}</span>
          </span>
          <Icon name="arrow" />
        </button>
      </section>

      <section className="mike-help-section" aria-labelledby="help-food-scale-ask-heading" data-testid="food-scale-ask-mike">
        <h2 id="help-food-scale-ask-heading" className="mike-help-section-title">{t("Using a food scale?")}</h2>
        <p className="mike-help-section-sub">{t("Mike walks you through it in chat: tare, units, jars and raw vs. cooked.")}</p>
        <button
          type="button"
          className="mike-ask-mike-row"
          data-testid="help-ask-mike-scale"
          onClick={() => {
            dispatch({ type: "navigate", view: "recommendations" });
            dispatch({ type: "openMikeChat", prompt: FOOD_SCALE_PROMPT });
          }}
        >
          <Icon name="scale" size={20} />
          <span>{t("Ask Mike how to use a food scale")}</span>
          <Icon name="arrow" size={16} />
        </button>
      </section>

      {MEASURING_GUIDES.filter((guide) => guide.id !== "food-scale").map((guide) => {
        const headingId = `${guide.anchorId}-heading`;
        return (
          <section
            key={guide.id}
            id={guide.anchorId}
            className="mike-help-section"
            aria-labelledby={headingId}
            data-testid={`${guide.id}-guide`}
          >
            <h2
              id={headingId}
              tabIndex={-1}
              className="mike-help-section-title"
            >
              {t(guide.title)}
            </h2>
            <p className="mike-help-section-sub">{t(guide.subtitle)}</p>

            <ol className="mike-scale-steps">
              {guide.steps.map((step, index) => (
                <li key={step.title} className="mike-scale-step">
                  <span className="mike-scale-step-num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="mike-scale-step-body">
                    <strong>{t(step.title)}</strong>
                    <p>{t(step.body)}</p>
                  </div>
                </li>
              ))}
            </ol>

            <a
              className="mike-guide-video-link"
              href={guide.video.url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`guide-video-${guide.id}`}
              onClick={() => recordMeasuringGuideOpened()}
            >
              <span className="mike-guide-video-play" aria-hidden="true">
                <Icon name="play" size={16} />
              </span>
              <span className="mike-guide-video-copy">
                <span className="mike-guide-video-title">{t(guide.video.title)}</span>
                <span className="mike-guide-video-meta">
                  {guide.video.duration} · {guide.video.source}
                </span>
              </span>
              <span className="mike-guide-video-arrow" aria-hidden="true">
                <Icon name="external" size={16} />
              </span>
            </a>
          </section>
        );
      })}

      <section className="mike-help-section" aria-labelledby="help-scale-picks-heading" data-testid="food-scale-picks">
        <h2 id="help-scale-picks-heading" className="mike-help-section-title">
          {t("Simple, affordable scales")}
        </h2>
        <p className="mike-help-section-sub">
          {t("You don’t need anything fancy — just a reliable Tare button and easy gram/oz switching.")}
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
                <Icon name="external" size={16} />
              </span>
            </a>
          ))}
        </div>
        <p className="mike-scale-disclosure">
          {hasAffiliateTag
            ? t("Links open on Amazon. As an Amazon Associate, Mike may earn from qualifying purchases.")
            : t("Links open on Amazon for convenience — any basic digital kitchen scale with a Tare button works great.")}
        </p>
      </section>

      <section className="mike-help-section" aria-labelledby="help-faq-heading">
        <h2 id="help-faq-heading" className="mike-help-section-title">
          {t("Frequently asked questions")}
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
                  <span>{t(item.question)}</span>
                  <span className={`mike-chevron${expanded ? "" : " is-collapsed"}`} aria-hidden="true">
                    <Icon name="chevronUp" size={16} />
                  </span>
                </button>
                {expanded ? (
                  <p id={`faq-panel-${item.id}`} className="mike-faq-answer">
                    {t(item.answer)}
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
