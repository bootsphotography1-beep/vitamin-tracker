import { useEffect, useRef, useState } from "react";
import type { MikeMood } from "./motionModel";

export interface UseMascotMoodOptions {
  logRewardId?: string | null;
  dayRewardDismissals?: number;
  scroller?: HTMLElement | null;
  idleMs?: number;
  thumbsUpMs?: number;
  initialPose?: MikeMood;
  active?: boolean;
}

export interface MascotMoodState {
  mood: MikeMood;
  reactionKey: number;
  scrollDir: -1 | 0 | 1;
}

export function useMascotMood(options?: UseMascotMoodOptions): MascotMoodState {
  const idleMs = options?.idleMs ?? 12000;
  const thumbsUpMs = options?.thumbsUpMs ?? 1800;
  const initialPose = options?.initialPose ?? "smile";
  const active = options?.active ?? true;
  const logRewardId = options?.logRewardId ?? null;
  const dayRewardDismissals = options?.dayRewardDismissals ?? 0;
  const scroller = options?.scroller ?? null;

  const [thumbsUp, setThumbsUp] = useState(false);
  const [isWalking, setIsWalking] = useState(false);
  const [isIdle, setIsIdle] = useState(false);
  const [scrollDir, setScrollDir] = useState<-1 | 0 | 1>(0);
  const [reactionKey, setReactionKey] = useState(0);

  const prevRewardRef = useRef<string | null>(logRewardId);
  const prevDismissals = useRef(dayRewardDismissals);
  const lastYRef = useRef<number>(scroller ? scroller.scrollTop : (typeof window !== "undefined" ? window.scrollY : 0));
  const idleTimerRef = useRef<number | null>(null);
  const thumbsTimerRef = useRef<number | null>(null);
  const walkTimerRef = useRef<number | null>(null);

  // Thumbs-up after a food save or on return from the day reward.
  useEffect(() => {
    if (!active) return;
    const savedFood = logRewardId && logRewardId !== prevRewardRef.current;
    const wrappedDay = dayRewardDismissals !== prevDismissals.current;
    prevRewardRef.current = logRewardId;
    prevDismissals.current = dayRewardDismissals;
    if (savedFood || wrappedDay) {
      setReactionKey((k) => k + 1);
      setThumbsUp(true);
      setIsIdle(false);
      if (thumbsTimerRef.current) window.clearTimeout(thumbsTimerRef.current);
      thumbsTimerRef.current = window.setTimeout(() => {
        setThumbsUp(false);
        thumbsTimerRef.current = null;
      }, thumbsUpMs);
    }
  }, [logRewardId, dayRewardDismissals, active, thumbsUpMs]);

  // idle timer helpers
  const clearIdle = () => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  };
  const startIdle = () => {
    clearIdle();
    if (!active) return;
    if (typeof document !== "undefined" && document.hidden) return;
    idleTimerRef.current = window.setTimeout(() => {
      if (typeof document !== "undefined" && !document.hidden && active) {
        setIsIdle(true);
      }
      idleTimerRef.current = null;
    }, idleMs);
  };

  // Reset idle on user input (capture on document + bubble on window so taps
  // on non-interactive iOS WKWebView regions such as the header wordmark always
  // wake Mike immediately).
  useEffect(() => {
    if (!active) return;
    const wake = () => {
      setIsIdle(false);
      startIdle();
    };
    const docEvents = ["pointerdown", "touchstart", "mousedown", "click", "keydown", "wheel"] as const;
    const winEvents = ["pointerdown", "touchstart", "keydown", "wheel"] as const;
    docEvents.forEach((ev) => document.addEventListener(ev, wake, { passive: true, capture: true }));
    winEvents.forEach((ev) => window.addEventListener(ev, wake, { passive: true }));
    startIdle();
    return () => {
      docEvents.forEach((ev) => document.removeEventListener(ev, wake, { capture: true }));
      winEvents.forEach((ev) => window.removeEventListener(ev, wake));
      clearIdle();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, idleMs]);

  // scroller scroll handling
  useEffect(() => {
    if (!scroller || !active) return;
    lastYRef.current = scroller.scrollTop;
    const onScroll = () => {
      const y = scroller.scrollTop;
      const delta = y - lastYRef.current;
      lastYRef.current = y;
      if (Math.abs(delta) > 0.5) {
        setScrollDir(delta > 0 ? 1 : -1);
        setIsWalking(true);
        setIsIdle(false);
        startIdle();
        if (walkTimerRef.current) window.clearTimeout(walkTimerRef.current);
        walkTimerRef.current = window.setTimeout(() => {
          setIsWalking(false);
          setScrollDir(0);
          walkTimerRef.current = null;
        }, 320);
      } else {
        startIdle();
      }
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // reset idle timer on scroller scroll handled above
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (walkTimerRef.current) {
        window.clearTimeout(walkTimerRef.current);
        walkTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, active]);

  // visibility change
  useEffect(() => {
    const onVis = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        clearIdle();
      } else {
        if (active) startIdle();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // cleanup all on unmount
  useEffect(() => {
    return () => {
      clearIdle();
      if (thumbsTimerRef.current) {
        window.clearTimeout(thumbsTimerRef.current);
        thumbsTimerRef.current = null;
      }
      if (walkTimerRef.current) {
        window.clearTimeout(walkTimerRef.current);
        walkTimerRef.current = null;
      }
    };
  }, []);

  const mood: MikeMood = thumbsUp ? "thumbs-up" : isWalking ? "walk" : isIdle ? "chill" : initialPose;

  return { mood, reactionKey, scrollDir };
}
