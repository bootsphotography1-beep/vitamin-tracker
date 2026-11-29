import { useId, type CSSProperties } from "react";
import { normalizeMikePose, type MikePose } from "./motionModel";
import { useMikeAppearanceOptional } from "../../state/MikeCustomizationContext";
import { findMikeTheme, type MikeAppearance } from "../../lib/mikeCustomization";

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
  pose?: MikePose;
  variant?: "stage" | "wordmark";
  reactionKey?: number;
  attentive?: boolean;
  appearanceOverride?: Partial<MikeAppearance>;
}

export const MIKE_LEFT_HIP = { x: 237, y: 376 };
export const MIKE_RIGHT_HIP = { x: 301, y: 376 };
export const MIKE_BODY_PIVOT = { x: 269, y: 265 };

export type MikeMascotStyle = CSSProperties;

const LIMB = "var(--mike-mascot-limb, #102B3F)";
const SOLE = "var(--mike-mascot-sole, #8BBBAA)";

export function MikeMascot({
  size = 400,
  className,
  pose = "rest",
  variant,
  reactionKey,
  attentive,
  appearanceOverride,
}: MikeMascotProps) {
  const baseAppearance = useMikeAppearanceOptional();
  const appearance = { ...baseAppearance, ...appearanceOverride };
  const theme = findMikeTheme(appearance.themeId);
  const svgId = useId();
  const resolvedVariant = variant ?? (size < 120 ? "wordmark" : "stage");
  const mood = normalizeMikePose(pose);
  const brass = appearance.glassesId === "gold-rim";
  const shades = appearance.glassesId === "shades";
  const square = appearance.glassesId === "square";
  const goldenSprout = appearance.accessoryId === "golden-leaf";
  const glassesStroke = brass ? 5 : resolvedVariant === "wordmark" ? 9 : 7;
  const frameColor = brass ? "#C97A16" : "#102B3F";
  const sproutDark = goldenSprout ? "#D98A1C" : theme.sproutDark;
  const sproutLight = goldenSprout ? "#F7C45F" : theme.sproutLight;

  let viewBox = "93 45 370 426";
  if (resolvedVariant === "wordmark") viewBox = "121 49 310 412";
  else if (mood === "thumbs-up") viewBox = "72 45 440 426";

  const rootClass = ["mike-mascot", `mike-mascot--${pose}`, `mike-mascot--mood-${mood}`, `mike-mascot--${resolvedVariant}`, className].filter(Boolean).join(" ");

  const svgProps: Record<string, unknown> = {
    id: svgId,
    className: rootClass,
    viewBox,
    role: resolvedVariant === "wordmark" ? undefined : "img",
    "aria-label": resolvedVariant === "wordmark" ? undefined : "Mike nutrition mascot",
    "aria-hidden": resolvedVariant === "wordmark" ? true : undefined,
    "data-mike-pose": pose,
    "data-mike-mood": mood,
    "data-mike-attentive": attentive || undefined,
    "data-mike-variant": resolvedVariant,
    preserveAspectRatio: "xMidYMid meet",
  };
  if (resolvedVariant === "wordmark") {
    svgProps.width = size;
    svgProps.height = size;
  } else if (size !== undefined) {
    svgProps.width = size;
    svgProps.height = size;
  }

  const miniTu = resolvedVariant === "wordmark";

  return (
    <svg {...svgProps}>
      <g className="mike-figure" data-mike-part="figure">
        {/* 1. legs */}
        <g className="mike-legs" data-mike-part="legs">
          <g className="mike-leg mike-leg-left" data-mike-part="left-leg">
            <path d="M237 376 Q235 403 232 430" fill="none" stroke={LIMB} strokeWidth={17} strokeLinecap="round" strokeLinejoin="round" />
            <path d="M249 425 Q237 417 224 421 Q202 425 200 442 Q200 455 217 456 H251 Q264 456 264 444 Q263 433 249 425 Z" fill={LIMB} />
            <path d="M212 443 H250" fill="none" stroke={SOLE} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
          </g>
          <g className="mike-leg mike-leg-right" data-mike-part="right-leg">
            <path d="M301 376 Q303 403 306 430" fill="none" stroke={LIMB} strokeWidth={17} strokeLinecap="round" strokeLinejoin="round" />
            <path d="M289 425 Q301 417 314 421 Q336 425 338 442 Q338 455 321 456 H287 Q274 456 274 444 Q275 433 289 425 Z" fill={LIMB} />
            <path d="M288 443 H326" fill="none" stroke={SOLE} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
        {/* 2. left arm */}
        <g className="mike-arm mike-arm-left" data-mike-part="left-arm">
          <path d="M152 288 Q126 306 113 331" fill="none" stroke={LIMB} strokeWidth={13} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M101 332 a11 12 0 1 0 22 0 a11 12 0 1 0 -22 0 Z" fill={LIMB} />
        </g>
        {/* 3. right arm */}
        <g className="mike-arm mike-arm-right" data-mike-part="right-arm">
          <path d="M411 302 Q437 313 448 336" fill="none" stroke={LIMB} strokeWidth={13} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M437 338 a11 12 0 1 0 22 0 a11 12 0 1 0 -22 0 Z" fill={LIMB} />
        </g>
        {/* 4. thumbs-up arm */}
        <g key={mood === "thumbs-up" ? `tu-${reactionKey ?? 0}` : "tu-idle"} className="mike-arm mike-arm-thumbs-up" data-mike-part="thumbs-up">
          {miniTu ? (
            <g transform="translate(90 -14) scale(.69 .79)">
              <path d="M404 287 Q444 293 457 250" fill="none" stroke={LIMB} strokeWidth={15} strokeLinecap="round" strokeLinejoin="round" />
              <path d="M445 244 Q442 235 447 227 L453 218 L452 203 Q452 193 460 193 Q467 194 469 203 L471 214 L486 213 Q495 213 497 220 Q498 223 496 227 Q500 231 496 236 Q499 242 494 246 Q493 254 484 256 L464 257 Q450 257 445 244 Z" fill={LIMB} />
              <path d="M475 228 H489 M475 238 H489" fill="none" stroke={SOLE} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ) : (
            <>
              <path d="M404 287 Q444 293 457 250" fill="none" stroke={LIMB} strokeWidth={15} strokeLinecap="round" strokeLinejoin="round" />
              <path d="M445 244 Q442 235 447 227 L453 218 L452 203 Q452 193 460 193 Q467 194 469 203 L471 214 L486 213 Q495 213 497 220 Q498 223 496 227 Q500 231 496 236 Q499 242 494 246 Q493 254 484 256 L464 257 Q450 257 445 244 Z" fill={LIMB} />
              <path d="M475 228 H489 M475 238 H489" fill="none" stroke={SOLE} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
            </>
          )}
        </g>
        {/* 5. body */}
        <g className="mike-body" data-mike-part="body">
          <path data-mike-part="body-left" d="M144 347 V220 C144 155 182 118 233 118 C254 118 269 125 280 137 Q282 139 284 137 C298 124 318 118 341 118 C394 118 419 159 419 218 V349 C437 372 423 397 400 397 C374 397 360 375 370 346 C380 319 370 279 345 279 C321 279 311 308 321 334 C336 372 322 399 296 402 C290 403 284 403 279 402 C248 401 229 400 216 376 C206 358 205 340 212 322 C222 298 211 279 191 279 C170 279 163 300 172 324 C184 357 165 380 143 380 C121 380 112 354 144 347 Z" fill={theme.bodyLeft} />
          <path data-mike-part="body-right" d="M284 137 C298 124 318 118 341 118 C394 118 419 159 419 218 V349 C437 372 423 397 400 397 C374 397 360 375 370 346 C380 319 370 279 345 279 C321 279 311 308 321 334 C336 372 322 399 296 402 C290 403 284 403 279 402 C258 400 246 374 253 347 V220 C253 187 263 158 284 137 Z" fill={theme.bodyRight} />
        </g>
        <g className="mike-outfit" data-mike-part="outfit" data-mike-outfit={appearance.outfitId}>
          {appearance.outfitId === "apron" ? <g stroke="#102B3F" strokeWidth={4} strokeLinejoin="round"><path d="M224 318 L248 306 H314 L338 318 L344 394 H218 Z" fill="#FFFDF2"/><path d="M221 322 H341 V338 H221 Z" fill="#14805A" stroke="none"/><path d="M248 352 H314 V382 H248 Z" fill="none"/><path d="M258 306 Q281 314 304 306" fill="none"/></g> : null}
          {appearance.outfitId === "scarf" ? <g stroke="#102B3F" strokeWidth={3} strokeLinejoin="round"><path d="M218 302 Q281 320 344 302 L339 326 Q281 344 223 326 Z" fill="#D94632"/><path d="M300 320 L327 325 L322 378 L296 372 Z" fill="#F7C45F"/><path d="M228 315 Q281 332 334 315" fill="none" stroke="#F7C45F" strokeWidth={5}/></g> : null}
          {appearance.outfitId === "hoodie" ? <g stroke="#102B3F" strokeWidth={4} strokeLinejoin="round"><path d="M211 318 Q239 304 258 306 Q281 316 304 306 Q325 304 349 318 L339 393 H220 Z" fill="#2B4659"/><path d="M256 307 L259 334 M306 307 L303 334" stroke="#FFFDF2" strokeWidth={5} strokeLinecap="round"/><path d="M250 356 Q281 368 312 356 L308 380 H254 Z" fill="none"/></g> : null}
          {appearance.outfitId === "jersey" ? <g stroke="#102B3F" strokeWidth={4} strokeLinejoin="round"><path d="M224 318 L252 306 H310 L338 318 L326 393 H236 Z" fill="#FFFDF2"/><path d="M254 308 L276 393 M308 308 L286 393" stroke="#14805A" strokeWidth={12}/><text x="281" y="364" textAnchor="middle" fill="#102B3F" stroke="none" fontSize="34" fontWeight="700">M</text></g> : null}
          {appearance.outfitId === "overalls" ? <g stroke="#102B3F" strokeWidth={4} strokeLinejoin="round"><path d="M230 326 H332 L326 394 H236 Z" fill="#1F4A5C"/><path d="M244 304 H266 L270 342 H246 Z M296 304 H318 L314 342 H290 Z" fill="#1F4A5C"/><circle cx="255" cy="327" r="7" fill="#E5A22E"/><circle cx="307" cy="327" r="7" fill="#E5A22E"/><path d="M258 354 H304 V380 H258 Z" fill="none"/></g> : null}
        </g>
        {/* 6. sprout */}
        {appearance.accessoryId !== "chef-hat" ? (
          <g key={mood === "thumbs-up" ? `sp-${reactionKey ?? 0}` : "sp-idle"} className="mike-sprout" data-mike-part="sprout">
            <path d="M339 126 Q343 97 324 78" fill="none" stroke={sproutDark} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
            <path d="M332 104 C306 101 294 81 299 57 C323 58 343 77 332 104 Z" fill={sproutDark} />
            <path d="M340 112 C344 89 364 73 389 78 C389 100 367 114 340 112 Z" fill={sproutLight} />
          </g>
        ) : null}
        {/* 7. glasses */}
        <g className="mike-glasses" data-mike-part="glasses" data-mike-glasses={appearance.glassesId}>
          <path d="M193 218 L185 212 M367 218 L378 212 M263 220 Q280 208 296 220" fill="none" stroke={frameColor} strokeWidth={glassesStroke} strokeLinecap="round" strokeLinejoin="round" />
          <g fill={shades ? "#173A4A" : "#FFFDF2"} stroke={frameColor} strokeWidth={glassesStroke}>
            {square ? (
              <>
                <rect x="198" y="191" width="66" height="58" rx="12" />
                <rect x="297" y="191" width="66" height="58" rx="12" />
              </>
            ) : (
              <>
                <ellipse cx="231" cy="220" rx="33" ry="31" />
                <ellipse cx="330" cy="220" rx="33" ry="31" />
              </>
            )}
          </g>
          {shades ? (
            <path d="m214 217 15-15m83 15 15-15" fill="none" stroke="#AFF0DA" strokeWidth={4} strokeLinecap="round" />
          ) : null}
        </g>
        {/* 7b. accessory */}
        <g className="mike-accessory" data-mike-part="accessory" data-mike-accessory={appearance.accessoryId}>
          {appearance.accessoryId === "headband" ? (
            <>
              <path d="M153 176 Q281 150 411 176" fill="none" stroke="#D94632" strokeWidth={16} strokeLinecap="round" />
              <path d="M153 174 Q281 148 411 174" fill="none" stroke="#FFFDF2" strokeWidth={4} strokeLinecap="round" />
            </>
          ) : null}
          {appearance.accessoryId === "chef-hat" && (
            <g fill="#FFFDF2" stroke="#102B3F" strokeWidth={4} strokeLinejoin="round">
              <path d="M251 122 246 103C219 100 216 69 240 63C250 61 261 65 266 70C273 49 308 51 314 73C349 61 363 102 332 107L327 122Z" />
              <path d="M251 121h76l-3 14h-70z" />
            </g>
          )}
        </g>
        {/* 8. cheeks */}
        <g className="mike-cheeks" data-mike-part="cheeks">
          <path d="M200 261 a13 8 0 1 0 26 0 a13 8 0 1 0 -26 0 Z" fill="#FF8C86" />
          <path d="M334 261 a13 8 0 1 0 26 0 a13 8 0 1 0 -26 0 Z" fill="#FF8C86" />
        </g>
        {/* 9. eyes */}
        <g className="mike-eyes mike-eyes--open" data-mike-part="eyes" visibility={shades ? "hidden" : undefined}>
          <path d="M220 224 a11 17 0 1 0 22 0 a11 17 0 1 0 -22 0 Z" fill="#102B3F" />
          <path d="M230.6 218 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z" fill="#FFFDF2" />
          <path d="M318 224 a11 17 0 1 0 22 0 a11 17 0 1 0 -22 0 Z" fill="#102B3F" />
          <path d="M328.6 218 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z" fill="#FFFDF2" />
        </g>
        <g className="mike-eyes mike-eyes--happy" data-mike-part="eyes-happy" visibility={shades ? "hidden" : undefined}>
          <path d="M218 225 Q231 208 244 225" fill="none" stroke="#102B3F" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M316 225 Q329 208 342 225" fill="none" stroke="#102B3F" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <g className="mike-eyes mike-eyes--chill" data-mike-part="eyes-chill" visibility={shades ? "hidden" : undefined}>
          <path d="M221 224 a10 8 0 1 0 20 0 a10 8 0 1 0 -20 0 Z" fill="#102B3F" />
          <path d="M319 224 a10 8 0 1 0 20 0 a10 8 0 1 0 -20 0 Z" fill="#102B3F" />
        </g>
        <g className="mike-eyelids mike-eyelids--chill" data-mike-part="eyelids" visibility={shades ? "hidden" : undefined}>
          <path d="M215 220 Q231 218 247 220" fill="none" stroke="#102B3F" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M313 220 Q329 218 345 220" fill="none" stroke="#102B3F" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <g className="mike-eyelids mike-eyelids--blink" data-mike-part="eyelids-blink" visibility={shades ? "hidden" : undefined}>
          <path d="M215 224 Q231 227 247 224" fill="none" stroke="#102B3F" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M313 224 Q329 227 345 224" fill="none" stroke="#102B3F" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
        </g>
        {/* 10. mouths */}
        <g className="mike-mouth mike-mouth--smile" data-mike-part="mouth">
          <path d="M254 259 Q281 269 307 258 Q304 289 281 292 Q258 289 254 259 Z" fill="#102B3F" />
          <path d="M269 284 Q281 277 293 284 Q281 293 269 284 Z" fill="#FF8C86" />
        </g>
        <g className="mike-mouth mike-mouth--grin" data-mike-part="mouth-grin">
          <path d="M250 258 Q281 268 312 258 Q310 292 281 298 Q252 292 250 258 Z" fill="#102B3F" />
          <path d="M257 261 Q282 268 305 261 L303 270 Q282 277 260 270 Z" fill="#FFFDF2" />
          <path d="M268 289 Q281 279 295 289 Q282 299 268 289 Z" fill="#FF8C86" />
        </g>
        <g className="mike-mouth mike-mouth--chill" data-mike-part="mouth-chill">
          <path d="M264 266 Q281 282 298 267" fill="none" stroke="#102B3F" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
    </svg>
  );
}

export default MikeMascot;
