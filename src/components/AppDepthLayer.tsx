import { useGlassRefractionSync } from "../lib/useGlassRefraction";

/** The app's depth layer is pure CSS (body::before / body::after in styles/app-depth.css, behind
 *  everything). This component is its only runtime part: it keeps the refraction layers of the
 *  fixed glass chrome aligned with the glows. It renders nothing. */
export function AppDepthLayer() {
  useGlassRefractionSync();
  return null;
}
