import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2022",
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    environment: "happy-dom",
    include: "tests/**/*.test.{ts,tsx}",
    setupFiles: "tests/setup.ts",
    env: {
      VITE_SUPABASE_URL: "",
      VITE_SUPABASE_ANON_KEY: "",
      VITE_RECIPE_AI_URL: "",
      VITE_RECIPE_AI_ALLOW_GUEST: "",
      VITE_POSTHOG_KEY: "",
      VITE_POSTHOG_HOST: "",
    },
  },
});
