import type { MouseEvent } from "react";

export function setSelectionOrigin(event: MouseEvent<HTMLElement>) {
  if (!(event.target instanceof Element)) return;

  const option = event.target.closest<HTMLElement>(
    ".fm-option, .ns-choice-card, .ns-unit-tab, .mike-dropdown-menu[id^='ns-'] .mike-dropdown-option",
  );
  if (!option) return;

  const bounds = option.getBoundingClientRect();
  option.style.setProperty("--bm-tap-x", event.detail ? `${event.clientX - bounds.left}px` : "50%");
  option.style.setProperty("--bm-tap-y", event.detail ? `${event.clientY - bounds.top}px` : "50%");
}
