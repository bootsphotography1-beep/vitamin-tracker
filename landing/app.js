(() => {
  "use strict";

  const STORAGE_KEY = "mike_beta_unlock_v1";
  const EMAIL_REGEX =
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

  const config = Object.assign(
    {
      endpoint: "",
      posthogKey: "",
      posthogHost: "https://us.i.posthog.com",
      testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
    },
    window.MIKE_BETA_CONFIG || {},
  );

  const form = document.getElementById("beta-form");
  const emailInput = document.getElementById("beta-email");
  const companyInput = document.getElementById("beta-company");
  const submitBtn = document.getElementById("beta-submit");
  const errorEl = document.getElementById("beta-error");
  const unlockedEl = document.getElementById("beta-unlocked");
  const unlockTitleEl = document.getElementById("unlock-title");
  const unlockSubEl = document.getElementById("unlock-sub");
  const openTestflightLink = document.getElementById("open-testflight-link");
  const copyLinkBtn = document.getElementById("copy-link-btn");
  const unlockStepsEl = document.getElementById("unlock-steps");
  const appStoreLink = document.getElementById("testflight-appstore-link");
  const resetBtn = document.getElementById("unlock-reset");
  const confirmation = unlockedEl?.querySelector(".signup-confirmation");
  const headerEl = document.getElementById("site-header");

  if (!form || !emailInput || !submitBtn || !errorEl || !unlockedEl) return;

  if (appStoreLink && config.testflightAppStoreUrl) {
    appStoreLink.href = config.testflightAppStoreUrl;
  }

  function readUtmParams() {
    const params = new URLSearchParams(window.location.search);
    return {
      utmSource: params.get("utm_source") || undefined,
      utmMedium: params.get("utm_medium") || undefined,
      utmCampaign: params.get("utm_campaign") || undefined,
      utmContent: params.get("utm_content") || undefined,
      referrer: document.referrer || undefined,
    };
  }

  function track(eventName, props = {}) {
    if (!config.posthogKey) return;
    try {
      const host = (config.posthogHost || "https://us.i.posthog.com").replace(/\/+$/, "");
      let distinctId = sessionStorage.getItem("mike_beta_anon_id");
      if (!distinctId) {
        distinctId =
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `anon_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        sessionStorage.setItem("mike_beta_anon_id", distinctId);
      }
      fetch(`${host}/capture/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          api_key: config.posthogKey,
          event: eventName,
          distinct_id: distinctId,
          properties: {
            ...readUtmParams(),
            ...props,
            $current_url: window.location.href,
          },
        }),
      }).catch(() => {});
    } catch {
      // Analytics never blocks signup.
    }
  }

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
    emailInput.setAttribute("aria-invalid", "true");
  }

  function clearError() {
    errorEl.textContent = "";
    errorEl.hidden = true;
    emailInput.removeAttribute("aria-invalid");
  }

  function setBusy(isBusy) {
    submitBtn.disabled = isBusy;
    emailInput.readOnly = isBusy;
    submitBtn.textContent = isBusy ? "Joining…" : "Join TestFlight";
  }

  function showUnlockedState(state) {
    const wasInForm = form.contains(document.activeElement);
    form.hidden = true;
    unlockedEl.hidden = false;

    const hasInstantLink =
      state.mode === "instant" &&
      typeof state.testflightUrl === "string" &&
      state.testflightUrl.startsWith("https://testflight.apple.com/");

    if (hasInstantLink) {
      unlockTitleEl.textContent = state.alreadySignedUp
        ? "Your TestFlight link is ready"
        : "You’re in the Mike beta";
      unlockSubEl.textContent = "Open TestFlight on your iPhone to install Mike.";
      openTestflightLink.href = state.testflightUrl;
      openTestflightLink.hidden = false;
      copyLinkBtn.hidden = false;
      copyLinkBtn.dataset.url = state.testflightUrl;
      unlockStepsEl.hidden = false;
    } else {
      unlockTitleEl.textContent = state.alreadySignedUp
        ? "You're already on the beta list"
        : "You're on the beta list";
      unlockSubEl.textContent = `We’ll send your TestFlight invite to ${state.email}.`;
      openTestflightLink.hidden = true;
      copyLinkBtn.hidden = true;
      unlockStepsEl.hidden = true;
    }

    if (wasInForm) confirmation?.focus({ preventScroll: true });
  }

  function persistUnlock(state) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
  }

  function restoreUnlock() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.email === "string") {
        showUnlockedState(parsed);
      }
    } catch {
      // ignore
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitBtn.disabled) return;
    clearError();

    const email = emailInput.value.trim().toLowerCase();
    if (!email || !EMAIL_REGEX.test(email)) {
      showError("Enter a valid email address you can open on your iPhone.");
      emailInput.focus();
      return;
    }

    if (!config.endpoint) {
      showError("Signup is temporarily unavailable. Please try again later.");
      return;
    }

    setBusy(true);

    try {
      const response = await fetch(config.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          company: companyInput ? companyInput.value : "",
          source: "landing",
          ...readUtmParams(),
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data.ok) {
        const msg =
          typeof data.message === "string" && data.message
            ? data.message
            : "Something went wrong saving your email. Please try again.";
        showError(msg);
        return;
      }

      const unlocked = {
        email: data.email || email,
        mode: data.mode || (data.testflightUrl ? "instant" : "waitlist"),
        alreadySignedUp: Boolean(data.alreadySignedUp),
        testflightUrl: typeof data.testflightUrl === "string" ? data.testflightUrl : null,
      };

      persistUnlock(unlocked);
      showUnlockedState(unlocked);
      track("beta_signup_unlocked", {
        mode: unlocked.mode,
        already_signed_up: unlocked.alreadySignedUp,
      });
    } catch {
      showError("Could not reach the signup server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  });

  emailInput.addEventListener("input", () => {
    if (!errorEl.hidden) clearError();
  });

  if (openTestflightLink) {
    openTestflightLink.addEventListener("click", () => track("beta_testflight_clicked"));
  }

  if (copyLinkBtn) {
    copyLinkBtn.addEventListener("click", async () => {
      const url = copyLinkBtn.dataset.url;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        const prev = copyLinkBtn.textContent;
        copyLinkBtn.textContent = "Copied!";
        setTimeout(() => {
          copyLinkBtn.textContent = prev;
        }, 1800);
        track("beta_testflight_link_copied");
      } catch {
        window.prompt("Copy your TestFlight link:", url);
      }
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      try {
        sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
      unlockedEl.hidden = true;
      form.hidden = false;
      emailInput.value = "";
      clearError();
      emailInput.focus();
    });
  }

  if (headerEl && typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty("--bar-height", `${headerEl.offsetHeight}px`);
    });
    observer.observe(headerEl);
  }

  // Browsers with scroll timelines animate the camera entirely in CSS.
  const camera = document.getElementById("phone-camera");
  const hasScrollTimeline = window.CSS?.supports("(animation-timeline: scroll()) and (animation-range: 0px 320px)");
  if (camera && typeof window.matchMedia === "function" && !hasScrollTimeline) {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const angles = [
      [5, 8, 49, -12, -25, 1.12],
      [3, 11, 22, -6, -10, 1.24],
      [-5, 15, 0, 0, 0, 1.6],
    ];
    let scrollDistance = 0;
    let queuedFrame = 0;

    function drawCamera() {
      queuedFrame = 0;
      if (motion.matches) {
        camera.style.removeProperty("transform");
        return;
      }

      const progress = Math.min(1, Math.max(0, window.scrollY / scrollDistance));
      const segment = progress < .46 ? 0 : 1;
      const time = segment === 0 ? progress / .46 : (progress - .46) / .54;
      const [x, y, tilt, yaw, roll, scale] = angles[segment].map(
        (value, index) => value + (angles[segment + 1][index] - value) * time,
      );
      camera.style.transform = `translate3d(${x}%, ${y}%, 0) rotateX(${tilt}deg) rotateY(${yaw}deg) rotateZ(${roll}deg) scale(${scale})`;
    }

    function requestCameraFrame() {
      if (!queuedFrame) queuedFrame = window.requestAnimationFrame(drawCamera);
    }

    function measureCamera() {
      scrollDistance = Math.min(520, Math.max(255, window.innerWidth * .34));
      requestCameraFrame();
    }

    window.addEventListener("scroll", requestCameraFrame, { passive: true });
    window.addEventListener("resize", measureCamera, { passive: true });
    motion.addEventListener?.("change", requestCameraFrame);
    measureCamera();
  }

  restoreUnlock();
  track("beta_page_view");
})();
