import { useEffect, useState } from "react";
import {
  AgentGrantError,
  agentMcpBaseUrl,
  describeLastUsed,
  formatAgentDate,
  listGrants,
  revokeGrant,
  type AgentGrant,
  type AgentGrantErrorKind,
} from "../lib/agentGrants";
import { haptic } from "../lib/haptics";
import { useAppState } from "../state/AppStateContext";
import { Icon } from "./ui/Icon";
import "../styles/connected-agents.css";

type LoadState =
  | { phase: "loading" }
  | { phase: "ready"; grants: AgentGrant[] }
  | { phase: "error"; kind: AgentGrantErrorKind };

/** One row at a time: the disconnect confirmation for the agent whose "Disconnect" was tapped. */
interface RevokeState {
  id: string;
  phase: "confirm" | "working" | "failed";
  kind?: AgentGrantErrorKind;
}

const LOAD_ERROR: Record<AgentGrantErrorKind, string> = {
  "not-configured": "Connected agents aren’t available in this build.",
  "signed-out": "Sign in again to see your connected agents.",
  offline: "Couldn’t reach your agent server. Check your connection and try again.",
  server: "Couldn’t load your connected agents. Try again in a moment.",
};

const REVOKE_ERROR: Record<AgentGrantErrorKind, string> = {
  "not-configured": "Couldn’t disconnect this agent in this build.",
  "signed-out": "Sign in again to disconnect this agent.",
  offline: "Couldn’t reach your agent server. Check your connection and try again.",
  server: "Couldn’t disconnect this agent. Try again in a moment.",
};

/** Any failure that is not one of ours is reported as a server problem. */
function kindOf(error: unknown): AgentGrantErrorKind {
  return error instanceof AgentGrantError ? error.kind : "server";
}

/** Settings › Connected agents: who can log food into the diary, and a way to cut any of them off. */
export function ConnectedAgentsScreen({ onBack }: { onBack: () => void }) {
  const { dispatch } = useAppState();
  const [now] = useState(() => Date.now());
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LoadState>({ phase: "loading" });
  const [revoke, setRevoke] = useState<RevokeState | null>(null);
  const setupUrl = agentMcpBaseUrl();

  useEffect(() => {
    let active = true;
    setLoad({ phase: "loading" });
    listGrants().then(
      (grants) => {
        if (active) setLoad({ phase: "ready", grants });
      },
      (error: unknown) => {
        if (active) setLoad({ phase: "error", kind: kindOf(error) });
      },
    );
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
    dispatch({ type: "toast", toast: { kind: "success", message: `${grant.clientName} disconnected` } });
  };

  const retry = () => {
    haptic("light");
    setAttempt((n) => n + 1);
  };

  return (
    <div className="mike-agents-subpage" data-testid="connected-agents-screen">
      <div className="screen-head">
        <h1 className="mike-agents-title" tabIndex={-1}>Connected agents</h1>
        <button
          type="button"
          className="text-link"
          onClick={() => {
            haptic("light");
            onBack();
          }}
        >
          Back
        </button>
      </div>
      <p className="mike-agents-intro">Agents you connect can log food into your diary. Disconnect one any time to stop it.</p>

      {load.phase === "loading" ? (
        <p className="mike-agents-status" role="status" data-testid="connected-agents-loading">Loading…</p>
      ) : null}

      {load.phase === "error" ? (
        <div className="mike-agents-error" role="alert" data-testid="connected-agents-error">
          <p>{LOAD_ERROR[load.kind]}</p>
          {load.kind === "offline" || load.kind === "server" ? (
            <button type="button" className="mike-agent-btn mike-agent-btn--quiet" onClick={retry}>
              Try again
            </button>
          ) : null}
        </div>
      ) : null}

      {load.phase === "ready" && load.grants.length === 0 ? (
        <div className="mike-agents-empty" data-testid="connected-agents-empty">
          <p className="mike-agents-empty-title">No agents yet.</p>
          <p className="mike-agents-empty-sub">Connect Claude, ChatGPT or Cursor, and their entries show up here.</p>
        </div>
      ) : null}

      {load.phase === "ready" && load.grants.length > 0 ? (
        <ul className="mike-agent-list" aria-label="Connected agents">
          {load.grants.map((grant) => {
            const state = revoke?.id === grant.id ? revoke : null;
            const working = state?.phase === "working";
            return (
              <li key={grant.id} className="mike-agent-card" data-testid={`agent-grant-${grant.id}`}>
                <div className="mike-agent-copy">
                  <strong className="mike-agent-name">{grant.clientName}</strong>
                  <span className="mike-agent-meta">
                    {`Connected ${formatAgentDate(grant.createdAt, now)} · ${describeLastUsed(grant.lastUsedAt, now)}`}
                  </span>
                </div>
                {state ? (
                  <div className="mike-agent-confirm" role="group" aria-label={`Disconnect ${grant.clientName}?`} data-testid={`agent-confirm-${grant.id}`}>
                    <p>{`Disconnect ${grant.clientName}? It stops logging food into your diary. You can connect it again any time.`}</p>
                    {state.phase === "failed" && state.kind ? <p className="mike-agent-error" role="alert">{REVOKE_ERROR[state.kind]}</p> : null}
                    <div className="mike-agent-actions">
                      <button
                        type="button"
                        className="mike-agent-btn mike-agent-btn--quiet"
                        disabled={working}
                        onClick={() => {
                          haptic("light");
                          setRevoke(null);
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="mike-agent-btn mike-agent-btn--danger"
                        disabled={working}
                        data-testid={`agent-confirm-disconnect-${grant.id}`}
                        onClick={() => void disconnect(grant)}
                      >
                        {working ? "Disconnecting…" : "Disconnect"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mike-agent-actions">
                    <button
                      type="button"
                      className="mike-agent-btn mike-agent-btn--quiet"
                      aria-label={`Disconnect ${grant.clientName}`}
                      data-testid={`agent-disconnect-${grant.id}`}
                      onClick={() => {
                        haptic("light");
                        setRevoke({ id: grant.id, phase: "confirm" });
                      }}
                    >
                      Disconnect
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {setupUrl ? (
        <a className="mike-agents-howto" href={`${setupUrl}/`} target="_blank" rel="noopener noreferrer" data-testid="connected-agents-howto">
          How to connect
          <Icon name="external" size={16} />
        </a>
      ) : null}
    </div>
  );
}
