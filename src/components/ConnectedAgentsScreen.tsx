import { AgentWorkouts } from "./AgentWorkouts";
import { useExitGhost } from "./motion/exitGhost";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { formatDate, msg, t, useT } from "../i18n";
import {
  AgentGrantError,
  agentMcpBaseUrl,
  formatAgentDate,
  listGrants,
  revokeGrant,
  type AgentGrant,
  type AgentGrantErrorKind,
} from "../lib/agentGrants";
import { haptic } from "../lib/haptics";
import { useAppState } from "../state/AppStateContext";
import { Icon } from "./ui/Icon";
import { ConnectedAgentCard, ConnectionCard, PermissionsCard, RevokeButton, SectionLabel, type Permission } from "./v7/ConnectCards";
import "../styles/v7/v7.css";
import "../styles/v7/connect-v7.css";

type LoadState =
  | { phase: "loading" }
  | { phase: "ready"; grants: AgentGrant[] }
  | { phase: "error"; kind: AgentGrantErrorKind };

/** One row at a time: the revoke confirmation for the agent whose button was tapped. */
interface RevokeState {
  id: string;
  phase: "confirm" | "working" | "failed";
  kind?: AgentGrantErrorKind;
}

const LOAD_ERROR: Record<AgentGrantErrorKind, string> = {
  "not-configured": msg("Connected agents aren’t available in this build."),
  "signed-out": msg("Sign in again to see your connected agents."),
  offline: msg("Couldn’t reach your agent server. Check your connection and try again."),
  server: msg("Couldn’t load your connected agents. Try again in a moment."),
};

const REVOKE_ERROR: Record<AgentGrantErrorKind, string> = {
  "not-configured": msg("Couldn’t revoke this agent in this build."),
  "signed-out": msg("Sign in again to revoke this agent."),
  offline: msg("Couldn’t reach your agent server. Check your connection and try again."),
  server: msg("Couldn’t revoke this agent. Try again in a moment."),
};

/** Any failure that is not one of ours is reported as a server problem. */
function kindOf(error: unknown): AgentGrantErrorKind {
  return error instanceof AgentGrantError ? error.kind : "server";
}

/** "Connected · last active 8:05 AM" (today), "… Dec 8" (earlier), "Connected · not used yet". */
export function agentStatus(lastUsedAt: string | null, now: number): string {
  if (!lastUsedAt) return t("Connected · not used yet");
  const at = Date.parse(lastUsedAt);
  if (!Number.isFinite(at)) return t("Connected · not used yet");
  const used = new Date(at);
  const today = new Date(now);
  const sameDay = used.toDateString() === today.toDateString();
  const when = sameDay
    ? formatDate(used, { hour: "numeric", minute: "2-digit" })
    : formatAgentDate(lastUsedAt, now);
  return t("Connected · last active {when}", { when });
}

/** What the grant lets the agent do. The server fixes the scopes when the agent is authorised. */
function permissionsFor(grant: AgentGrant): Permission[] {
  return [
    { id: "log", title: t("Log food"), sub: t("Add and edit entries on your behalf"), on: grant.scopes.includes("diary:write") },
    { id: "read", title: t("Read today’s micros"), sub: t("See your micros and nutrient gaps"), on: grant.scopes.includes("diary:read") },
    { id: "workout-read", title: t("Read shared workout"), sub: t("Only the summary you choose to share"), on: grant.scopes.includes("workout:read") },
    { id: "workout-write", title: t("Suggest workouts"), sub: t("You review before saving to Train"), on: grant.scopes.includes("workout:write") },
  ];
}

