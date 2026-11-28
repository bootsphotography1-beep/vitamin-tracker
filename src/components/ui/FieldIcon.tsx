const paths = {
  book: "M4 5h6a2 2 0 0 1 2 2v13a3 3 0 0 0-3-3H4z M20 5h-6a2 2 0 0 0-2 2v13a3 3 0 0 1 3-3h5z",
  chart: "M4 19V5 M4 19h16 M9 15v-4 M14 15V7 M19 15V9",
  plus: "M12 5v14M5 12h14",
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
};

export function FieldIcon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
