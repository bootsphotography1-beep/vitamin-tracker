(() => {
  "use strict";

  const config = Object.assign(
    {
      testflightPublicUrl: "https://testflight.apple.com/join/dR94PvbB",
      testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
    },
    window.MIKE_BETA_CONFIG || {},
  );
  // Analytics (analytics.js) sees the beta-link clicks, never any personal details.
  const analytics = window.mikeAnalytics || { capture() {}, register() {} };

  const joinLink = document.getElementById("testflight-join-link");
  const heroJoinLink = document.getElementById("hero-testflight-link");
  const appStoreLink = document.getElementById("testflight-appstore-link");

  if (joinLink && config.testflightPublicUrl) {
    joinLink.href = config.testflightPublicUrl;
  }
  if (heroJoinLink && config.testflightPublicUrl) {
    heroJoinLink.href = config.testflightPublicUrl;
    heroJoinLink.addEventListener("click", () =>
      analytics.capture("beta_testflight_join_clicked", { placement: "hero" }, { instant: true, beacon: true }),
    );
  }
  if (appStoreLink && config.testflightAppStoreUrl) {
    appStoreLink.href = config.testflightAppStoreUrl;
  }

  if (joinLink) {
    // The links navigate away, so beacon keeps the event alive after the page is gone.
    joinLink.addEventListener("click", () =>
      analytics.capture("beta_testflight_join_clicked", {}, { instant: true, beacon: true }),
    );
  }
  if (appStoreLink) {
    appStoreLink.addEventListener("click", () =>
      analytics.capture("beta_testflight_install_clicked", {}, { instant: true, beacon: true }),
    );
  }
})();
