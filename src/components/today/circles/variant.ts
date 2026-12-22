/** Scaffold only (Fin picks one of three, 2026-12-22): which circle row Today shows. Open the dev app with
 *  `?todayRows=v1`, `v2` or `v3`; anything else, and every production build, keeps the shipped columns. */
export type CircleRowVariant = "v1" | "v2" | "v3";

export function circleRowVariant(): CircleRowVariant | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const asked = new URLSearchParams(window.location.search).get("todayRows");
  return asked === "v1" || asked === "v2" || asked === "v3" ? asked : null;
}
