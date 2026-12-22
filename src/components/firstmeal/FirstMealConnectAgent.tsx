import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { trackEvent } from "../../lib/analytics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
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
  const t = useT();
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
      haptic("warning");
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
        <OnboardingProgress chapter={4} fill={1} />
      </div>
      <h1 className="fm-title fm-connect-agent-title" tabIndex={-1}>
        {t("Log food from your own AI")}
      </h1>
      <p className="fm-body fm-connect-agent-body">
        {t("Tell Claude or ChatGPT what you ate. It logs the meal to Mike for you.")}
      </p>

      <ol className="fm-connect-agent-steps" data-testid="fm-connect-agent-steps">
        <li>{t("Copy your Mike link")}</li>
        <li>{t("In Claude or ChatGPT, add it as a connector")}</li>
        <li>{t("Sign in to Mike when asked")}</li>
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
          data-sfx="none"
          data-haptic="off"
          data-copied={copyState === "copied" ? "true" : undefined}
          onClick={() => void copyLink()}
        >
          {copyState === "copied" ? t("Copied") : t("Copy link")}
        </button>
      </div>
      {copyState === "failed" ? (
        <p className="fm-error fm-connect-agent-error" role="alert">
          {t("Couldn’t copy. Press and hold the link to copy it.")}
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
        {t("Full setup steps")}
      </a>

      <div className="fm-actions fm-connect-agent-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-connect-agent-continue"
          data-onb-cta
          data-sfx="advance"
          onClick={finish}
        >
          {t("Continue")}
        </button>
      </div>
    </section>
  );
}
