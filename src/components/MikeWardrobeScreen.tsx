import { useId, useRef, useState, type KeyboardEvent } from "react";
import { todayKey } from "../lib/dates";
import { getWeekStartKey } from "../lib/weeklyMealPlan";
import { FieldIcon } from "./ui/FieldIcon";
import { MikeMascot } from "./motion/MikeMascot";
import { useMikeCustomizationOptional } from "../state/MikeCustomizationContext";
import {
  MIKE_THEMES,
  MIKE_GLASSES,
  MIKE_ACCESSORIES,
  DEFAULT_MIKE_APPEARANCE,
  findMikeTheme,
  getMikeGoals,
  type EvaluateGoalsInput,
} from "../lib/mikeCustomization";
import "../styles/mike-wardrobe.css";

export function GemIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <polygon points="12,2 22,9 12,22 2,9" fill="#D98A1C" stroke="#B86D0B" strokeWidth={1.5} />
      <polygon points="12,2 17,9 12,22" fill="#F7C45F" opacity={0.7} />
    </svg>
  );
}

const TABS = [
  { id: "themes", label: "Themes", items: MIKE_THEMES, key: "themeId" },
  { id: "glasses", label: "Glasses", items: MIKE_GLASSES, key: "glassesId" },
  { id: "accessories", label: "Accessories", items: MIKE_ACCESSORIES, key: "accessoryId" },
] as const;

export function MikeWardrobeScreen({
  onBack,
  goalsInput = { diary: [], todayKey: todayKey(), weekStartKey: getWeekStartKey(0) },
}: {
  onBack?: () => void;
  goalsInput?: EvaluateGoalsInput;
}) {
  const ctx = useMikeCustomizationOptional();
  const appearance = ctx?.state.appearance ?? DEFAULT_MIKE_APPEARANCE;
  const gems = ctx?.state.gems ?? 0;
  const [tabIndex, setTabIndex] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabsId = useId();
  const { items, key } = TABS[tabIndex];
  const goals = getMikeGoals({ ...goalsInput, awardedReceipts: ctx?.state.awardedReceipts });
  const look = [
    findMikeTheme(appearance.themeId).label,
    MIKE_GLASSES.find(({ id }) => id === appearance.glassesId)?.label,
    MIKE_ACCESSORIES.find(({ id }) => id === appearance.accessoryId)?.label,
  ].filter(Boolean).join(" · ");

  const navigateTabs = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const last = TABS.length - 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? last
      : (tabIndex + (event.key === "ArrowLeft" ? last : 1)) % TABS.length;
    setTabIndex(next);
    tabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="mike-wardrobe" data-testid="mike-wardrobe">
      <header className="mike-wardrobe-header">
        <button type="button" className="mike-wardrobe-back" onClick={onBack} aria-label="Back" data-testid="wardrobe-back">
          <FieldIcon name="arrow" size={20} />
        </button>
        <h1>Mike’s Wardrobe</h1>
        <span className="mike-wardrobe-gem-pill" data-testid="wardrobe-gem-balance" aria-label={`${gems} gems`}>
          <GemIcon /> {gems}
        </span>
      </header>

      <div className="mike-wardrobe-stage">
        <MikeMascot size={120} pose="smile" />
        <p className="mike-wardrobe-look">{look}</p>
        <p>Earn gems by logging meals, hitting protein targets, and building streaks.</p>
      </div>

      <section className="mike-goals-list" data-testid="mike-goals-list" aria-label="Mike’s Goals">
        <h2>Mike’s Goals</h2>
        {goals.map(({ id, title, earned, gems: reward, current, required, unit }) => {
          const measured = current != null && required != null;
          const progress = measured ? Math.min(current / required, 1) : 0;
          const caption = id === "weekly-plan" && earned ? "1 / 1 week" : measured
            ? `${Math.min(current, required).toLocaleString(undefined, { maximumFractionDigits: 1 })} / ${required.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`
            : required == null ? "Set a protein target in Nutrition profile" : "Complete protein data needed";
          return (
            <article key={id} className="mike-goal-row">
              <div className="mike-goal-info">
                <h3>{title}</h3>
                {measured || earned ? (
                  <div className="mike-goal-progress" aria-hidden="true">
                    <span style={{ transform: `scaleX(${id === "weekly-plan" && earned ? 1 : progress})` }} />
                  </div>
                ) : null}
                <p>{caption}</p>
              </div>
              <span className={`mike-goal-badge${earned ? " is-earned" : ""}`}>
                {earned ? "Earned ✓" : `+${reward} gems`}
              </span>
            </article>
          );
        })}
      </section>

      <div ref={tabsRef} className="mike-wardrobe-tabs" role="tablist" aria-label="Cosmetics" onKeyDown={navigateTabs}>
        {TABS.map(({ id, label }, index) => (
          <button type="button" role="tab" key={id} id={`${tabsId}-${id}`}
            aria-selected={index === tabIndex} aria-controls={`${tabsId}-panel`}
            tabIndex={index === tabIndex ? 0 : -1}
            onClick={() => setTabIndex(index)} data-testid={`wardrobe-tab-${id}`}
          >{label}</button>
        ))}
      </div>

      <div className="mike-cosmetic-grid" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${TABS[tabIndex].id}`}>
        {items.map((item) => {
          const equipped = appearance[key] === item.id;
          const unlocked = item.cost === 0 || ctx?.state.unlockedIds.includes(item.id);
          const label = equipped ? "Equipped" : unlocked ? "Equip" : `Unlock · ${item.cost} gems`;
          return (
            <article key={item.id} className="mike-cosmetic-card" data-testid={`cosmetic-card-${item.id}`}>
              <MikeMascot size={48} pose="smile" appearanceOverride={{ [key]: item.id }} />
              <h3>{item.label}</h3>
              <button type="button" className="mike-cosmetic-action" disabled={equipped || !ctx || (!unlocked && gems < item.cost)}
                aria-label={`${label} · ${item.label}`}
                onClick={() => unlocked ? ctx?.equipCosmetic(item.id) : ctx?.unlockCosmetic(item.id)}
              >{label}</button>
            </article>
          );
        })}
      </div>
    </div>
  );
}
