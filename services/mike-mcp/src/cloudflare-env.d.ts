import type { Env as MikeEnv } from "./env";

// Makes `import { env, exports } from "cloudflare:workers"` (and McpAgent's `Env extends Cloudflare.Env`) know our bindings
// and the main module's exports (what `wrangler types` would generate).
declare global {
  namespace Cloudflare {
    interface Env extends MikeEnv {}
    interface GlobalProps {
      mainModule: typeof import("./index");
      durableNamespaces: "MikeMcpAgent" | "GrantVault";
    }
  }
}
