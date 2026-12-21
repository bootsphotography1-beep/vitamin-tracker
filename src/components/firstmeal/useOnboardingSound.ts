import { useEffect, type RefObject } from "react";
import { cue, installSfxUnlock, preloadSfx } from "../../lib/sfx";
import { ONBOARDING_SFX, SFX_KIT, type SfxCue } from "../../lib/sfxKit";
import { t } from "../../i18n";

const CONTROL = [
  "button",
  '[role="button"]',
  '[role="radio"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="tab"]',
  "a[href]",
  'input[type="checkbox"]',
  'input[type="radio"]',
].join(", ");

/** Which sound a control makes when it is pressed (design-log 2026-12-01 ·
 *  "Onboarding sound kit"):
 *
 *   - `data-sfx="<cue>"` on the control or an ancestor wins; "none" is silent
 *     (for controls that play their own, timed cue).
 *   - choices — radios, options, switches, pressed/checked toggles, choice
 *     cards — tick: "select".
 *   - Back whooshes the other way, lower and without a haptic: "back".
 *   - primary and submit buttons carry the step forward: "advance".
 *   - everything else is a soft "tap". */
export function classifySfx(control: Element): SfxCue | null {
  const explicit = control.closest("[data-sfx]")?.getAttribute("data-sfx");
  if (explicit) return explicit === "none" || !(explicit in SFX_KIT) ? null : (explicit as SfxCue);

  const role = control.getAttribute("role");
  if (
    role === "radio" ||
    role === "option" ||
    role === "switch" ||
    role === "checkbox" ||
    role === "tab" ||
    control.hasAttribute("aria-pressed") ||
    control.hasAttribute("aria-checked") ||
    control.matches('input[type="checkbox"], input[type="radio"], .ns-choice-card, .fm-option')
  ) {
    return "select";
  }

  const label = (control.getAttribute("aria-label") ?? control.textContent ?? "").trim().toLowerCase();
  if (control.matches(".fm-back, .fm2-back, [data-testid$='-back']") || label === "back" || label === t("Back").toLowerCase()) return "back";

  if (
    control.matches(
      '[type="submit"], .fm2-primary, .fm2-journey-btn, .mike-button:not(.mike-button-quiet):not(.mike-button-secondary)',
    )
  ) {
    return "advance";
  }
  return "tap";
}

function isDisabled(control: Element): boolean {
  return (
    (control as HTMLButtonElement).disabled === true ||
    control.getAttribute("aria-disabled") === "true"
  );
}

/**
 * Sound and touch for the whole onboarding, from one place.
 *
 * One listener on the walkthrough overlay plays the cue each control calls
 * for, so every step — welcome, name, setup, first meal, account — sounds
 * and buzzes the same way without each screen wiring its own. A problem
 * (any `role="alert"` that appears with text) plays the warning tone.
 *
 * Everything loads when the walkthrough opens, so the first tap is on time.
 */
export function useOnboardingSound(root: RefObject<HTMLElement>): void {
  useEffect(() => {
    installSfxUnlock();
    preloadSfx(ONBOARDING_SFX);
  }, []);

  useEffect(() => {
    const element = root.current;
    if (!element) return;

    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest(CONTROL);
      if (!control || !element.contains(control) || isDisabled(control)) return;
      const name = classifySfx(control);
      // The shared primary Button already buzzes on press: add the sound only.
      if (name) cue(name, { haptics: !control.matches(".btn-primary") });
    };

    const announced = new WeakSet<Element>();
    const alertIn = (node: Node): Element | null => {
      if (!(node instanceof Element)) return null;
      if (node.matches('[role="alert"]')) return node;
      return node.querySelector('[role="alert"]');
    };
    const observer =
      typeof MutationObserver === "function"
        ? new MutationObserver((records) => {
            for (const record of records) {
              for (const node of Array.from(record.addedNodes)) {
                const alert = alertIn(node);
                if (alert && !announced.has(alert) && (alert.textContent ?? "").trim()) {
                  announced.add(alert);
                  cue("warning");
                  return;
                }
              }
            }
          })
        : null;

    element.addEventListener("click", onClick);
    observer?.observe(element, { childList: true, subtree: true });
    return () => {
      element.removeEventListener("click", onClick);
      observer?.disconnect();
    };
  }, [root]);
}
