/** Connected agents: the MCP server's `/api/grants` (Bearer = the app's Supabase access token).
 *
 *  Plain `fetch`, like the sync client. The server's base URL is `VITE_AGENT_MCP_URL`; when that is
 *  unset or invalid the whole feature is off and nothing here makes a request. Nothing
 *  is logged and the token never leaves the Authorization header. */

import { getAccessCredentials } from "./supabaseAuth";
import { formatDate, t } from "../i18n";

export interface AgentGrant {
  id: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export type AgentGrantErrorKind =
  /** `VITE_AGENT_MCP_URL` is not set in this build. */
  | "not-configured"
  /** No usable session, or the server refused the token. */
  | "signed-out"
  /** No connection, or the server did not answer in time. */
  | "offline"
  /** The server answered, but not with what we asked for. */
  | "server";

export class AgentGrantError extends Error {
  readonly kind: AgentGrantErrorKind;
  constructor(kind: AgentGrantErrorKind) {
    super(`Connected agents: ${kind}`);
    this.name = "AgentGrantError";
    this.kind = kind;
  }
}

const TIMEOUT_MS = 15_000;

/** The MCP server's base URL without a trailing slash, or null when the feature is off. */
export function agentMcpBaseUrl(): string | null {
  const raw = typeof import.meta.env.VITE_AGENT_MCP_URL === "string" ? import.meta.env.VITE_AGENT_MCP_URL.trim() : "";
  try {
    const url = new URL(raw);
    const local = import.meta.env.DEV && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    if (url.username || url.password || url.search || url.hash || !/^\/(?:mcp\/?)?$/.test(url.pathname)) return null;
    return url.origin;
  } catch { return null; }
}

async function request(method: "GET" | "DELETE" | "PUT", path: string, payload?: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const base = agentMcpBaseUrl();
  if (!base) throw new AgentGrantError("not-configured");

  let token: string;
  try {
    const credentials = await getAccessCredentials();
    if (!credentials) throw new AgentGrantError("signed-out");
    token = credentials.accessToken;
  } catch (error) {
    if (error instanceof AgentGrantError) throw error;
    throw new AgentGrantError("offline");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${base}${path}`, {
      method, redirect: "error", credentials: "omit", cache: "no-store",
      body: payload && JSON.stringify(payload),
      headers: { ...(payload && { "Content-Type": "application/json" }), Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: response.status, body };
  } catch {
    // A network failure, or our own timeout abort: either way the server could not be reached.
    throw new AgentGrantError("offline");
  } finally {
    clearTimeout(timer);
  }
}

function parseGrant(value: unknown): AgentGrant | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(row.id)) return null;
  // The server sends snake_case (client_name, created_at, last_used_at); camelCase is accepted too.
  const name = typeof row.clientName === "string" ? row.clientName : typeof row.client_name === "string" ? row.client_name : "";
  if (!name.trim()) return null;
  const created = typeof row.createdAt === "string" ? row.createdAt : typeof row.created_at === "string" ? row.created_at : "";
  const used = typeof row.lastUsedAt === "string" ? row.lastUsedAt : typeof row.last_used_at === "string" ? row.last_used_at : "";
  return {
    id: row.id,
    clientName: name.trim(),
    scopes: Array.isArray(row.scopes) ? row.scopes.filter((scope): scope is string => typeof scope === "string")
      : typeof row.scopes === "string" ? row.scopes.split(/\s+/).filter(Boolean) : [],
    createdAt: created,
    lastUsedAt: used || null,
  };
}

/** The agents this person has connected. Rows the server sends malformed are skipped, not shown half-made. */
export async function listGrants(): Promise<AgentGrant[]> {
  const { status, body } = await request("GET", "/api/grants");
  if (status === 401 || status === 403) throw new AgentGrantError("signed-out");
  if (status < 200 || status >= 300) throw new AgentGrantError("server");
  const grants = body && typeof body === "object" ? (body as { grants?: unknown }).grants : undefined;
  if (!Array.isArray(grants)) throw new AgentGrantError("server");
  return grants.flatMap((item) => {
    const grant = parseGrant(item);
    return grant ? [grant] : [];
  });
}

/** Disconnect one agent. A 404 means it is already gone, which is the outcome asked for, so it counts as done. */
export async function revokeGrant(id: string): Promise<void> {
  const { status } = await request("DELETE", `/api/grants/${encodeURIComponent(id)}`);
  if ((status >= 200 && status < 300) || status === 404) return;
  if (status === 401 || status === 403) throw new AgentGrantError("signed-out");
  throw new AgentGrantError("server");
}

/** "Dec 8" in the current year, "Dec 8, 2025" otherwise. */
export function formatAgentDate(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return t("recently");
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return formatDate(date, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** "last used 2 h ago", "last used just now", or "never used". */
export function describeLastUsed(lastUsedAt: string | null, now: number): string {
  if (!lastUsedAt) return t("never used");
  const at = Date.parse(lastUsedAt);
  if (!Number.isFinite(at)) return t("never used");
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t("last used just now");
  if (minutes < 60) return t("last used {minutes} min ago", { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("last used {hours} h ago", { hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("last used {days} d ago", { days });
  return t("last used {date}", { date: formatAgentDate(lastUsedAt, now) });
}

export interface PendingWorkout { request_id: string; text: string }

async function exchange(id: string, method: "GET" | "PUT" | "DELETE", data?: Record<string, string>) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new AgentGrantError("server");
  const { status, body } = await request(method, "/api/grants/" + id + "/workout", data);
  if (status === 401) throw new AgentGrantError("signed-out");
  if (status < 200 || status >= 300) throw new AgentGrantError("server");
  return body;
}

export async function getPendingWorkout(id: string): Promise<PendingWorkout | null> {
  const body = await exchange(id, "GET") as { pending?: Partial<PendingWorkout> | null } | null;
  const p = body?.pending;
  if (p === null) return null;
  if (typeof p?.request_id !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(p.request_id)
      || typeof p.text !== "string" || !p.text.trim() || p.text.length > 500) throw new AgentGrantError("server");
  return { request_id: p.request_id, text: p.text };
}

export const shareWorkout = (id: string, summary: string) => exchange(id, "PUT", { summary });
export const removePendingWorkout = (id: string, request_id: string) => exchange(id, "DELETE", { request_id });
