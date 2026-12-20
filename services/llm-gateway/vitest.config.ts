import { defineConfig } from "vitest/config";

// The Worker's logic is written against injected fetch, storage and model
// bindings, so its tests run in plain Node with no workerd download.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
