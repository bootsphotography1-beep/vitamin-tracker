import { McpAgent } from "agents/mcp";
import type { Env, GrantProps } from "./env";
import { createMikeServer, toolContextFor } from "./server";
import { registerMikeTools } from "./tools";

/** One Durable Object per MCP session. Auth props come from the OAuth grant (`ctx.props`). */
export class MikeMcpAgent extends McpAgent<Env, unknown, GrantProps> {
  server = createMikeServer(this.env.PUBLIC_BASE_URL);

  async init(): Promise<void> {
    const props = this.props;
    if (!props?.userId || !props.vaultId) throw new Error("Missing grant props.");
    registerMikeTools(this.server, toolContextFor(this.env, props));
  }
}
