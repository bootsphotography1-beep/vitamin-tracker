import type { CSSProperties } from "react";

/* Mike · the editable mascot (docs/design/mike-motion/mascot/MikeMascot.jsx).
 *
 * The owner-supplied React SVG is the authoritative production artwork: every
 * path, colour and pose control below is preserved exactly as authored.
 * Three adaptations were needed for the app:
 *
 *  1. The two legs are separate groups with a HIP PIVOT, so each leg can be
 *     swung on its own (the walk alternates them). The authored leg shapes,
 *     shoes and sole strokes are untouched — only the grouping changed.
 *  2. The shared `id` attributes became scoped class names and data
 *     attributes, so several instances can live in one document without
 *     colliding. Nothing in the artwork referenced them.
 *  3. The props are typed, and the pose (rest / walk / celebrate) is a class
 *     the scoped stylesheet drives. The component itself owns NO timing:
 *     the verified Figma timelines live in motion.css.
 *
 * The art board is 500 × 500 user units. */

export interface MikeMascotProps {
  /* Expressions */
  /** 0 = open, 1 = closed. */
  blink?: number;
  /** -12 to 12. */
  lookX?: number;
  /** -8 to 8. */
  lookY?: number;
  /** 0 to 1. */
  mouthOpen?: number;

  /* Movement (degrees / pixels) */
  leftArmAngle?: number;
  rightArmAngle?: number;
  sproutAngle?: number;
  bodyY?: number;
  bodyScale?: number;
  /** The left leg's swing, in degrees, pivoted at the hip. */
  leftLegAngle?: number;
  /** The right leg's swing, in degrees, pivoted at the hip. */
  rightLegAngle?: number;

  /* Colors */
  mint?: string;
  lime?: string;
  coral?: string;
  navy?: string;

  /* Options */
  glasses?: boolean;
  /** The soft shadow on the floor. Off when the ground is drawn separately
   *  (the launch intro and the header rail). */
  shadow?: boolean;
  background?: string;
  size?: number;
  /** Extra classes on the root <svg>. */
  className?: string;
  /** The animation pose. The stylesheet owns every duration. */
  pose?: "rest" | "walk" | "celebrate";
}

/** The hip pivots in art-board units, taken from the authored leg paths. */
export const MIKE_LEFT_HIP = { x: 224, y: 368 };
export const MIKE_RIGHT_HIP = { x: 262, y: 368 };
/** The body pivot — the same point the authored body scale uses. */
export const MIKE_BODY_PIVOT = { x: 250, y: 275 };

const rotate = (angle: number, x: number, y: number) => `rotate(${angle} ${x} ${y})`;

