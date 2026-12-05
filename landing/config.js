/**
 * Runtime configuration for the Mike TestFlight beta landing page.
 *
 * The public TestFlight invite URL is shown directly on the page; visitors
 * join without entering an email.
 */
window.MIKE_BETA_CONFIG = {
  testflightPublicUrl: "https://testflight.apple.com/join/dR94PvbB",
  // PostHog project API key (public by design: it can only send events) and host, the same
  // project as the app. analytics.js uses them to see where visitors leave the story.
  posthogKey: "phc_wiD3P8JEPeozckDs6GgSA9MjNJi5v96PLUcPfynWGptM",
  posthogHost: "https://us.i.posthog.com",
  // App Store URL for Apple's TestFlight app (for first-time testers).
  testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
  // Last moment to join the beta and keep premium free forever (11:59 pm Pacific, Dec 20, 2026).
  offerDeadline: "2026-12-20T23:59:59-08:00",
};
