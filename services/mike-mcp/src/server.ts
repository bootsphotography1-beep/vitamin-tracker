import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Env, GrantProps } from "./env";
import { SERVER_INSTRUCTIONS } from "./instructions";
import { SupabaseAuthError } from "./supabase/auth";
import { createDiaryDb } from "./supabase/rest";
import type { ToolContext } from "./tools";

/** Builds the tool context for one connection from its grant props and the grant's vault. */
export function toolContextFor(env: Env, props: GrantProps): ToolContext {
  const vault = env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(props.vaultId));
  const db = createDiaryDb({ url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY }, props.userId, async (opts) => {
      const r = await vault.getSession(opts);
      if (!r.ok) throw new SupabaseAuthError(r.status, r.code, r.terminal);
      return r;
    }, fetch);
  return {
    props,
    db,
    vault: {
      consumeWrite: () => vault.consumeWrite(),
      consumeRead: () => vault.consumeRead(),
      getWorkoutSummary: () => vault.getWorkoutSummary(),
      queueWorkout: (args) => vault.queueWorkout(args),
    },
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
  };
}

/**
 * What a client shows for this server. Icon URLs must be absolute, so they need the public address; without one (tests of the
 * tools alone) the server simply carries no icons.
 */
export function serverInfo(publicBaseUrl?: string) {
  const info = { name: "mike", title: "Mike", version: "0.1.0", description: "Log meals and read your nutrition and workouts in Mike." };
  const base = publicBaseUrl?.replace(/\/+$/, "");
  if (!base) return info;
  return {
    ...info,
    websiteUrl: `${base}/`,
    icons: [
      { src: `${base}/icon-512.png`, mimeType: "image/png", sizes: ["512x512"] },
      { src: `${base}/sprig.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
    ],
  };
}

export function createMikeServer(publicBaseUrl?: string): McpServer {
  return new McpServer(serverInfo(publicBaseUrl), { instructions: SERVER_INSTRUCTIONS });
}
