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
  // PostHog project API key (public by design: it can only send events) and host, the same
  // project as the app. analytics.js uses them to see where visitors leave the story.
  posthogKey: "phc_wiD3P8JEPeozckDs6GgSA9MjNJi5v96PLUcPfynWGptM",
  posthogHost: "https://us.i.posthog.com",
  // App Store URL for Apple's TestFlight app (shown on the unlocked screen for first-time testers).
  testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
};
