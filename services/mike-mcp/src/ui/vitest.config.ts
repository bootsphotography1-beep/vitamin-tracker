import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Standalone config for the UI modules. They are plain TypeScript with no
// Worker runtime, so they run under Node without the root tests/ setup.
// Run from the repo root: npx vitest run --config services/mike-mcp/src/ui/vitest.config.ts
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url).href),
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
  },
});
