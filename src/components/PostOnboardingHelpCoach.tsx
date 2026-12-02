import { useEffect, useState } from "react";
import { SpotlightTutorial } from "./SpotlightTutorial";

export interface PostOnboardingHelpCoachProps {
  /** Kept for existing callers; the tutorial no longer routes to Help itself. */
  onOpenHelp?: () => void;
  /** Called once when the tutorial is skipped or completed. */
  onDismiss: () => void;
}

/**
 * The four-step spotlight tutorial shown once after onboarding, and again
 * when replayed from You → Help. Skip or finishing marks it as seen.
 */
export function PostOnboardingHelpCoach({ onDismiss }: PostOnboardingHelpCoachProps) {
  const [restartKey, setRestartKey] = useState(0);

  // Replay from Help dispatches this event; restart the tour from step 1.
  useEffect(() => {
    const restart = () => setRestartKey((key) => key + 1);
    window.addEventListener("mike:open-tutorial", restart);
    return () => window.removeEventListener("mike:open-tutorial", restart);
  }, []);

  return <SpotlightTutorial key={restartKey} onFinish={onDismiss} />;
}
