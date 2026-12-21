import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

/** The iOS app's version and build, read from the Xcode project so More's footer never drifts. */
function iosVersion(): { version: string; build: string } {
  try {
    const pbx = readFileSync(new URL("./native/ios/App/App.xcodeproj/project.pbxproj", import.meta.url), "utf8");
    const version = /MARKETING_VERSION = ([^;]+);/.exec(pbx)?.[1]?.trim() ?? "";
    const build = /CURRENT_PROJECT_VERSION = ([^;]+);/.exec(pbx)?.[1]?.trim() ?? "";
    return { version, build };
  } catch {
    return { version: "", build: "" };
  }
}
const IOS = iosVersion();

export default defineConfig({
  define: {
    __MIKE_VERSION__: JSON.stringify(IOS.version),
    __MIKE_BUILD__: JSON.stringify(IOS.build),
  },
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
  // The separate Superwall project has its own dependencies and path aliases.
  optimizeDeps: { entries: ["index.html"] },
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
