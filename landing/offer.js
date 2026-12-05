(() => {
  "use strict";

  const config = Object.assign(
    { offerDeadline: "2026-12-20T23:59:59-08:00" },
    window.MIKE_BETA_CONFIG || {},
  );
  // Analytics (analytics.js) sees the banner events, never any personal details.
  const analytics = window.mikeAnalytics || { capture() {}, register() {} };

  const banner = document.getElementById("offer-banner");
  if (!banner) return;
  const count = banner.querySelector(".offer-count");
  const link = document.getElementById("offer-link");
  const close = document.getElementById("offer-close");
  const root = document.documentElement;
  const deadline = Date.parse(config.offerDeadline);
  const dismissedKey = "mike-offer-dismissed";

  let days = 0;
  let open = false;
  let expired = false;
  let interval = null;
  let fallback = null;
  let hiddenDone = false;

  const reducedMotion = () =>
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function dismissed() {
    try {
      return sessionStorage.getItem(dismissedKey) === "1";
    } catch (e) {
      return false;
    }
  }

  function rememberDismissal() {
    try {
      sessionStorage.setItem(dismissedKey, "1");
    } catch (e) {
      // Storage can be blocked; the banner still closes for this page view.
    }
  }

  function setCopy(n) {
    const strong = n >= 2 ? `${n} days left` : n === 1 ? "1 day left" : "Last day";
    count.innerHTML = `<strong class="offer-days">${strong}</strong> to claim free premium, forever.`;
  }

  function measure() {
    if (!open || banner.hidden) return;
    root.style.setProperty("--offer-h", `${banner.offsetHeight}px`);
  }

  function stopInterval() {
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
  }

  function finishHide() {
    if (hiddenDone) return;
    hiddenDone = true;
    banner.hidden = true;
    banner.removeEventListener("transitionend", onTransitionEnd);
    if (fallback !== null) {
      clearTimeout(fallback);
      fallback = null;
    }
  }

  function onTransitionEnd(event) {
    if (event.target === banner && event.propertyName === "transform") finishHide();
  }

  function slideUp() {
    if (!open) return;
    open = false;
    root.classList.remove("offer-open");
    banner.classList.remove("is-in");
    root.style.setProperty("--offer-h", "0px");
    stopInterval();
    hiddenDone = false;
    banner.addEventListener("transitionend", onTransitionEnd);
    fallback = window.setTimeout(finishHide, reducedMotion() ? 0 : 500);
  }

  function refresh() {
    if (!open || expired) return;
    if (!Number.isFinite(deadline) || Date.now() >= deadline) {
      expired = true;
      // The offer simply ended; no analytics event for it.
      slideUp();
      return;
    }
    const next = Math.floor((deadline - Date.now()) / 86400000);
    if (!Number.isFinite(next)) return;
    days = next;
    setCopy(days);
  }

  function show() {
    if (open || expired || dismissed() || !Number.isFinite(deadline) || Date.now() >= deadline) return;
    days = Math.floor((deadline - Date.now()) / 86400000);
    if (!Number.isFinite(days)) return;
    setCopy(days);
    banner.hidden = false;
    open = true;
    measure(); // reading offsetHeight also forces the reflow before the classes land
    void banner.offsetHeight;
    root.classList.add("offer-open");
    banner.classList.add("is-in");
    analytics.capture("offer_banner_shown", { days_left: days });
    interval = window.setInterval(refresh, 60000);
  }

  if (typeof ResizeObserver === "function") {
    new ResizeObserver(measure).observe(banner);
  } else {
    window.addEventListener("resize", measure);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });

  link?.addEventListener("click", (event) => {
    analytics.capture("offer_banner_clicked", { days_left: days }, { instant: true });
    if (root.classList.contains("story-on")) {
      // story.js owns the jump and its own analytics; reuse that handler verbatim.
      event.preventDefault();
      document.querySelector(".skip-signup")?.click();
    } else {
      requestAnimationFrame(() =>
        document.getElementById("beta-signup-card")?.focus({ preventScroll: true }),
      );
    }
  });

  close?.addEventListener("click", () => {
    analytics.capture("offer_banner_dismissed", { days_left: days }, { instant: true });
    rememberDismissal();
    slideUp();
  });

  setTimeout(show, 600);
})();
