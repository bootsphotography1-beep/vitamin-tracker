import "../../styles/icons.css";

export type IconName =
  | "photo"
  | "train" | "gift" | "trophy" | "timer" | "today" | "trends" | "mike" | "you" | "plus" | "search" | "barcode" | "camera" | "mic" | "quickLog" | "custom" | "library" | "history" | "energy"
  | "breakfast" | "lunch" | "dinner" | "snacks" | "mealGeneric" | "edit" | "copy" | "trash" | "more" | "close" | "back" | "chevronLeft" | "chevronRight" | "chevronDown" | "check" | "info" | "warning"
  | "synced" | "syncing" | "offline" | "error" | "lock" | "account" | "reminders" | "rhythm" | "timing" | "education" | "help" | "export" | "appearance" | "trendUp" | "trendDown" | "steady" | "calendar" | "weight" | "water" | "sleep"
  | "minus" | "leaf" | "user" | "sunrise" | "sun" | "moon" | "spark" | "arrow" | "arrowUp" | "heart" | "target" | "external" | "home" | "mikeChat" | "book" | "scale" | "sound" | "scan" | "flame" | "download" | "upload" | "play" | "chevronUp" | "flashlight" | "keypad" | "syringe" | "pill" | "globe" | "signOut" | "bell" | "reorder" | "swap" | "hurt";

