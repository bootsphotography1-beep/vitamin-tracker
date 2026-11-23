import { defineConfig, devices } from "@playwright/test";

/* TEMPORARY scratch config: runs the same specs on a second port so a
 * parallel worker's dev server on 5173 is never disturbed. Deleted after the
 * run. */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:5174",
    trace: "off",
  },
  webServer: {
    command: "npm run dev -- --port 5174 --strictPort",
    url: "http://localhost:5174",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
