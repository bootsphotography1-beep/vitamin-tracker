import type { CSSProperties } from "react";

/** An icon that has a light and a dark export.
 *
 *  The v4 exports are drawn with theme-specific ink, so both copies are
 *  rendered and the stylesheet shows the one that matches the active colour
 *  scheme. The artwork itself is never redrawn or substituted. */
export function ThemedIcon({
  light,
  dark,
  width,
  height,
  alt = "",
  className = "",
  style,
}: {
  light: string;
  dark: string;
  width: number;
  height: number;
  alt?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span className={`themed-icon ${className}`.trim()} style={{ width, height, ...style }}>
      <img className="themed-icon-light" src={light} alt={alt} width={width} height={height} />
      <img className="themed-icon-dark" src={dark} alt={alt} width={width} height={height} />
    </span>
  );
}
