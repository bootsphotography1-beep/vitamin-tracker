import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          ENVIRONMENT: "test",
          SUPABASE_URL: "https://supabase.test",
          SUPABASE_ANON_KEY: "anon-key-for-tests",
          PUBLIC_BASE_URL: "https://mike-mcp.test",
          // 32 zero bytes, base64: test-only key.
          TOKEN_ENC_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      },
    }),
  ],
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