export function MikeMascot({
  // Expressions
  blink = 0,
  lookX = 0,
  lookY = 0,
  mouthOpen = 1,

  // Movement (degrees / pixels)
  leftArmAngle = 0,
  rightArmAngle = 0,
  sproutAngle = 0,
  bodyY = 0,
  bodyScale = 1,
  leftLegAngle = 0,
  rightLegAngle = 0,

  // Colors
  mint = "#31DEB6",
  lime = "#AFF36A",
  coral = "#FF806C",
  navy = "#102B50",

  // Options
  glasses = true,
  shadow = true,
  background = "transparent",
  size = 400,
  className,
  pose = "rest",
}: MikeMascotProps) {
  const transition = "transform 250ms ease";
  const rootClass = ["mike-mascot", `mike-mascot--${pose}`, className]
    .filter(Boolean)
    .join(" ");

  return (
    <svg
      className={rootClass}
      width={size}
      height={size}
      viewBox="0 0 500 500"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Mike nutrition mascot"
      data-mike-pose={pose}
    >
      <rect width="500" height="500" fill={background} />

      {/*
        The motion groups nest so each transform owns one axis:
          .mike-travel  the walk across the stage (horizontal)
          .mike-bob     the walk's vertical bob
          .mike-bounce  the save bounce (a squash, not a move)
        The shadow travels with Mike but never bobs or squashes: it stays on
        the floor.
      */}
      <g className="mike-travel" data-mike-part="travel">
        {/* Shadow */}
        <g className="mike-shadow" data-mike-part="shadow">
          {shadow ? <ellipse cx="250" cy="454" rx="130" ry="12" fill={navy} opacity=".08" /> : null}
        </g>

        <g className="mike-bob" data-mike-part="bob">
        <g
          className="mike-bounce"
          data-mike-part="bounce"
          style={{ transformOrigin: `${MIKE_BODY_PIVOT.x}px ${MIKE_BODY_PIVOT.y}px` }}
        >
        {/* Legs — one group each, pivoted at the hip. */}
        <g className="mike-legs" data-mike-part="legs" fill={navy}>
          <g
            className="mike-leg mike-leg-left"
            data-mike-part="left-leg"
            style={{ transformOrigin: `${MIKE_LEFT_HIP.x}px ${MIKE_LEFT_HIP.y}px` }}
          >
            <g transform={rotate(leftLegAngle, MIKE_LEFT_HIP.x, MIKE_LEFT_HIP.y)}>
              <path d="M210 366 L194 430 Q190 444 205 444
                       L221 442 L239 370 Z" />
              <ellipse cx="201" cy="444" rx="32" ry="14" />
              <path d="M169 449 Q201 458 233 449"
                    stroke="white" strokeWidth="5" fill="none" />
            </g>
          </g>
          <g
            className="mike-leg mike-leg-right"
            data-mike-part="right-leg"
            style={{ transformOrigin: `${MIKE_RIGHT_HIP.x}px ${MIKE_RIGHT_HIP.y}px` }}
          >
            <g transform={rotate(rightLegAngle, MIKE_RIGHT_HIP.x, MIKE_RIGHT_HIP.y)}>
              <path d="M275 366 L296 430 Q301 444 286 444
                       L270 442 L250 370 Z" />
              <ellipse cx="290" cy="444" rx="32" ry="14" />
              <path d="M258 449 Q290 458 322 449"
                    stroke="white" strokeWidth="5" fill="none" />
            </g>
          </g>
        </g>

        {/* Left arm */}
        <g
          className="mike-arm mike-arm-left"
          data-mike-part="left-arm"
          transform={rotate(leftArmAngle, 151, 286)}
          style={{ transition }}
        >
          <path
            d="M155 286 Q119 310 102 262
               Q92 241 105 230"
            stroke={navy}
            strokeWidth="19"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M94 229 Q86 212 92 195 Q97 184 106 194
               L110 215 Q132 206 135 226
               Q137 244 119 250 Q100 256 94 229Z"
            fill={navy}
          />
          <g stroke={coral} strokeWidth="7"
             strokeLinecap="round">
            <path d="M82 180 L70 166" />
            <path d="M101 175 L99 157" />
            <path d="M66 197 L49 190" />
          </g>
        </g>

        {/* Right arm */}
        <g
          className="mike-arm mike-arm-right"
          data-mike-part="right-arm"
          transform={rotate(rightArmAngle, 358, 301)}
          style={{ transition }}
        >
          <path
            d="M354 298 Q403 310 407 332
               Q415 356 390 365"
            stroke={navy}
            strokeWidth="18"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="388" cy="363" r="12" fill={navy} />
        </g>

        {/* Main body and face */}
        <g
          className="mike-lean"
          data-mike-part="lean"
          style={{ transformOrigin: `${MIKE_BODY_PIVOT.x}px ${MIKE_BODY_PIVOT.y}px` }}
        >
          <g
            className="mike-body"
            data-mike-part="body"
            transform={`translate(0 ${bodyY}) translate(250 275)
                        scale(${bodyScale}) translate(-250 -275)`}
            style={{ transition }}
          >
            {/* Left mint arch */}
            <path
              d="M144 347 V220
                 C144 155 182 118 233 118
                 C274 118 301 150 301 201
                 V348
                 C301 392 264 406 232 389
                 C207 376 203 345 212 322
                 C222 298 211 279 191 279
                 C170 279 163 300 172 324
                 C184 357 165 380 143 380
                 C121 380 112 354 144 347Z"
              fill={mint}
            />

            {/* Right lime arch */}
            <path
              d="M253 347 V220
                 C253 155 290 118 341 118
                 C394 118 419 159 419 218
                 V349
                 C437 372 423 397 400 397
                 C374 397 360 375 370 346
                 C380 319 370 279 345 279
                 C321 279 311 308 321 334
                 C336 372 319 402 291 402
                 C258 402 239 378 253 347Z"
              fill={lime}
            />

            {/* Nutrient accent */}
            <circle className="mike-accent" data-mike-part="accent" cx="402" cy="368" r="39" fill={coral} />

            {/* Sprout */}
            <g
              className="mike-sprout"
              data-mike-part="sprout"
              transform={rotate(sproutAngle, 344, 127)}
              style={{ transition }}
              fill="#43CB58"
            >
              <path d="M344 131 Q342 99 329 80"
                    stroke="#299E50" strokeWidth="9"
                    fill="none" />
              <path d="M331 105 Q295 96 307 57
                       Q343 60 331 105Z" />
              <path d="M341 117 Q352 78 387 81
                       Q387 111 341 117Z"
                    fill="#72DE4C" />
            </g>

            {/* Eyes */}
            <g className="mike-eyes" data-mike-part="eyes">
              <ellipse cx={235 + lookX} cy={222 + lookY}
                       rx="12" ry={Math.max(1, 23 * (1 - blink))}
                       fill={navy} />
              <ellipse cx={331 + lookX} cy={222 + lookY}
                       rx="12" ry={Math.max(1, 23 * (1 - blink))}
                       fill={navy} />
              {blink < 0.8 && (
                <g fill="white">
                  <circle cx={238 + lookX} cy={211 + lookY} r="4" />
                  <circle cx={334 + lookX} cy={211 + lookY} r="4" />
                </g>
              )}
            </g>

            {/* Eyebrows */}
            <g className="mike-eyebrows" data-mike-part="eyebrows" stroke={navy}
               strokeWidth="8" strokeLinecap="round" fill="none">
              <path d="M219 182 Q229 174 241 180" />
              <path d="M316 180 Q329 174 340 183" />
            </g>

            {/* Smile */}
            <g className="mike-mouth" data-mike-part="mouth">
              <path
                d={
                  mouthOpen > 0.1
                    ? `M263 256 Q283 ${257 + mouthOpen * 7}
                       303 256 Q301 ${265 + mouthOpen * 28}
                       283 ${269 + mouthOpen * 22}
                       Q265 ${265 + mouthOpen * 27} 263 256Z`
                    : "M266 261 Q283 275 300 261"
                }
                fill={mouthOpen > 0.1 ? navy : "none"}
                stroke={navy}
                strokeWidth="4"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {mouthOpen > 0.1 && (
                <ellipse cx="283" cy={279 + mouthOpen * 5}
                         rx="12" ry="6" fill={coral} />
              )}
            </g>

            {/* Glasses */}
            {glasses && (
              <g className="mike-glasses" data-mike-part="glasses" stroke={navy}
                 strokeWidth="5" fill="none">
                <rect x="200" y="193" width="68" height="62"
                      rx="25" />
                <rect x="298" y="193" width="68" height="62"
                      rx="25" />
                <path d="M268 213 Q283 204 298 213" />
                <path d="M200 212 L190 207" />
                <path d="M366 212 L377 207" />
              </g>
            )}
          </g>
        </g>
        </g>
        </g>
      </g>
    </svg>
  );
}

export default MikeMascot;

/** The stage-level CSS custom properties the artwork relies on. Typed here
 *  so a caller can set them without a cast. */
export type MikeMascotStyle = CSSProperties;