/** More › Connect an agent (v7 frame 13): the server address for setup, who is connected, what they may do, and a way to cut any of them off. */
export function ConnectedAgentsScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { dispatch } = useAppState();
  const exit = useExitGhost<HTMLDivElement>("page");
  const [now, setNow] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LoadState>({ phase: "loading" });
  const [revoke, setRevoke] = useState<RevokeState | null>(null);
  const base = agentMcpBaseUrl();
  const serverUrl = base ? `${base}/mcp` : null;

  useEffect(() => {
    let active = true;
    setNow(Date.now());
    setRefreshing(true);
    setLoad(prev => prev.phase === "ready" ? prev : { phase: "loading" });
    listGrants().then(
      (grants) => {
        if (active) setLoad({ phase: "ready", grants });
      },
      (error: unknown) => {
        if (active) setLoad({ phase: "error", kind: kindOf(error) });
      },
    ).finally(() => { if (active) setRefreshing(false); });
    return () => {
      active = false;
    };
  }, [attempt]);

  const disconnect = async (grant: AgentGrant) => {
    // A warning buzz: this one cannot be undone from the app.
    haptic("warning");
    setRevoke({ id: grant.id, phase: "working" });
    try {
      await revokeGrant(grant.id);
    } catch (error) {
      setRevoke({ id: grant.id, phase: "failed", kind: kindOf(error) });
      return;
    }
    setRevoke(null);
    setLoad((current) => (current.phase === "ready" ? { phase: "ready", grants: current.grants.filter((g) => g.id !== grant.id) } : current));
    dispatch({ type: "toast", toast: { kind: "success", message: t("{name} revoked", { name: grant.clientName }) } });
  };

  const grants = load.phase === "ready" ? load.grants : [];

  const screen = (
    <div ref={exit} className="v7 v7-connect" data-testid="connected-agents-screen">
      <div className="v7-connect-head">
        <button
          type="button"
          className="v7-back"
          aria-label={t("Back")}
          onClick={() => {
            haptic("light");
            onBack();
          }}
        >
          <Icon name="chevronLeft" size={20} />
        </button>
        <h1 className="v7-connect-title" tabIndex={-1}>{t("Connect an agent")}</h1>
      </div>
      <p className="v7-connect-intro">{t("Connect your AI over MCP to read nutrition, log meals or suggest workouts. You choose the permissions.")}</p>

      {serverUrl ? (
        <>
          <SectionLabel>{t("Connect")}</SectionLabel>
          <ConnectionCard url={serverUrl} />
          <p className="v7-connect-intro">{t("Use the same account in both apps. Review access and tap Allow, then return here and refresh. For workout access, choose an agent that requests workout permissions.")}</p>
        </>
      ) : null}

      {load.phase === "loading" ? (
        <p className="v7-connect-status" role="status" data-testid="connected-agents-loading">{t("Loading…")}</p>
      ) : null}

      {load.phase === "error" ? (
        <div className="v7-connect-error" role="alert" data-testid="connected-agents-error">
          <p>{t(LOAD_ERROR[load.kind])}</p>
          {load.kind === "offline" || load.kind === "server" ? (
            <button type="button" className="v7-link-btn" onClick={() => { haptic("light"); setAttempt((n) => n + 1); }}>
              {t("Try again")}
            </button>
          ) : null}
        </div>
      ) : null}

      {load.phase === "ready" ? (
        <>
          <div className="agent-reload"><SectionLabel>{t("Connected agents")}</SectionLabel>
            <button className="v7-link-btn" disabled={!!revoke || refreshing} onClick={() => setAttempt(n => n + 1)}>{refreshing ? t("Refreshing…") : t("Refresh")}</button>
          </div>
          {grants.length === 0 ? (
            <div className="v7-card v7-connect-empty" data-testid="connected-agents-empty">
              <p className="v7-perm-title">{t("No agents yet")}</p>
              <p className="v7-perm-sub">{t("Add the server address above in your agent’s MCP settings.")}</p>
            </div>
          ) : (
            <div className="v7-agent-list" aria-label={t("Connected agents")}>
              {grants.map((grant) => (
                <div key={grant.id} data-testid={`agent-grant-${grant.id}`}>
                  <ConnectedAgentCard name={grant.clientName} status={agentStatus(grant.lastUsedAt, now)} />
                </div>
              ))}
            </div>
          )}
          {grants.map((grant) => {
            const state = revoke?.id === grant.id ? revoke : null;
            const working = state?.phase === "working";
            return (
              <section key={grant.id} className="v7-connect-grant">
                <SectionLabel>{grants.length > 1 ? t("Permissions · {name}", { name: grant.clientName }) : t("Permissions")}</SectionLabel>
                <PermissionsCard items={permissionsFor(grant)} />
                <AgentWorkouts grant={grant} />
                {state ? (
                  <div className="v7-revoke-confirm" role="group" aria-label={t("Revoke {name}?", { name: grant.clientName })} data-testid={`agent-confirm-${grant.id}`}>
                    <p>{t("{name} stops logging food and loses access to Mike. Shared workout data will be removed.", { name: grant.clientName })}</p>
                    {state.phase === "failed" && state.kind ? <p className="v7-connect-error-line" role="alert">{t(REVOKE_ERROR[state.kind])}</p> : null}
                    <div className="v7-revoke-actions">
                      <button type="button" className="v7-pill" disabled={working} onClick={() => { haptic("light"); setRevoke(null); }}>
                        {t("Cancel")}
                      </button>
                      <button
                        type="button"
                        className="v7-revoke"
                        disabled={working}
                        data-testid={`agent-confirm-disconnect-${grant.id}`}
                        onClick={() => void disconnect(grant)}
                      >
                        {working ? t("Revoking…") : t("Revoke {name}", { name: grant.clientName })}
                      </button>
                    </div>
                  </div>
                ) : (
                  <span data-testid={`agent-disconnect-${grant.id}`} style={{ display: "contents" }}>
                    <RevokeButton
                      busy={revoke?.phase === "working"}
                      name={grant.clientName}
                      onRevoke={() => {
                        haptic("light");
                        setRevoke({ id: grant.id, phase: "confirm" });
                      }}
                    />
                  </span>
                )}
              </section>
            );
          })}
        </>
      ) : null}
    </div>
  );
  // A portal: the Settings stack is transformed, which would trap a fixed full-screen layer.
  return typeof document === "undefined" ? screen : createPortal(screen, document.body);
}
