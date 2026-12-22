import { useCallback } from "react";
import { haptic } from "../../lib/haptics";
import { useT } from "../../i18n";
import type { FoodSearchTab } from "../../lib/search";

/** The three Orbit tabs. "my" and "meals" both land on Custom (index 2). */
const TABS = [
  { key: "all", label: "All", testId: "search-tab-all" },
  { key: "favorites", label: "Favorites", testId: "search-tab-favorites" },
  { key: "custom", label: "Custom", testId: "search-tab-custom" },
] as const;

function activeIndexFor(tab: FoodSearchTab): number {
  if (tab === "all") return 0;
  if (tab === "favorites") return 1;
  return 2; // "my" and "meals" both select Custom
}

function tabForIndex(index: number): FoodSearchTab {
  return index === 0 ? "all" : index === 1 ? "favorites" : "my";
}

/** Segmented control for the phone food search: All / Favorites / Custom.
 *  The thumb slides on transform; arrow keys move and select with a roving tabindex. */
export function OrbitSearchTabs({ tab, onChange }: { tab: FoodSearchTab; onChange: (tab: FoodSearchTab) => void }) {
  const t = useT();
  const activeIndex = activeIndexFor(tab);

  const select = useCallback(
    (index: number) => {
      const next = tabForIndex(index);
      if (next === tab) return;
      haptic("selection");
      onChange(next);
    },
    [tab, onChange],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      let next = -1;
      if (event.key === "ArrowLeft") next = (activeIndex + TABS.length - 1) % TABS.length;
      else if (event.key === "ArrowRight") next = (activeIndex + 1) % TABS.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = TABS.length - 1;
      if (next < 0) return;
      event.preventDefault();
      select(next);
      const tabs = event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
      tabs[next]?.focus();
    },
    [activeIndex, select],
  );

  return (
    <div
      className="orb-tabs"
      role="tablist"
      aria-label={t("Food search results")}
      data-testid="search-tabs"
      onKeyDown={onKeyDown}
    >
      <span
        className="orb-tabs-thumb"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
        aria-hidden="true"
      />
      {TABS.map((def, index) => (
        <button
          key={def.key}
          type="button"
          role="tab"
          id={`orb-tab-${def.key}`}
          aria-selected={activeIndex === index}
          tabIndex={activeIndex === index ? 0 : -1}
          className={`orb-tab${activeIndex === index ? " is-active" : ""}`}
          data-testid={def.testId}
          onClick={() => select(index)}
        >
          {t(def.label)}
        </button>
      ))}
    </div>
  );
}
