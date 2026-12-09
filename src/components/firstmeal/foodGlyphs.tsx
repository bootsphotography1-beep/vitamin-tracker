/** Mike's own food drawings (the welcome wheel and the first meal's one-tap
 *  picks). Kept free of any data import so the first-launch welcome can draw
 *  them without loading the food catalogue. */

export type FoodGlyphName =
  | "avocado"
  | "banana"
  | "egg"
  | "strawberry"
  | "broccoli"
  | "sweetPotato"
  | "orange"
  | "almonds";

export function FoodGlyph({ glyph, size = 44 }: { glyph: FoodGlyphName; size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} focusable="false" aria-hidden="true">
      {GLYPHS[glyph]}
    </svg>
  );
}

const GLYPHS: Record<FoodGlyphName, JSX.Element> = {
  avocado: (
    <>
      <path d="M24 4c-6 0-9 7-11 13-3 8-6 12-6 18 0 6 7 10 17 10s17-4 17-10c0-6-3-10-6-18C33 11 30 4 24 4z" fill="#3F6B2A" />
      <path d="M24 8c-4.5 0-6.8 5.6-8.6 10.6-2.6 7-5.4 10.6-5.4 15.6 0 4.6 5.8 7.8 14 7.8s14-3.2 14-7.8c0-5-2.8-8.6-5.4-15.6C30.8 13.6 28.5 8 24 8z" fill="#D6EC9C" />
      <circle cx="24" cy="31" r="7" fill="#8A5A3C" />
      <circle cx="21.6" cy="28.6" r="2" fill="#B57E58" />
    </>
  ),
  banana: (
    <>
      <path d="M8 11c-1 11 3 22 13 27s21 2 25-5c-7 3-15 3-22-2S10 19 8 11z" fill="#F2C230" />
      <path d="M10.5 15c1 7 5 15 13 19s15 3 20 0c-5 1-12 0-18-4S11.5 21 10.5 15z" fill="#FBE17A" />
      <path d="M7 6.5l1.8 5" fill="none" stroke="#6B4F2A" strokeWidth="3" strokeLinecap="round" />
      <circle cx="45.6" cy="33.4" r="1.6" fill="#6B4F2A" />
    </>
  ),
  egg: (
    <>
      <ellipse cx="24" cy="25" rx="15" ry="18" fill="#FFFDF6" stroke="#E6DCC4" strokeWidth="1.5" />
      <circle cx="24" cy="28" r="8.5" fill="#F7B733" />
      <circle cx="21.4" cy="25.4" r="2.4" fill="#FCD679" />
    </>
  ),
  strawberry: (
    <>
      <path d="M24 44c-8-4-15-13-15-21 0-5 4-8 8-8 3 0 5 1 7 3 2-2 4-3 7-3 4 0 8 3 8 8 0 8-7 17-15 21z" fill="#E5484D" />
      <path d="M24 17c-3-3-7-4-11-2 3 2 7 3 11 2zm0 0c3-3 7-4 11-2-3 2-7 3-11 2zm0 0c0-4 1-7 4-10" fill="#3FA34D" stroke="#3FA34D" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <g fill="#FFD9A0">
        <ellipse cx="18" cy="25" rx="1" ry="1.4" />
        <ellipse cx="24" cy="24" rx="1" ry="1.4" />
        <ellipse cx="30" cy="25" rx="1" ry="1.4" />
        <ellipse cx="21" cy="31" rx="1" ry="1.4" />
        <ellipse cx="27" cy="31" rx="1" ry="1.4" />
        <ellipse cx="24" cy="37" rx="1" ry="1.4" />
      </g>
    </>
  ),
  broccoli: (
    <>
      <path d="M20 45l2.5-15h3L28 45z" fill="#9CCB6B" />
      <g fill="#3E9B4F">
        <circle cx="15" cy="22" r="8" />
        <circle cx="33" cy="22" r="8" />
        <circle cx="24" cy="15" r="9" />
        <circle cx="24" cy="26" r="8" />
      </g>
      <g fill="#5DBB63">
        <circle cx="13" cy="19.5" r="2.6" />
        <circle cx="22" cy="12" r="3" />
        <circle cx="31" cy="19" r="2.6" />
        <circle cx="22" cy="23.5" r="2.4" />
      </g>
    </>
  ),
  sweetPotato: (
    <>
      <path d="M6 31c0-8 8-15 19-17s17 0 17 6-6 14-17 16S6 39 6 31z" fill="#C8693A" />
      <ellipse cx="40" cy="20" rx="3" ry="5" transform="rotate(-20 40 20)" fill="#F29A4A" />
      <g fill="#A8522B">
        <ellipse cx="16" cy="28" rx="1.6" ry="1" />
        <ellipse cx="24" cy="24" rx="1.6" ry="1" />
        <ellipse cx="22" cy="32" rx="1.6" ry="1" />
        <ellipse cx="30" cy="29" rx="1.6" ry="1" />
      </g>
      <path d="M6.5 33.5l-3 2" stroke="#A8522B" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  orange: (
    <>
      <circle cx="24" cy="24" r="19" fill="#F59E2B" />
      <circle cx="24" cy="24" r="15.5" fill="#FFC46B" />
      <g stroke="#F59E2B" strokeWidth="1.8" strokeLinecap="round">
        <path d="M24 10v28" />
        <path d="M10 24h28" />
        <path d="M14 14l20 20" />
        <path d="M34 14L14 34" />
      </g>
      <circle cx="24" cy="24" r="2.2" fill="#FFE2A8" />
    </>
  ),
  almonds: (
    <>
      <path d="M17 41c-6-3-8-12-5-20 2-6 6-10 8-12 2 3 4 8 4 14 0 9-3 16-7 18z" fill="#B5793F" />
      <path d="M19.5 14c1 6 1 14-2 22" stroke="#8E5A2B" strokeWidth="1.4" strokeLinecap="round" fill="none" />
      <path d="M31 43c-6-2-9-10-7-18 1.5-6 5-10 7.5-12 1.8 3.2 3.4 8.6 3 14.4-.6 8.6-1.5 14-3.5 15.6z" fill="#C98A4B" />
      <path d="M31.2 17c.6 6 .4 14-1.6 22" stroke="#8E5A2B" strokeWidth="1.4" strokeLinecap="round" fill="none" />
    </>
  ),
};
