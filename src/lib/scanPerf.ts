// Dev-only timing marks for the barcode scan path.
//
// Inert in production: `import.meta.env.DEV` is replaced with `false` at build
// time, so every call returns on its first line. Marks are named stages and a
// millisecond clock only — never a barcode, a food, a nutrient or any health or
// GLP-1 value — and they are kept in memory (and in the browser's Performance
// timeline). Nothing here touches the network, PostHog, Superwall or any other
// analytics path.
//
// Read them in a dev build with `window.__mikeScanMarks` or
// `performance.getEntriesByType("mark")` filtered on the `mike:scan:` prefix.

export interface ScanMark {
  name: string;
  /** performance.now() when the mark was taken. */
  at: number;
}

type MarkHost = typeof globalThis & { __mikeScanMarks?: ScanMark[] };

const MAX_MARKS = 400;

function enabled(): boolean {
  try {
    // A production build replaces this with a literal `false`. Accept only an
    // explicit "on" so a stringly-typed env value can never switch marks on.
    const dev = (import.meta as unknown as { env?: { DEV?: boolean | string } }).env?.DEV;
    return dev === true || dev === "true";
  } catch {
    return false;
  }
}

/** Record a named stage boundary. No-op outside a dev build. */
export function scanMark(name: string): void {
  if (!enabled()) return;
  const at = typeof performance !== "undefined" ? performance.now() : Date.now();
  const host = globalThis as MarkHost;
  const marks = (host.__mikeScanMarks ??= []);
  if (marks.length >= MAX_MARKS) marks.shift();
  marks.push({ name, at });
  try {
    if (typeof performance !== "undefined" && typeof performance.mark === "function") {
      performance.mark(`mike:scan:${name}`);
    }
  } catch {
    // The Performance timeline is optional.
  }
}

/** Dev helper: forget the marks of earlier scans. */
export function resetScanMarks(): void {
  if (!enabled()) return;
  (globalThis as MarkHost).__mikeScanMarks = [];
}
