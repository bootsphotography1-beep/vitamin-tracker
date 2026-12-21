import { MikeMascot } from "./MikeMascot";
import type { MikePose } from "./motionModel";

export interface MikeWordmarkProps {
  className?: string;
  size?: number;
  testId?: string;
  pose?: MikePose;
  reactionKey?: number;
}

/** The "Mike" wordmark: Sprig, then the whole word. Screen readers and DOM textContent read "Mike". */
export function MikeWordmark({ className, size = 30, testId, pose, reactionKey }: MikeWordmarkProps) {
  return (
    <p className={["mike-wordmark", className].filter(Boolean).join(" ")} role="img" aria-label="Mike">
    <span className="mike-wordmark-m" data-testid={testId} aria-hidden="true">
      <MikeMascot className="mike-wordmark-art" variant="wordmark" size={size} pose={pose} reactionKey={reactionKey} />
    </span>
    <span className="mike-wordmark-tail" aria-hidden="true">Mike</span>
  </p>
  );
}