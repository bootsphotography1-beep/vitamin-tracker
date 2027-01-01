import type { DiaryEntry } from "./storage";

/** A diary entry's private nutrient snapshot. Saved agent foods have a separate agent: id. */
export const isAgentSnapshot = (id: string) => id.startsWith("snap-agent:");

/** Who logged a diary entry through a connected agent. The MCP server writes it into the entry's
 *  `servings_snapshot` as `{ agent: { client, grantId } }`; the app copies it onto the local entry. */
export type AgentMarker = NonNullable<DiaryEntry["agent"]>;

/** The agent marker in a synced `servings_snapshot`, or null when there is none (or it is malformed).
 *  Other keys in the snapshot (the app's `mike` food id, the serving list) are left alone. */
export function agentMarkerFromSnapshot(snapshot: unknown): AgentMarker | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const agent = (snapshot as { agent?: unknown }).agent;
  if (!agent || typeof agent !== "object") return null;
  const { client, grantId } = agent as { client?: unknown; grantId?: unknown };
  const name = typeof client === "string" ? client.trim() : "";
  if (!name) return null;
  return { client: name, grantId: typeof grantId === "string" ? grantId : "" };
}

/** The connected agent that logged this entry (e.g. "Claude"), or null for an entry logged in the app. */
export function agentSourceOf(entry: Pick<DiaryEntry, "agent"> | null | undefined): string | null {
  const client = entry?.agent?.client;
  return typeof client === "string" && client.trim() ? client.trim() : null;
}
