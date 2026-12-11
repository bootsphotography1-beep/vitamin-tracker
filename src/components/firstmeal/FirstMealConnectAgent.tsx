import { useEffect, useRef, useState } from "react";
import { haptic } from "../../lib/haptics";
import { trackEvent } from "../../lib/analytics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { OnboardingBuddyChip } from "../onboarding/OnboardingIdentity";
import "../../styles/onboarding-connect-agent.css";

export interface FirstMealConnectAgentProps {
  /** The MCP server's base URL, without a trailing slash (`agentMcpBaseUrl()`). */
  baseUrl: string;
  /** Closes the walkthrough (the same exit the account step uses). */
  onContinue: () => void;
}

/** How long "Copied" stays on the button. */
const COPIED_MS = 2000;

/** The last step of the first run for a person who uses an AI app: paste the Mike link
 *  into Claude or ChatGPT as a connector. Shown only when the MCP server is configured,
 *  so it never appears in a build without `VITE_AGENT_MCP_URL`. */
export function FirstMealConnectAgent({ baseUrl, onContinue }: FirstMealConnectAgentProps) {
  const link = `${baseUrl}/mcp`;
  const guide = `${baseUrl}/`;
  const reduced = useReducedMotion();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [everCopied, setEverCopied] = useState(false);
  const [openedSteps, setOpenedSteps] = useState(false);
  const resetTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(resetTimer.current), []);

  const copyLink = async () => {
    // Called synchronously from the tap, so the browser still counts it as a user gesture.
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(link);
    } catch {
      window.clearTimeout(resetTimer.current);
      setCopyState("failed");
      return;
    }
    haptic("light");
    setEverCopied(true);
    setCopyState("copied");
    window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setCopyState("idle"), COPIED_MS);
  };

  const finish = () => {
    onContinue();
    trackEvent("onboarding_step_completed", {
      step: "connect_agent",
      copied: everCopied,
      opened_steps: openedSteps,
    });
  };

  return (
    <section
      className="fm-inner fm-connect-agent"
      data-testid="fm-connect-agent"
      data-copy={copyState}
      data-motion={reduced ? "still" : "animated"}
    >
      <div className="fm-top onb-progress-header" data-onb-header>
        <OnboardingBuddyChip />
        <OnboardingProgress chapter={4} fill={1} />
      </div>
      <h1 className="fm-title fm-connect-agent-title" tabIndex={-1}>
        Log food from your own AI
      </h1>
      <p className="fm-body fm-connect-agent-body">
        Send a meal photo to Claude or ChatGPT. It logs the meal to Mike for you.
      </p>

      <ol className="fm-connect-agent-steps" data-testid="fm-connect-agent-steps">
        <li>Copy your Mike link</li>
        <li>In Claude or ChatGPT, add it as a connector</li>
        <li>Sign in to Mike when asked</li>
      </ol>

      <div className="fm-connect-agent-link-row">
        <input
          className="fm-connect-agent-link"
          type="text"
          readOnly
          value={link}
          aria-label={link}
          data-testid="fm-connect-agent-link"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
        <button
          type="button"
          className="mike-button fm-connect-agent-copy"
          data-testid="fm-connect-agent-copy"
          data-copied={copyState === "copied" ? "true" : undefined}
          onClick={() => void copyLink()}
        >
          {copyState === "copied" ? "Copied" : "Copy link"}
        </button>
      </div>
      {copyState === "failed" ? (
        <p className="fm-error fm-connect-agent-error" role="alert">
          Couldn’t copy. Press and hold the link to copy it.
        </p>
      ) : null}

      <a
        className="fm-connect-agent-guide"
        href={guide}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="fm-connect-agent-guide"
        onClick={() => setOpenedSteps(true)}
      >
        Full setup steps
      </a>
      <p className="fm-connect-agent-note">You can do this later in More › Connected agents.</p>

      <div className="fm-actions fm-connect-agent-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-connect-agent-continue"
          data-onb-cta
          data-sfx="advance"
          onClick={finish}
        >
          Continue
        </button>
      </div>
    </section>
  );
}
