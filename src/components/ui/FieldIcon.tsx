const paths = {
  book: "M4 5h6a2 2 0 0 1 2 2v13a3 3 0 0 0-3-3H4z M20 5h-6a2 2 0 0 0-2 2v13a3 3 0 0 1 3-3h5z",
  chart: "M4 19V5 M4 19h16 M9 15v-4 M14 15V7 M19 15V9",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  leaf: "M4 20c0-8 5-14 15-15 1 9-4 15-11 13 M7 17l8-7",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  calendar: "M4 7h16v13H4z M4 10h16 M8 4v5 M16 4v5",
  sunrise: "M3 18h18 M7 18a5 5 0 0 1 10 0 M12 6v3 M5.6 10.6l2 2 M18.4 10.6l-2 2",
  sun: "M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5 19 19 M19 5l-1.5 1.5 M6.5 17.5 5 19 M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0",
  moon: "M20 15A8 8 0 0 1 9 4a8 8 0 1 0 11 11z",
  spark: "M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z",
  check: "m5 12 4 4L19 6",
  close: "M18 6 6 18M6 6l12 12",
  arrow: "m9 18 6-6-6-6",
  arrowUp: "M12 19V5m-6 6 6-6 6 6",
  history: "M3 12a9 9 0 1 1 2.8 6.5M3 5v7h7m2-5v5l3 2",
  heart: "M20 8c0 4-8 9-8 9S4 12 4 8a4 4 0 0 1 8-1 4 4 0 0 1 8 1z",
  target: "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zm-4 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
  camera: "M4 8h3l2-2h6l2 2h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z M12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  trash: "M3 6h18 M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2 M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6 M10 11v6 M14 11v6",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3 M12 17h.01",
  external: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6 M15 3h6v6 M10 14 21 3",
  // v4 tab bar and Log sheet (03-log-search.png, v3/tabbar-3-tabs.png).
  home: "M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4v-5.5H9V20H5a1 1 0 0 1-1-1z",
  trends: "M6 19v-6 M12 19V5 M18 19v-9",
  mikeChat: "M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V17H5.5A1.5 1.5 0 0 1 4 15.5z M8.5 13V9.5l2.5 2.5 2.5-2.5V13",
  // Kitchen scale: weighing plate on top, body with a small readout.
  scale: "M4 7h16 M12 7v3 M6 10h12l1.5 10h-15z M10 15h4",
  search: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14z M16.5 16.5 21 21",
  sound: "M4 9.5h3.5L12 6v12l-4.5-3.5H4z M15.5 9a4 4 0 0 1 0 6 M18 6.5a7.5 7.5 0 0 1 0 11",
  scan: "M4 8V6a2 2 0 0 1 2-2h2 M16 4h2a2 2 0 0 1 2 2v2 M20 16v2a2 2 0 0 1-2 2h-2 M8 20H6a2 2 0 0 1-2-2v-2 M8 9v6 M12 9v6 M16 9v6",
  flame: "M12.6 2.2c.5 3.1-1.3 5.1-2.8 6.7-1.4 1.5-2.8 3.1-2.8 5.6 0 3.2 2.4 5.7 5.5 5.7 3.3 0 5.9-2.6 5.9-6.1 0-2.9-1.5-5.1-2.9-6.8-.2 1.5-1.1 2.4-2 2.9.6-2.4.5-5.3-.9-8Z",
  more: "M5 12a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0z M10.4 12a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0z M15.8 12a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0z",
  copy: "M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1",
  mic: "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v3 M8 22h8",
  download: "M12 3v12 M7 10l5 5 5-5 M5 20h14",
  upload: "M12 15V3 M7 8l5-5 5 5 M5 20h14",
};

export function FieldIcon({ name, size = 20, filled = false }: { name: keyof typeof paths; size?: number; filled?: boolean }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
