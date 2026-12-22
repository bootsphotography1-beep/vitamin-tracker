import { fileURLToPath } from "node:url";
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
          // Production offers only what Supabase can serve (wrangler.jsonc); tests cover every sign-in path.
          SIGNIN_METHODS: "apple,google,email",
          // 32 zero bytes, base64: test-only key.
          TOKEN_ENC_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      },
    }),
  ],
  // Same stand-in as wrangler.jsonc `alias`.
  resolve: { alias: { react: fileURLToPath(new URL("./src/shims/react.ts", import.meta.url).href) } },
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
