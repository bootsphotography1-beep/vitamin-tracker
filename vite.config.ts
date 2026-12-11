import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "fontsource-woff2-only",
      enforce: "pre",
      apply: "build",
      transform(code, id) {
        if (!/node_modules\/@fontsource\/(inter|newsreader)\/.*\.css(?:\?|$)/.test(id)) return;
        return code.replace(
          /(url\(([^)]+)\.woff2\)\s+format\(['"]woff2['"]\)),\s*url\(\2\.woff\)\s+format\(['"]woff['"]\)/g,
          "$1",
        );
      },
    },
  ],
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
