import { useEffect, useState, type ReactNode } from "react";
import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { useT } from "../../i18n";

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="v7-label">{children}</p>;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), 1600);
    return () => window.clearTimeout(timer);
  }, [done]);
  return (
    <><button
      type="button"
      className="v7-copy"
      aria-label={done ? t("{label} copied", { label }) : t("Copy {label}", { label })}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setBlocked(false);
        } catch {
          setBlocked(true);
        }
      }}
    >
      <Icon name={done ? "check" : "copy"} size={16} />
    </button>{blocked && <small role="status">{t("Hold the URL to copy it.")}</small>}</>
  );
}

/** The MCP server URL with a copy button. The agent signs in to your Mike account itself over MCP (OAuth), so there is no token to copy. */
export function ConnectionCard({ url }: { url: string }) {
  const t = useT();
  return (
    <div className="v7-card v7-connect-card">
      <div className="v7-field-row">
        <div className="v7-field-text">
          <span className="v7-field-label">{t("MCP server URL")}</span>
          <span className="v7-field-value">{url}</span>
        </div>
        <CopyButton value={url} label={t("server URL")} />
      </div>
      <p className="v7-connect-how">{t("Add this URL to your agent, then sign in with your Mike account when it asks.")}</p>
    </div>
  );
}

/** One connected agent: logo, name, status line and the MCP badge. */
export function ConnectedAgentCard({ name, status }: { name: string; status: string }) {
  return (
    <div className="v7-card v7-agent-card">
      <span className="v7-agent-logo" aria-hidden="true"><i /><i style={{ marginInlineStart: 4 }} /></span>
      <span className="v7-agent-text">
        <span className="v7-agent-name">{name}</span>
        <span className="v7-agent-status"><i className="v7-agent-dot" />{status}</span>
      </span>
      <span className="v7-badge">MCP</span>
    </div>
  );
}

export interface Permission {
  id: string;
  title: string;
  sub: string;
  on: boolean;
}

/** Permission rows show the grant’s current access. */
export function PermissionsCard({ items, onToggle }: { items: ReadonlyArray<Permission>; onToggle?: (id: string, next: boolean) => void }) {
  const t = useT();
  return (
    <div className="v7-card" style={{ overflow: "hidden" }}>
      {items.map((p) => {
        const interactive = Boolean(onToggle);
        const body = (
          <>
            <span className="v7-perm-text">
              <span className="v7-perm-title">{p.title}</span>
              <span className="v7-perm-sub">{p.sub}</span>
            </span>
            {interactive ? <span className="v7-switch" data-on={p.on} aria-hidden="true" /> : <span className="agent-access" data-on={p.on}>{p.on ? t("Allowed") : t("Off")}</span>}
          </>
        );
        return interactive ? (
          <button key={p.id} type="button" role="switch" aria-checked={p.on} className="v7-perm" style={{ width: "100%", background: "none", border: 0, textAlign: "left" }} onClick={() => onToggle?.(p.id, !p.on)}>{body}</button>
        ) : (
          <div key={p.id} className="v7-perm" role="group" aria-label={p.on ? t("{title}: allowed", { title: p.title }) : t("{title}: not allowed", { title: p.title })}>{body}</div>
        );
      })}
    </div>
  );
}

export function RevokeButton({ name, onRevoke, busy }: { name: string; onRevoke: () => void; busy?: boolean }) {
  const t = useT();
  return (
    <button type="button" className="v7-revoke" onClick={onRevoke} disabled={busy}>
      {t("Revoke {name}", { name })}
    </button>
  );
}
