import { defineConfig } from "vite";
import { clientBundleGuard } from "./scripts/client-bundle-guard";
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
    clientBundleGuard(),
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
  optimizeDeps: {
    // Pre-bundle only from the Mike app entry. Other HTML under the repo (qa/,
    // landing/, evidence/) is not part of the app, and the default all-HTML
    // scan would crawl it.
    entries: ["index.html"],
    // Bare specifiers reached only through dynamic import() inside lazy chunks
    // (deferredScreen → BarcodeScan → barcodeCapture, analytics, 3D rings). The
    // esbuild scanner can miss these on a cold crawl; when one is discovered late
    // during dev, Vite re-runs the optimizer and full-reloads the page, which
    // kills any open dialog mid-test. Pre-bundling them up front keeps cold E2E
    // runs deterministic.
    include: ["@zxing/browser", "posthog-js", "three"],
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
      VITE_REVENUECAT_IOS_API_KEY: "",
    },
  },
});
