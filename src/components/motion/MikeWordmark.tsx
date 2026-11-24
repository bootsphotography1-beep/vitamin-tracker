import { MikeMascot } from "./MikeMascot";
import type { MikePose } from "./motionModel";

export interface MikeWordmarkProps {
  className?: string;
  size?: number;
  testId?: string;
  pose?: MikePose;
  reactionKey?: number;
}

/** Unified "Mike" wordmark where the Complete-M character IS the letter M,
 *  directly joined with "ike" (never isolated from the rest of the word).
 *  Screen readers and DOM textContent read cleanly as "Mike". */
export function MikeWordmark({ className, size = 30, testId, pose, reactionKey }: MikeWordmarkProps) {
  return (
    <p className={["mike-wordmark", className].filter(Boolean).join(" ")} role="img" aria-label="Mike">
    <span className="sr-only">M</span>
    <span className="mike-wordmark-m" data-testid={testId} aria-hidden="true">
      <MikeMascot className="mike-wordmark-art" variant="wordmark" size={size} pose={pose} reactionKey={reactionKey} shadow={false} />
    </span>
    <span className="mike-wordmark-tail" aria-hidden="true">ike</span>
  </p>
  );
}