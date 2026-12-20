import { defineConfig, devices } from "@playwright/test";

// E2E_PORT lets several runs share one checkout without fighting over 5173.
const port = Number(process.env.E2E_PORT ?? 5173);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: process.env.E2E_REPORT_DIR ?? "playwright-report" }]],
  outputDir: process.env.E2E_OUTPUT_DIR ?? "test-results/playwright",
  use: {
    ...devices["Desktop Chrome"],
    ...(process.env.E2E_CHANNEL === "chrome" ? { channel: "chrome" } : {}),
    baseURL,
    trace: "off",
  },
  webServer: {
    command: `npm run dev -- --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    // Signed-in sync specs mock /auth/v1 and /rest/v1 with page.route; the app
    // only builds those requests when Supabase is configured. A fake, unroutable
    // origin keeps every run self-contained and can never reach a real project.
    env: {
      VITE_SUPABASE_URL: process.env.E2E_SUPABASE_URL ?? "https://sync-test.invalid",
      VITE_SUPABASE_ANON_KEY: process.env.E2E_SUPABASE_ANON_KEY ?? "anon-test-key",
      // Mike's LLM gateway: an unroutable origin that specs answer with page.route.
      VITE_LLM_GATEWAY_URL: process.env.E2E_LLM_GATEWAY_URL ?? "https://llm-gateway.test.invalid",
    },
  },
});
