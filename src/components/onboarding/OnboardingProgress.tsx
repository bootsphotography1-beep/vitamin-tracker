import { useLayoutEffect, useRef } from "react";
import { useT, msg } from "../../i18n";
import { motionIsStill } from "../firstmeal/transitionOnboarding";
import "../../styles/onboarding-progress.css";

/**
 * The one onboarding progress bar: four short segments, one per chapter, in the fixed header on every first-run screen.
 *   1 You (buddy, health question, welcome)   2 First meal (add food, result)   3 Your day (about you ... reveal)   4 Keep it (account, connect)
 * Each segment fills from the left in proportion to the sub-steps done, so the count is always 4 and always honest.
 */
export const ONBOARDING_CHAPTERS = [msg("You"), msg("First meal"), msg("Your day"), msg("Keep it")] as const;

export interface OnboardingProgressProps {
  /** 1 to 4. */
  chapter: 1 | 2 | 3 | 4;
  /** 0 to 1 inside the chapter. */
  fill: number;
  className?: string;
  /** Extra class on the CURRENT chapter's fill (kept so existing hooks and tests keep one persistent node). */
  fillClassName?: string;
  /** Override the accessible value when the screen counts its own steps. */
  ariaLabel?: string;
  ariaNow?: number;
  ariaMax?: number;
  ariaText?: string;
  testId?: string;
  /** Visually hidden text, for screens that announce "2 of 4". */
  srText?: string;
}

export function OnboardingProgress({ chapter, fill, className, fillClassName, ariaLabel, ariaNow, ariaMax, ariaText, testId, srText }: OnboardingProgressProps) {
  const t = useT();
  const f = Math.min(1, Math.max(0, Number.isFinite(fill) ? fill : 0));
  const bar = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = bar.current;
    if (!node || !motionIsStill(node)) return;
    const fade = node.animate?.([{ opacity: .85 }, { opacity: 1 }], { duration: 120, easing: "ease-out" });
    return () => fade?.cancel();
  }, [chapter, f]);
  return (
    <span
      ref={bar}
      className={className ? `onb-progress ${className}` : "onb-progress"}
      role="progressbar"
      aria-label={ariaLabel ?? t("Setup progress")}
      aria-valuemin={ariaMax != null ? 0 : 1}
      aria-valuemax={ariaMax ?? 4}
      aria-valuenow={ariaNow ?? chapter}
      aria-valuetext={ariaText ?? t("{name}, part {chapter} of 4", { name: t(ONBOARDING_CHAPTERS[chapter - 1]), chapter })}
      data-testid={testId}
      data-chapter={chapter}
    >
      {ONBOARDING_CHAPTERS.map((name, i) => {
        const done = i < chapter - 1;
        const current = i === chapter - 1;
        const scale = done ? 1 : current ? f : 0;
        return (
          <i key={name} className="onb-seg" aria-hidden="true" data-state={done ? "done" : current ? "current" : "todo"}>
            <b className={current && fillClassName ? `onb-fill ${fillClassName}` : "onb-fill"} style={{ transform: `scaleX(${scale})` }} />
          </i>
        );
      })}
      {srText ? <span className="ms-sr-only">{srText}</span> : null}
    </span>
  );
}
