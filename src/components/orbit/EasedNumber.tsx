import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "../motion/useReducedMotion";

/** As long as the rings and bars beside it (orbit.css), so number, arc and bar arrive together. */
const DURATION_MS = 420;
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

/** A figure that counts to its new value on the S-curve. It is drawing only (aria-hidden): the caller also says the exact
 *  value in text. Reduce Motion shows the new value at once. */
export function EasedNumber({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  const reduced = useReducedMotion();
  const node = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  const frame = useRef(0);
  const formatRef = useRef(format);
  formatRef.current = format;
  // React writes the first value only; every later one is written here, so a render mid-count cannot jump ahead.
  const [first] = useState(() => format(value));
  useLayoutEffect(() => {
    const write = (n: number) => {
      shown.current = n;
      if (node.current) node.current.textContent = formatRef.current(n);
    };
    cancelAnimationFrame(frame.current);
    const from = shown.current;
    if (reduced || from === value || typeof requestAnimationFrame !== "function") {
      write(value);
      return;
    }
    let start = 0;
    const step = (now: number) => {
      start ||= now;
      const x = Math.min(1, (now - start) / DURATION_MS);
      write(x < 1 ? from + (value - from) * ease(x) : value);
      if (x < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [value, reduced]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return <span ref={node} className={className} aria-hidden="true">{first}</span>;
}
