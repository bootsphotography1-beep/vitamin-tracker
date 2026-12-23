import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import "./searchSubmit.css";

/** Rows added each time the end of a submitted list comes near. */
export const SEARCH_PAGE = 50;
/** How far below the visible list the next rows are readied, so they are never seen arriving. */
const AHEAD_PX = 900;

/** A submitted search, kept by a screen that is left and returned to. */
export interface SubmittedSearch {
  query: string;
  limit: number;
}

/** Enter that picks a word in a Japanese, Chinese or Korean keyboard is not a search. */
function isSubmit(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
}

function scrollerOf(el: Element): Element | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/**
 * Enter / Search / Return on a food search: the keyboard goes away and the whole list opens.
 *
 * While typing, a list shows its first `preview` matches. Submitting lifts that limit for this text; the
 * rows come in pages ahead of the scroll, because one word can match a thousand foods. Typing again
 * goes back to the preview. Render `more` right after the rows.
 */
export function useSearchSubmit({ query, preview, total, onSubmit, initial = null }: {
  query: string;
  preview: number;
  /** How many matches there are. Read when `more` renders, so it may come from the limited list's source. */
  total: () => number;
  /** Runs before the keyboard leaves: start a search that is still waiting for typing to pause. */
  onSubmit?: () => void;
  initial?: SubmittedSearch | null;
}): {
  submitted: SubmittedSearch | null;
  limit: number;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  more: () => ReactElement | null;
} {
  const [last, setLast] = useState<SubmittedSearch | null>(initial);
  const submitted = last?.query === query ? last : null;
  const limit = submitted?.limit ?? preview;
  return {
    submitted,
    limit,
    onKeyDown: (event) => {
      if (!isSubmit(event)) return;
      event.preventDefault();
      onSubmit?.();
      if (!submitted) setLast({ query, limit: Math.max(preview, SEARCH_PAGE) });
      event.currentTarget.blur();
    },
    more: () => submitted && total() > limit
      ? <MoreRows key={limit} onNear={() => setLast({ query, limit: limit + SEARCH_PAGE })} />
      : null,
  };
}

function MoreRows({ onNear }: { onNear: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const near = useRef(onNear);
  near.current = onNear;
  useEffect(() => {
    const el = ref.current!;
    if (typeof IntersectionObserver === "undefined") { near.current(); return; }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      near.current();
    }, { root: scrollerOf(el), rootMargin: `0px 0px ${AHEAD_PX}px 0px` });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <span ref={ref} className="search-more-rows" aria-hidden="true" />;
}
