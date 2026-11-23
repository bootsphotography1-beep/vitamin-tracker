import { useId, type CSSProperties } from "react";
import mascotHeroUrl from "../../assets/mike-mascot-hero.jpg";

/* Mike — Complete-M nutrition & micronutrient mascot.
 *
 * Hero / stage renders (size >= 120) showcase the bespoke studio-illustrated
 * 3D Complete-M artwork (Teal Protein -> Amber Carbs -> Coral Fat, round
 * glasses, botanical sprout, glowing illuminated legs, micronutrient pips)
 * layered with subtle CSS-animated leg illumination and gentle float.
 *
 * Compact header renders (size < 120) use a crisp minimal Complete-M geometric
 * emblem with lit legs that hop on save/scroll. */

export interface MikeMascotProps {
  /* Expressions */
  blink?: number;
  lookX?: number;
  lookY?: number;
  mouthOpen?: number;

  /* Movement (degrees / pixels) */
  leftArmAngle?: number;
  rightArmAngle?: number;
  sproutAngle?: number;
  bodyY?: number;
  bodyScale?: number;
  leftLegAngle?: number;
  rightLegAngle?: number;

  /* Colors */
  mint?: string;
  lime?: string;
  coral?: string;
  navy?: string;

  /* Options */
  glasses?: boolean;
  shadow?: boolean;
  background?: string;
  size?: number;
  className?: string;
  pose?: "rest" | "walk" | "celebrate";
}

export const MIKE_LEFT_HIP = { x: 224, y: 368 };
export const MIKE_RIGHT_HIP = { x: 262, y: 368 };
export const MIKE_BODY_PIVOT = { x: 250, y: 275 };

export function MikeMascot({
  size = 400,
  className,
  pose = "rest",
}: MikeMascotProps) {
  const gradId = useId();
  const rootClass = ["mike-mascot", `mike-mascot--${pose}`, className]
    .filter(Boolean)
    .join(" ");

  if (size >= 120) {
    return (
      <div
        className={`${rootClass} mike-mascot-studio`}
        role="img"
        aria-label="Mike complete-M nutrition mascot with illuminated legs and micronutrient pips"
        data-mike-pose={pose}
        style={{ width: "100%", height: "100%" }}
      >
        <img
          src={mascotHeroUrl}
          alt=""
          className="mike-mascot-studio-img"
          decoding="async"
        />
        <span className="mike-leg mike-leg-left mike-leg-glow mike-leg-glow--coral" data-mike-part="left-leg" aria-hidden="true" />
        <span className="mike-leg mike-leg-right mike-leg-glow mike-leg-glow--emerald" data-mike-part="right-leg" aria-hidden="true" />
        <span className="mike-micro-pip mike-micro-pip--1" aria-hidden="true" />
        <span className="mike-micro-pip mike-micro-pip--2" aria-hidden="true" />
        <span className="mike-micro-pip mike-micro-pip--3" aria-hidden="true" />
      </div>
    );
  }

  return (
    <svg
      className={`${rootClass} mike-mascot-mark`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Mike nutrition mascot"
      data-mike-pose={pose}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="30%" x2="100%" y2="30%">
          <stop offset="0%" stopColor="#148A7E" />
          <stop offset="50%" stopColor="#F0A838" />
          <stop offset="100%" stopColor="#E85D4A" />
        </linearGradient>
      </defs>
      {/* Illuminated energized legs */}
      <g className="mike-legs" data-mike-part="legs">
        <rect className="mike-leg mike-leg-left" data-mike-part="left-leg" x="15" y="45" width="7" height="12" rx="3.5" fill="#FF735E" />
        <rect className="mike-leg mike-leg-right" data-mike-part="right-leg" x="42" y="45" width="7" height="12" rx="3.5" fill="#22C493" />
      </g>
      {/* Complete geometric capital M body */}
      <path
        data-mike-part="body"
        d="M11 45 V19 C11 14.5 14.5 12 18.5 12 C21.5 12 23.8 13.8 25.5 16.8 L32 28.5 L38.5 16.8 C40.2 13.8 42.5 12 45.5 12 C49.5 12 53 14.5 53 19 V45 C53 48 50.5 50 47.5 50 C44.5 50 42 48 42 45 V29.5 L35.2 40.5 C33.7 42.8 30.3 42.8 28.8 40.5 L22 29.5 V45 C22 48 19.5 50 16.5 50 C13.5 50 11 48 11 45 Z"
        fill={`url(#${gradId})`}
      />
      {/* Botanical sprout */}
      <path d="M44 12 C44 7 49 5 53 6 C52 10 48 12.5 44 12 Z" fill="#22B87E" />
      {/* Friendly round glasses & eyes */}
      <g stroke="#141B1F" strokeWidth="2.2" fill="none">
        <circle cx="25.5" cy="25" r="5" fill="#FFFFFF" fillOpacity="0.92" />
        <circle cx="38.5" cy="25" r="5" fill="#FFFFFF" fillOpacity="0.92" />
        <path d="M30.5 25 H33.5" />
      </g>
      <circle cx="25.5" cy="25" r="2.1" fill="#141B1F" />
      <circle cx="38.5" cy="25" r="2.1" fill="#141B1F" />
    </svg>
  );
}

export default MikeMascot;

export type MikeMascotStyle = CSSProperties;
