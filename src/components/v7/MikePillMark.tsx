/* Sprig, Mike's logo: the face on the app icon. The same paths as assets/mike-mark.svg, which the launch screen and
 * splash use. Every place in the app that shows the logo draws these. No ids or defs, so they are safe to repeat. */
export const SPRIG_BODY = (
  <path d="M53.55 91.035C71.2949 91.035 85.68 77.8487 85.68 61.5825C85.68 45.3163 71.2949 32.13 53.55 32.13C35.8051 32.13 21.42 45.3163 21.42 61.5825C21.42 77.8487 35.8051 91.035 53.55 91.035Z" fill="#34D399" />
);
export const SPRIG_LEAF = (
  <>
    <path d="M53.55 33.4687V26.775" stroke="#1E9E6C" strokeWidth="4" strokeLinecap="round" />
    <path d="M53.55 29.4525C42.84 29.4525 37.485 22.7587 38.8237 14.7262C47.5256 14.7262 53.55 20.7506 53.55 29.4525Z" fill="#B5E04B" />
    <path d="M53.55 29.4525C63.5906 29.4525 69.615 22.7587 68.2762 14.7262C59.5744 14.7262 53.55 20.7506 53.55 29.4525Z" fill="#5EDB98" />
  </>
);
export const SPRIG_FACE = (
  <>
    <path d="M39.4931 63.2559C41.7244 59.9091 43.9556 59.9091 46.1869 63.2559" stroke="#1A1A1A" strokeWidth="3" strokeLinecap="round" />
    <path d="M60.9131 63.2559C63.1444 59.9091 65.3756 59.9091 67.6069 63.2559" stroke="#1A1A1A" strokeWidth="3" strokeLinecap="round" />
    <path d="M34.8075 72.6272C36.4711 72.6272 37.8197 71.2786 37.8197 69.615C37.8197 67.9514 36.4711 66.6028 34.8075 66.6028C33.1439 66.6028 31.7953 67.9514 31.7953 69.615C31.7953 71.2786 33.1439 72.6272 34.8075 72.6272Z" fill="#FF7A8A" opacity="0.85" />
    <path d="M72.2925 72.6272C73.9561 72.6272 75.3047 71.2786 75.3047 69.615C75.3047 67.9514 73.9561 66.6028 72.2925 66.6028C70.6289 66.6028 69.2803 67.9514 69.2803 69.615C69.2803 71.2786 70.6289 72.6272 72.2925 72.6272Z" fill="#FF7A8A" opacity="0.85" />
    <path d="M46.8563 69.615C51.3188 76.755 55.7813 76.755 60.2438 69.615H46.8563Z" fill="#1A1A1A" />
    <path d="M50.2031 74.97C52.4344 73.6312 54.6656 73.6312 56.8969 74.97C54.6656 77.2012 52.4344 77.2012 50.2031 74.97Z" fill="#FF6B5E" />
  </>
);

export function MikePillMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="13.5 12.5 80 80" fill="none" aria-hidden="true" focusable="false">
      {SPRIG_BODY}
      {SPRIG_LEAF}
      {SPRIG_FACE}
    </svg>
  );
}