const paths: Record<IconName, string> = {
  signOut: "M10 4H5v16h5 M15 8l4 4-4 4 M19 12H9",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z M10 21h4",
  train: "M2 10v4 M5 7v10 M8 6v12 M8 12h8 M16 6v12 M19 7v10 M22 10v4",
  gift: "M3 10h18v11H3z M2 7h20v3H2z M12 7v14 M12 7C4 8 5 1 8 2q3 0 4 5C20 8 19 1 16 2q-3 0-4 5",
  trophy: "M7 3h10v6a5 5 0 0 1-10 0z M7 5H3q0 6 5 6 M17 5h4q0 6-5 6 M12 14v6 M8 21h8",
  timer: "M10 2h4 M12 6a8 8 0 1 0 .01 0 M12 9v5 M18 8l2-2",
  today: "M3.5 10.5 12 4l8.5 6.5V20H3.5z M9 20v-6h6v6",
  home: "M4 11 12 4.5 20 11v9h-6v-6h-4v6H4z",
  trends: "M4 19h16 M6 16l4-5 3 2 5-7",
  trendUp: "M4 17l6-6 4 3 6-8 M14 6h6v6",
  trendDown: "M4 7l6 6 4-3 6 8 M14 18h6v-6",
  steady: "M4 12h16",
  mike: "M4 5h16v12H9l-5 4z M8 13V9l3 2 3-2v4",
  mikeChat: "M4 5h16v12H9l-5 4z M8 10h8 M8 13h5",
  you: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4.5 20c.7-3.2 3.5-5 7.5-5s6.8 1.8 7.5 5",
  plus: "M12 5v14 M5 12h14",
  minus: "M5 12h14",
  search: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14z M16.5 16.5 21 21",
  barcode: "M4 8V5h3 M17 5h3v3 M20 16v3h-3 M7 19H4v-3 M8 9v6 M11 8v8 M14 9v6 M17 8v8",
  scan: "M5 9V5h4 M15 5h4v4 M19 15v4h-4 M9 19H5v-4 M8 12h8",
  camera: "M4 8h3l2-2h6l2 2h3v12H4z M15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  photo: "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z M3 16l5-5 5 5 3-3 5 5 M16.5 8.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0",
  mic: "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M19 11a7 7 0 0 1-14 0 M12 18v4 M9 22h6",
  quickLog: "M13 2 4 14h7l-1 8 10-13h-7z",
  custom: "M5 4h14v16H5z M8 8h8 M8 12h5 M8 16h7",
  library: "M4 5h6a2 2 0 0 1 2 2v13a3 3 0 0 0-3-3H4z M20 5h-6a2 2 0 0 0-2 2v13a3 3 0 0 1 3-3h5z",
  book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z M5 17a3 3 0 0 1 3-3h11 M8 8h7",
  history: "M3 12a9 9 0 1 1 2.8 6.5M3 5v7h7m2-5v5l3 2",
  breakfast: "M4 18h16 M7 18a5 5 0 0 1 10 0 M12 4v3 M6 9l2 2 M18 9l-2 2",
  lunch: "M12 5v2 M12 17v2 M5 12h2 M17 12h2 M7 7l1.5 1.5 M15.5 15.5 17 17 M17 7l-1.5 1.5 M8.5 15.5 7 17 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  dinner: "M20 15A8 8 0 0 1 9 4a8 8 0 1 0 11 11z",
  // v7 snack glyph: a cookie (replaces the old asterisk)
  /* Any meal the person added: a plate (ring and centre). */
  mealGeneric: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  snacks: "M12 3a9 9 0 1 0 9 9 4 4 0 0 1-5-5 4 4 0 0 1-4-4z M8.7 9.4h.01 M12.6 13.8h.01 M8.4 14.6h.01 M15.6 16.8h.01",
  energy: "M13 2c1 4-3 5-3 9 0 2 1 3 2 3 2 0 3-2 3-4 3 3 4 5 3 8a7 7 0 0 1-14-2c0-5 4-9 9-14z",
  flame: "M12 3c2 3-1 5 1 7 1-1 2-2 2-4 4 3 6 7 4 11-1 3-4 5-7 4-4-1-6-4-5-8 .5-3 3-6 5-10z M12 13c-2 2-2 3-1 5 .5 1 2 1 3 0 1-1 0-3-2-5z",
  edit: "M4 16.5V20h3.5L19 8.5 15.5 5 4 16.5z M13.5 7l3.5 3.5",
  copy: "M9 9h10v12H9z M5 15H4V4h11v1",
  trash: "M4 7h16 M10 11v6 M14 11v6 M6 7l1 14h10l1-14 M9 7V4h6v3",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  close: "M18 6 6 18 M6 6l12 12",
  back: "m15 18-6-6 6-6",
  chevronLeft: "m14 18-6-6 6-6",
  chevronRight: "m10 18 6-6-6-6",
  chevronDown: "m6 9 6 6 6-6",
  chevronUp: "m6 15 6-6 6 6",
  arrow: "M5 12h14 M13 6l6 6-6 6",
  arrowUp: "M12 19V5m-6 6 6-6 6 6",
  check: "m5 12 4 4L19 6",
  info: "M12 11v6 M12 7h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  warning: "M12 3 2.8 20h18.4L12 3z M12 9v5 M12 17h.01",
  synced: "M5 12l4 4L19 6",
  syncing: "M20 7v5h-5 M4 17v-5h5 M5.5 9A7 7 0 0 1 18 6l2 2 M4 16l2 2a7 7 0 0 0 12.5-3",
  offline: "M3 3l18 18 M8.5 8.5A5 5 0 0 0 5 13 M19 13a7 7 0 0 0-1-3 M2 20h20",
  error: "M12 8v5 M12 17h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  lock: "M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4",
  account: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  reminders: "M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  rhythm: "M4 12h3l2-6 5 12 3-6h3",
  timing: "M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  education: "M3 6h18v13H3z M7 10h10 M7 14h7",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M9.5 9a2.6 2.6 0 1 1 4.7 1.5c-1.3 1.1-2.2 1.3-2.2 3 M12 17h.01",
  export: "M12 3v12 M7 10l5 5 5-5 M5 20h14",
  download: "M12 3v12 M7 10l5 5 5-5 M5 20h14",
  upload: "M12 15V3 M7 8l5-5 5 5 M5 20h14",
  appearance: "M12 3a9 9 0 1 0 0 18z M12 3v18",
  calendar: "M4 6h16v15H4z M4 10h16 M8 3v5 M16 3v5",
  weight: "M4 7h16 M12 7v3 M6 10h12l1.5 10h-15z M10 15h4",
  scale: "M12 4v15 M6 7h12 M7 7l-4 7h8L7 7z M17 7l-4 7h8l-4-7z M8 20h8",
  water: "M12 3c-3 5-6 8-6 12a6 6 0 0 0 12 0c0-4-3-7-6-12z",
  sleep: "M18 4a7 7 0 1 0 2 13 8 8 0 1 1-2-13z M18 3v3 M16.5 4.5h3",
  sunrise: "M3 18h18 M7 18a5 5 0 0 1 10 0 M12 6v3",
  sun: "M12 3v2 M12 19v2 M3 12h2 M19 12h2 M6 6l2 2 M16 16l2 2 M18 6l-2 2 M8 16l-2 2 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  moon: "M20 15A8 8 0 0 1 9 4a8 8 0 1 0 11 11z",
  spark: "M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z",
  leaf: "M4 20c0-8 5-14 15-15 1 9-4 15-11 13 M7 17l8-7",
  heart: "M20 8c0 4-8 9-8 9S4 12 4 8a4 4 0 0 1 8-1 4 4 0 0 1 8 1z",
  target: "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0z M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
  external: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6 M15 3h6v6 M10 14 21 3",
  sound: "M4 9.5h3.5L12 6v12l-4.5-3.5H4z M15.5 9a4 4 0 0 1 0 6",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3.5 9h17 M3.5 15h17 M12 3c-2.4 2.5-3.6 5.5-3.6 9s1.2 6.5 3.6 9 M12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9",
  play: "M8 5.5v13l10-6.5z",
  flashlight: "M7 3h10v4l-3 4v10h-4V11L7 7z M7 7h10 M12 14v2",
  keypad: "M6 5h.01 M12 5h.01 M18 5h.01 M6 10h.01 M12 10h.01 M18 10h.01 M6 15h.01 M12 15h.01 M18 15h.01 M12 20h.01",
  // A dose pen or syringe: plunger, flange, barrel, needle.
  syringe: "M12 2v4 M9 6h6 M8 8h8v6a4 4 0 0 1-8 0z M12 18v3 M10 11h4",
  // A capsule on the diagonal, split across its middle (Log Supplement).
  pill: "M10.97 17.97 17.97 10.97a3.5 3.5 0 0 0-4.95-4.95L6.03 13.03a3.5 3.5 0 0 0 4.95 4.95z M9.5 9.5l5 5",
  // An arrow up beside an arrow down (Reorder).
  reorder: "M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4",
  // Two opposing horizontal arrows (Swap exercise).
  swap: "M4 8h13 M14 5l3 3-3 3 M20 16H7 M10 13l-3 3 3 3",
  // An adhesive bandage on the diagonal, centre pad and wing perforations (This hurt).
  hurt: "M4.4 12.6l8.2-8.2a4.95 4.95 0 0 1 7 7l-8.2 8.2a4.95 4.95 0 0 1-7-7z M8.5 8.5l7 7 M12 10v.01 M14 12v.01 M10 12v.01 M12 14v.01",
};

export type IconSize = 16 | 20 | 24;

/** Shared glyphs use one of the three canonical optical sizes. */
export function Icon({ name, size = 20, className, filled = false }: { name: IconName; size?: IconSize; className?: string; filled?: boolean }) {
  return <svg className={className} aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
