import React from "react";

export default function MikeMascot({
  // Expressions
  blink = 0,           // 0 = open, 1 = closed
  lookX = 0,           // -12 to 12
  lookY = 0,           // -8 to 8
  mouthOpen = 1,       // 0 to 1

  // Movement (degrees / pixels)
  leftArmAngle = 0,
  rightArmAngle = 0,
  sproutAngle = 0,
  bodyY = 0,
  bodyScale = 1,

  // Colors
  mint = "#31DEB6",
  lime = "#AFF36A",
  coral = "#FF806C",
  navy = "#102B50",

  // Options
  glasses = true,
  background = "transparent",
  size = 400,
}) {
  const transition = "transform 250ms ease";
  const rotate = (angle, x, y) =>
    `rotate(${angle} ${x} ${y})`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 500 500"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Mike nutrition mascot"
    >
      <rect width="500" height="500" fill={background} />

      {/* Shadow */}
      <ellipse
        cx="250" cy="454" rx="130" ry="12"
        fill={navy} opacity=".08"
      />

      {/* Legs */}
      <g id="legs" fill={navy}>
        <path d="M210 366 L194 430 Q190 444 205 444
                 L221 442 L239 370 Z" />
        <path d="M275 366 L296 430 Q301 444 286 444
                 L270 442 L250 370 Z" />
        <ellipse cx="201" cy="444" rx="32" ry="14" />
        <ellipse cx="290" cy="444" rx="32" ry="14" />
        <path d="M169 449 Q201 458 233 449"
              stroke="white" strokeWidth="5" fill="none" />
        <path d="M258 449 Q290 458 322 449"
              stroke="white" strokeWidth="5" fill="none" />
      </g>

      {/* Left arm */}
      <g
        id="left-arm"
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
        id="right-arm"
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
        id="body"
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
        <circle cx="402" cy="368" r="39" fill={coral} />

        {/* Sprout */}
        <g
          id="sprout"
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
        <g id="eyes">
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
        <g stroke={navy} strokeWidth="8"
           strokeLinecap="round" fill="none">
          <path d="M219 182 Q229 174 241 180" />
          <path d="M316 180 Q329 174 340 183" />
        </g>

        {/* Smile */}
        <g id="mouth">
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
          <g id="glasses" stroke={navy}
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
    </svg>
  );
}
