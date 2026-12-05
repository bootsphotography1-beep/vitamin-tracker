/*
 * Analytics for the beta page: PostHog, to see how far visitors get through the story, where they
 * leave, and how many open the TestFlight beta links.
 *
 * - Runs only when `posthogKey` is set in config.js, and never in automated browsers, so test runs
 *   cannot reach the real project.
 * - The PostHog library (the slim build, no external scripts) is served from this site and loaded
 *   once the story is on screen (or after 3 s), so it never slows the story's own loading; calls
 *   made before it arrives are queued with their original time. A visit that ends within the
 *   first 3 s, before the story shows, is not counted.
 * - Privacy, matching the app: nothing is stored on the visitor's device (memory persistence, so
 *   no cookies, and the visit's random ID lasts only while the page is open); no autocapture,
 *   session recording, heatmaps, surveys or performance capture; Do Not Track is honoured. The
 *   page collects no personal details: the beta links open TestFlight directly.
 *
 * Use: window.mikeAnalytics.capture(event, properties, { instant, beacon }) and .register(properties).
 * `instant` sends right away instead of in the next batch; `beacon` survives the page closing.
 */
(() => {
  "use strict";

  const config = window.MIKE_BETA_CONFIG || {};
  const key = typeof config.posthogKey === "string" ? config.posthogKey.trim() : "";
  const host = (typeof config.posthogHost === "string" && config.posthogHost.trim()
    ? config.posthogHost.trim()
    : "https://us.i.posthog.com").replace(/\/+$/, "");
  const enabled = /^phc_[A-Za-z0-9_]+$/.test(key) && navigator.webdriver !== true;

  const queue = [];
  let posthog = null;

  function run(op) {
    try {
      if (op.kind === "register") posthog.register(op.properties);
      else posthog.capture(op.event, op.properties, op.options);
    } catch {
      // Analytics never gets in the way of the page.
    }
  }

  function push(op) {
    if (!enabled) return;
    if (posthog) run(op);
    else queue.push(op);
  }

  let started = false;
  window.mikeAnalytics = {
    enabled,
    capture(event, properties = {}, { instant = false, beacon = false } = {}) {
      const options = { timestamp: new Date() };
      if (instant) options.send_instantly = true;
      if (beacon) options.transport = "sendBeacon";
      push({ kind: "capture", event, properties, options });
    },
    register(properties) {
      push({ kind: "register", properties });
    },
    // story.js calls this once the story is on screen.
    start() {
      if (started || !enabled) return;
      started = true;
      (window.requestIdleCallback || ((fn) => setTimeout(fn, 1)))(load, { timeout: 800 });
    },
  };

  if (!enabled) return;
  // PostHog loads once the story is showing, so it never competes with the story's own loading. If
  // loading takes longer than this, it starts anyway, so slow loads (and anyone leaving during one)
  // are still counted.
  setTimeout(() => window.mikeAnalytics.start(), 3000);

  function load() {
    // A literal path (not a variable), so dev servers that rewrite imports leave this classic script alone.
    import("./assets/vendor/posthog-js-1.455.2/posthog.slim.js")
      .then(({ default: ph }) => {
        ph.init(key, {
          api_host: host,
          persistence: "memory",
          person_profiles: "identified_only",
          capture_pageview: true,
          capture_pageleave: true,
          save_referrer: true,
          autocapture: false,
          rageclick: false,
          capture_dead_clicks: false,
          capture_heatmaps: false,
          capture_performance: false,
          capture_exceptions: false,
          disable_session_recording: true,
          disable_surveys: true,
          disable_web_experiments: true,
          disable_product_tours: true,
          disable_conversations: true,
          disable_external_dependency_loading: true,
          // No feature flags or remote settings: only what is set here can run.
          advanced_disable_flags: true,
          respect_dnt: true,
          loaded(instance) {
            posthog = instance;
            queue.splice(0).forEach(run);
          },
        });
      })
      .catch(() => {});
  }
})();
