import { useState, type ReactNode } from "react";
import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { Qr } from "./Qr";

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="v7-label">{children}</p>;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="v7-copy"
      aria-label={done ? `${label} copied` : `Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          window.setTimeout(() => setDone(false), 1600);
        } catch {
          /* Clipboard blocked: nothing to do, the value stays selectable on screen. */
        }
      }}
    >
      <Icon name={done ? "check" : "copy"} size={16} />
    </button>
  );
}

/** MCP server URL (copy), optional connection token (copy), QR code and what it is for. */
export function ConnectionCard({
  url,
  token,
  onRegenerate,
}: {
  url: string;
  /** Masked token text, e.g. "mk_live_••••••••••". Only given when the server really issues one. */
  token?: { masked: string; copyValue: string };
  onRegenerate?: () => void;
}) {
  return (
    <div className="v7-card v7-connect-card">
      <div className="v7-field-row">
        <div className="v7-field-text">
          <span className="v7-field-label">MCP server URL</span>
          <span className="v7-field-value">{url}</span>
        </div>
        <CopyButton value={url} label="server URL" />
      </div>
      {token ? (
        <div className="v7-field-row">
          <div className="v7-field-text">
            <span className="v7-field-label">Connection token</span>
            <span className="v7-field-value">{token.masked}</span>
          </div>
          <CopyButton value={token.copyValue} label="connection token" />
        </div>
      ) : null}
      <div className="v7-qr-row">
        <Qr value={url} label="QR code for the Mike server address" />
        <div className="v7-qr-text">
          <span className="v7-qr-title">Scan from your agent</span>
          <p className="v7-qr-body">
            {token
              ? "Open your agent’s MCP settings and scan to add Mike. The token is shown once."
              : "Open your agent’s MCP settings and scan to add Mike. You sign in when it asks."}
          </p>
          {token && onRegenerate ? (
            <button type="button" className="v7-link-btn" onClick={onRegenerate}>Regenerate token</button>
          ) : null}
        </div>
      </div>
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

/** Permission rows with the green switches. */
export function PermissionsCard({ items, onToggle }: { items: ReadonlyArray<Permission>; onToggle?: (id: string, next: boolean) => void }) {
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
            <span className="v7-switch" data-on={p.on} aria-hidden="true" />
          </>
        );
        return interactive ? (
          <button key={p.id} type="button" role="switch" aria-checked={p.on} className="v7-perm" style={{ width: "100%", background: "none", border: 0, textAlign: "left" }} onClick={() => onToggle?.(p.id, !p.on)}>{body}</button>
        ) : (
          <div key={p.id} className="v7-perm" role="group" aria-label={`${p.title}: ${p.on ? "allowed" : "not allowed"}`}>{body}</div>
        );
      })}
    </div>
  );
}

export function RevokeButton({ name, onRevoke, busy }: { name: string; onRevoke: () => void; busy?: boolean }) {
  return (
    <button type="button" className="v7-revoke" onClick={onRevoke} disabled={busy}>
      Revoke {name}
    </button>
  );
}
