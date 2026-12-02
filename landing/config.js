/**
 * Runtime configuration for the Mike TestFlight beta landing page.
 *
 * `endpoint` points to your deployed Supabase Edge Function (`testflight-signup`).
 * The TestFlight public invite URL itself is stored server-side as a Supabase
 * secret (`TESTFLIGHT_PUBLIC_URL`) so it is only revealed after a valid email
 * is submitted.
 */
window.MIKE_BETA_CONFIG = {
  endpoint: "https://lunogrxfxqgvblyarchc.supabase.co/functions/v1/testflight-signup",
  // Optional: set your PostHog project API key (`phc_...`) to track ad -> signup conversion.
  posthogKey: "",
  posthogHost: "https://us.i.posthog.com",
  // App Store URL for Apple's TestFlight app (shown on the unlocked screen for first-time testers).
  testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
};
