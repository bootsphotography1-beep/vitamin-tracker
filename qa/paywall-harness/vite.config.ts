import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const superwall = path.resolve(repo, "superwall");
// superwall/node_modules (if installed) carries React 19; the harness uses the
// repo root's React 18 for everything so there is a single React instance.
const rootModules = path.resolve(repo, "node_modules");

export default defineConfig({
  root: here,
  cacheDir: path.resolve(repo, "node_modules/.vite-paywall-harness"),
  plugins: [react()],
  resolve: {
    alias: [
      { find: "superwall/hooks", replacement: path.resolve(here, "mock-hooks.tsx") },
      { find: /^@\//, replacement: superwall + "/" },
      { find: /^react$/, replacement: path.resolve(rootModules, "react") },
      { find: /^react\/jsx-runtime$/, replacement: path.resolve(rootModules, "react/jsx-runtime.js") },
      { find: /^react\/jsx-dev-runtime$/, replacement: path.resolve(rootModules, "react/jsx-dev-runtime.js") },
      { find: /^react-dom$/, replacement: path.resolve(rootModules, "react-dom") },
      { find: /^react-dom\/client$/, replacement: path.resolve(rootModules, "react-dom/client.js") },
    ],
    dedupe: ["react", "react-dom"],
  },
  server: { host: "127.0.0.1", port: 5180, fs: { allow: [repo] } },
  build: { outDir: path.resolve(here, "dist"), emptyOutDir: true },
});
