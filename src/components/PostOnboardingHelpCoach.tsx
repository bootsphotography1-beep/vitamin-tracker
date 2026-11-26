import { MikeMascot } from "./motion/MikeMascot";
import { FieldIcon } from "./ui/FieldIcon";
import "../styles/mike-help.css";

export interface PostOnboardingHelpCoachProps {
  onOpenHelp: () => void;
  onDismiss: () => void;
}

/**
 * Shown once right after first-run onboarding finishes, anchored neatly above
 * the bottom dock with its speech tail pointing down at the "You" tab so new
 * users immediately know where to find Help, FAQ, and the Food Scale Guide.
 */
export function PostOnboardingHelpCoach({ onOpenHelp, onDismiss }: PostOnboardingHelpCoachProps) {
  return (
    <div
      className="mike-help-coach-wrap"
      data-testid="post-onboarding-help-coach"
      role="region"
      aria-label="Tip from Mike: where to find Help and FAQ"
    >
      <div className="mike-help-coach">
        <div className="mike-help-coach-top">
          <div className="mike-help-coach-avatar" aria-hidden="true">
            <MikeMascot size={36} variant="stage" pose="thumbs-up" shadow={false} />
          </div>
          <div className="mike-help-coach-copy">
            <p className="mike-help-coach-title">Find Help, FAQ &amp; scale tips in You</p>
            <p className="mike-help-coach-body">
              Tap <strong>You</strong> below anytime for Help &amp; FAQ — including a quick guide on using a food scale.
            </p>
          </div>
          <button
            type="button"
            className="mike-close-btn mike-help-coach-close"
            aria-label="Dismiss tip"
            data-testid="help-coach-dismiss"
            onClick={onDismiss}
          >
            <FieldIcon name="close" size={16} />
          </button>
        </div>
        <div className="mike-help-coach-actions">
          <button
            type="button"
            className="mike-help-coach-cta"
            data-testid="help-coach-open"
            onClick={onOpenHelp}
          >
            Open Help &amp; FAQ
          </button>
        </div>
      </div>
    </div>
  );
}
