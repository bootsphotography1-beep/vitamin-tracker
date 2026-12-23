import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { msg, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { trackEvent } from "../../lib/analytics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { OnboardingBackButton } from "../onboarding/OnboardingIdentity";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { Icon, type IconName } from "../ui/Icon";
import { MikePillMark } from "../v7/MikePillMark";
import "../../styles/onboarding-connect-agent.css";

export interface FirstMealConnectAgentProps {
  /** The MCP server's base URL, without a trailing slash (`agentMcpBaseUrl()`). */
  baseUrl: string;
  /** Closes the walkthrough (the same exit the account step uses). */
  onContinue: () => void;
}

/** How long "Copied" stays on the button. */
const COPIED_MS = 2000;
/** How long the panel on screen takes to leave (`fmca-out` in the stylesheet). */
const LEAVE_MS = 180;

const FEATURES: ReadonlyArray<{ icon: IconName; title: string; sub: string }> = [
  { icon: "camera", title: msg("Log meals from a photo"), sub: msg("Send your AI a picture of your plate") },
  { icon: "quickLog", title: msg("Quick-log in a chat"), sub: msg("Say what you ate in your own words") },
  { icon: "spark", title: msg("Get coaching on your day"), sub: msg("Ask what to eat to reach your targets") },
  { icon: "trends", title: msg("Read your nutrition and workouts"), sub: msg("Today’s food, plus any workout you share") },
];

const PASTE_AND_SIGN_IN = [
  msg("Sign in to Mike when asked"),
  msg("Send a meal photo and say “Log this to Mike”"),
] as const;

/** Menu names as each company's own help pages give them (checked 2026-12-22). Translations keep
 *  the button names in English, because not every one of these apps translates its menus. */
const APPS: ReadonlyArray<{ id: string; name: string; steps: readonly string[] }> = [
  {
    id: "claude",
    name: "Claude",
    steps: [
      msg("On claude.ai, open Settings, then Connectors"),
      msg("Choose Add custom connector and paste your Mike link"),
      ...PASTE_AND_SIGN_IN,
    ],
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    steps: [
      msg("On chatgpt.com in a web browser, open Plugins, choose + and then Add custom MCP server (not on every plan)"),
      msg("Name it Mike, paste your Mike link and choose Create as a plugin"),
      ...PASTE_AND_SIGN_IN,
    ],
  },
  {
    id: "grok",
    name: "Grok",
    steps: [
      msg("Go to grok.com/connectors and choose New Connector"),
      msg("Choose Custom and paste your Mike link"),
      ...PASTE_AND_SIGN_IN,
    ],
  },
  {
    id: "other",
    name: msg("Other"),
    steps: [
      msg("Open the connector or MCP settings in your AI app"),
      msg("Add a remote MCP server and paste your Mike link"),
      ...PASTE_AND_SIGN_IN,
    ],
  },
];

/** The optional last step of the first run: connect your own AI agent to Mike over MCP.
 *
 *  It opens on a plain choice. "Not right now" closes the walkthrough at once; "Connect my AI
 *  agent" shows how, and Continue closes it from there. Shown only when the MCP server is
 *  configured, so it never appears in a build without `VITE_AGENT_MCP_URL`. */
export function FirstMealConnectAgent({ baseUrl, onContinue }: FirstMealConnectAgentProps) {
  const t = useT();
  const link = `${baseUrl}/mcp`;
  const firstDot = link.indexOf(".") + 1;
  const guide = `${baseUrl}/`;
  const reduced = useReducedMotion();
  const [view, setView] = useState<"choice" | "how">("choice");
  const [leaving, setLeaving] = useState(false);
  /** The first panel arrives with the walkthrough's own step motion, so only a later one enters by itself. */
  const [switched, setSwitched] = useState(false);
  const [app, setApp] = useState(0);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  /** Stays true once shown, so the message can fold away instead of vanishing. */
  const [copyHasFailed, setCopyHasFailed] = useState(false);
  const [everCopied, setEverCopied] = useState(false);
  const [openedSteps, setOpenedSteps] = useState(false);
  const resetTimer = useRef(0);
  const leaveTimer = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const finished = useRef(false);

  useEffect(() => () => {
    window.clearTimeout(resetTimer.current);
    window.clearTimeout(leaveTimer.current);
  }, []);

  const show = (next: "choice" | "how") => {
    if (leaving || next === view) return;
    const swap = () => {
      setView(next);
      setLeaving(false);
      setSwitched(true);
    };
    if (reduced) {
      swap();
      return;
    }
    setLeaving(true);
    leaveTimer.current = window.setTimeout(swap, LEAVE_MS);
  };

  // A new panel starts at its top, with its heading read out.
  useLayoutEffect(() => {
    if (!switched) return;
    const overlay = heading.current?.closest<HTMLElement>(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [view, switched]);

  const copyLink = async () => {
    // Called synchronously from the tap, so the browser still counts it as a user gesture.
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(link);
    } catch {
      window.clearTimeout(resetTimer.current);
      setCopyHasFailed(true);
      setCopyState("failed");
      return;
    }
    haptic("light");
    setEverCopied(true);
    setCopyState("copied");
    window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setCopyState("idle"), COPIED_MS);
  };

  const finish = (skipped: boolean) => {
    if (finished.current || leaving) return;
    finished.current = true;
    onContinue();
    trackEvent("onboarding_step_completed", {
      step: "connect_agent",
      skipped,
      copied: everCopied,
      opened_steps: openedSteps,
    });
  };

  const onTabKey = (event: KeyboardEvent) => {
    const last = APPS.length - 1;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    const next = event.key === "ArrowRight" ? app + rtl
      : event.key === "ArrowLeft" ? app - rtl
        : event.key === "Home" ? 0
          : event.key === "End" ? last
            : null;
    if (next === null) return;
    event.preventDefault();
    const index = (next + APPS.length) % APPS.length;
    setApp(index);
    tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus();
  };

  return (
    <section
      className="fm-inner fm-connect-agent"
      data-testid="fm-connect-agent"
      data-view={view}
      data-copy={copyState}
      data-motion={reduced ? "still" : "animated"}
    >
      <div className="fm-top onb-progress-header" data-onb-header>
        <span className="fmca-back" data-shown={view === "how" && !leaving} {...(view === "how" ? {} : { inert: "" })}>
          <OnboardingBackButton testId="fm-connect-agent-back" onClick={() => show("choice")} />
        </span>
        <OnboardingProgress chapter={4} fill={1} />
      </div>

      <div
        key={view}
        className="fmca-panel"
        data-testid={`fm-connect-agent-${view}`}
        data-phase={leaving ? "out" : switched ? "in" : undefined}
        {...(leaving ? { inert: "" } : {})}
      >
        {view === "choice" ? (
          <>
            <div className="fmca-pair" aria-hidden="true">
              <span className="fmca-tile"><MikePillMark size={44} /></span>
              <span className="fmca-link"><i /><i /><i /></span>
              <span className="fmca-tile fmca-agent"><i /><i /></span>
            </div>
            <h1 ref={heading} className="fm-title fm-connect-agent-title" tabIndex={-1}>{t("Connect your AI agent")}</h1>
            <p className="fm-body fm-connect-agent-body">
              {t("Already use Claude, ChatGPT, Grok or another AI? Connect it to Mike and it can keep your diary for you.")}
            </p>
            <ul className="fmca-features">
              {FEATURES.map((feature) => (
                <li key={feature.title}>
                  <span className="fmca-icon"><Icon name={feature.icon} size={20} /></span>
                  <span className="fmca-text">
                    <strong>{t(feature.title)}</strong>
                    <span>{t(feature.sub)}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="fm-actions fm-connect-agent-actions">
              <p className="fmca-note">
                {t("Mike connects over MCP, a standard way to link AI apps. It uses the AI you already have, at no extra cost.")}
              </p>
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="fm-connect-agent-yes"
                data-onb-cta
                data-sfx="advance"
                onClick={() => show("how")}
              >
                {t("Connect my AI agent")}
              </button>
              <button type="button" className="text-link" data-testid="fm-connect-agent-skip" onClick={() => finish(true)}>
                {t("Not right now")}
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 ref={heading} className="fm-title fm-connect-agent-title" tabIndex={-1}>{t("How to connect")}</h1>
            <p className="fm-body fm-connect-agent-body">{t("Add your Mike link to the AI you use, then sign in.")}</p>

            <div className="fmca-card">
              <span className="fmca-label" id="fmca-link-label">{t("Your Mike link")}</span>
              <span className="fm-connect-agent-link" data-testid="fm-connect-agent-link" aria-labelledby="fmca-link-label" role="group">
                {/* Wraps after the first dot, never inside the server's own name. */}
                <span className="fmca-host">{link.slice(0, firstDot)}</span><wbr />{link.slice(firstDot)}
              </span>
              <button
                type="button"
                className="mike-button mike-button-quiet fm-connect-agent-copy"
                data-testid="fm-connect-agent-copy"
                data-sfx="tap"
                data-copied={copyState === "copied" ? "true" : undefined}
                onClick={() => void copyLink()}
              >
                <span aria-live="polite">
                  <span key={copyState === "copied" ? "copied" : "copy"} className="fmca-swap">
                    <Icon name={copyState === "copied" ? "check" : "copy"} size={20} />
                    {copyState === "copied" ? t("Copied") : t("Copy link")}
                  </span>
                </span>
              </button>
              <div className="fmca-fold" data-open={copyState === "failed"} aria-hidden={copyState !== "failed"}>
                <div>
                  {copyHasFailed ? (
                    <p className="fm-error fm-connect-agent-error" role="alert">
                      {t("Couldn’t copy. Press and hold the link to copy it.")}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="fmca-guide">
              <div
                ref={tabs}
                className="fmca-tabs"
                role="tablist"
                aria-label={t("Your AI app")}
                style={{ "--fmca-tab": app } as CSSProperties}
                onKeyDown={onTabKey}
              >
                <span className="fmca-thumb" aria-hidden="true" />
                {APPS.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    id={`fmca-tab-${item.id}`}
                    aria-controls={`fmca-steps-${item.id}`}
                    aria-selected={index === app}
                    tabIndex={index === app ? 0 : -1}
                    data-testid={`fm-connect-agent-tab-${item.id}`}
                    onClick={() => setApp(index)}
                  >
                    {item.id === "other" ? t(item.name) : item.name}
                  </button>
                ))}
              </div>
              {/* Every app's steps share one cell, so switching never moves the page. */}
              <div className="fmca-steps">
                {APPS.map((item, index) => (
                  <div
                    key={item.id}
                    role="tabpanel"
                    id={`fmca-steps-${item.id}`}
                    aria-labelledby={`fmca-tab-${item.id}`}
                    data-testid={`fm-connect-agent-steps-${item.id}`}
                    data-active={index === app}
                    {...(index === app ? {} : { inert: "", "aria-hidden": true })}
                  >
                    <ol className="fm-connect-agent-steps">
                      {item.steps.map((step) => <li key={step}>{t(step)}</li>)}
                    </ol>
                  </div>
                ))}
              </div>
            </div>

            <div className="fm-actions fm-connect-agent-actions">
              <a
                className="text-link fm-connect-agent-guide"
                href={guide}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="fm-connect-agent-guide"
                onClick={() => setOpenedSteps(true)}
              >
                {t("Open setup guide")}
                <Icon name="external" size={16} />
              </a>
              <p className="fmca-note">{t("Easiest on a computer. Your link stays in Profile › Connected agents.")}</p>
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="fm-connect-agent-continue"
                data-onb-cta
                data-sfx="advance"
                onClick={() => finish(false)}
              >
                {t("Continue")}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
