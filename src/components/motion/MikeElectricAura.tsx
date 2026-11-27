import "../../styles/mike-delight-motion.css";

interface MikeElectricAuraProps {
  variant?: "button" | "ring";
  active?: boolean;
}

function Bolt({ edge }: { edge: "lead" | "trail" | "top" }) {
  return (
    <svg className={`mike-aura-bolt mike-aura-bolt--${edge}`} viewBox="0 0 12 20" aria-hidden="true" focusable="false">
      <path d="M7.4 0.6 1.2 11.5h3.4L3.9 19.4l6.7-11.2H6.9Z" fill="var(--mike-delight-sky)" stroke="#7dd3fc" strokeWidth=".6" />
    </svg>
  );
}

/** Decorative lightning for primary actions and a spark around an active streak. */
export function MikeElectricAura({ variant = "button", active = true }: MikeElectricAuraProps) {
  if (!active) return null;
  if (variant === "ring") {
    return (
      <svg className="mike-aura-ring" viewBox="0 0 36 36" width="36" height="36" aria-hidden="true" focusable="false">
        <circle cx="18" cy="18" r="16" fill="none" stroke="var(--mike-delight-ocean)" strokeOpacity=".4" strokeWidth="1.4" strokeDasharray="1.5 4.5" />
        <g className="mike-aura-orbiter">
          <path d="M18 2A16 16 0 0 1 34 18" fill="none" stroke="var(--mike-delight-ocean)" strokeWidth="2" strokeLinecap="round" strokeDasharray="22 3" />
          <circle cx="18" cy="2" r="2.2" fill="var(--mike-delight-mint)" />
        </g>
      </svg>
    );
  }

  return (
    <span className="mike-aura mike-aura--button" aria-hidden="true">
      <Bolt edge="lead" />
      <Bolt edge="trail" />
      <Bolt edge="top" />
      <span className="mike-aura-sweep" />
    </span>
  );
}
