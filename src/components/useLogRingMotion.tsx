import { useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { useAppState, type PendingLogMotion } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { FULL_MOTION, buildLogMotionPlan, ringFrameAt, type RingFrame } from "../lib/logRingMotion";
import { LogToRingMotion } from "./LogToRingMotion";
import { useNutritionProfile } from "./reference/useNutritionProfile";

export interface LogRingMotion {
  /** The pending log, when it belongs to `date` and this screen may play it. */
  motion: PendingLogMotion | null;
  /** The frame the ring shows right now: its state BEFORE the log until the
   *  storyboard feeds it the score, segment landings and glow pulses. */
  ring: RingFrame | null;
  /** Attach to the `.mike-score-stage` element: particles aim at its segments. */
  stageRef: MutableRefObject<HTMLDivElement | null>;
  /** The floating food card and particle layer. Render it once, anywhere. */
  node: ReactNode;
}

/** The log-to-ring motion, shared by the phone's Today and the web's score card
 *  (design handoff §3). The ring starts from its state BEFORE the log (so the
 *  first paint never flashes the new score), then LogToRingMotion feeds it the
 *  score, the segment landings and the glow pulses as the storyboard runs.
 *  `previewing` (a swipe preview of the tab) never plays it. */
export function useLogRingMotion(date: string, previewing: boolean): LogRingMotion {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { profile } = useNutritionProfile();
  const pending = state.pendingLogMotion;
  const motion = !previewing && pending && pending.entry.date === date ? pending : null;
  const motionPlan = useMemo(
    () => (motion ? buildLogMotionPlan(motion.previousEntries, motion.entry, getFood, profile) : null),
    [motion, getFood, profile],
  );
  const startRing = useMemo(
    () => (motion && motionPlan ? ringFrameAt(motionPlan, 0, FULL_MOTION, motion.startedAt) : null),
    [motion, motionPlan],
  );
  const [ringFrame, setRingFrame] = useState<{ id: string; frame: RingFrame } | null>(null);
  const ring = motion && ringFrame?.id === motion.id ? ringFrame.frame : startRing;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const node = motion && motionPlan ? (
    <LogToRingMotion
      motion={motion}
      plan={motionPlan}
      stageRef={stageRef}
      getFood={getFood}
      onFrame={(frame) => setRingFrame({ id: motion.id, frame })}
      onDone={() => {
        setRingFrame(null);
        dispatch({ type: "dismissLogMotion", id: motion.id });
      }}
    />
  ) : null;
  return { motion, ring, stageRef, node };
}
