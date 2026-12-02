import { useEffect, useState } from "react";

/* Reduce Motion, read once and kept in sync with the system setting.
 *
 *  The shell, the launch intro and the dock all read the same answer, so
 *  "reduced motion" means one thing across the app: Mike stays still, the
 *  onboarding steps switch without animated travel, and the dock's pill
 *  changes place without a settle animation. */

const QUERY = "(prefers-reduced-motion: reduce)";

function prefersReduced(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(QUERY).matches;
  } catch {
    return false;
  }
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReduced);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(QUERY);
    const onChange = () => setReduced(mql.matches);
    onChange();
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    // Older engines only have the deprecated listener API.
    if (typeof mql.addListener === "function") {
      mql.addListener(onChange);
      return () => mql.removeListener(onChange);
    }
    return;
  }, []);

  return reduced;
}
