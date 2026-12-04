(() => {
  "use strict";

  const STORAGE_KEY = "mike_beta_unlock_v1";
  const EMAIL_REGEX =
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

  const config = Object.assign(
    {
      endpoint: "",
      testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
    },
    window.MIKE_BETA_CONFIG || {},
  );
  // Analytics (analytics.js) sees each signup step, never the email itself.
  const analytics = window.mikeAnalytics || { capture() {}, register() {} };

  const form = document.getElementById("beta-form");
  const emailInput = document.getElementById("beta-email");
  const companyInput = document.getElementById("beta-company");
  const submitBtn = document.getElementById("beta-submit");
  const errorEl = document.getElementById("beta-error");
  const unlockedEl = document.getElementById("beta-unlocked");
  const unlockTitleEl = document.getElementById("unlock-title");
  const appStoreLink = document.getElementById("testflight-appstore-link");
  const confirmation = unlockedEl?.querySelector(".signup-confirmation");
  const tile = form?.closest("[data-tile]");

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

  function failed(reason) {
    analytics.capture("beta_signup_failed", { reason }, { instant: true });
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

  // The tile's bar fills like a nutrient tile's: half with a valid email, full once joined.
  function setTileFill(percent) {
    tile?.style.setProperty("--tile-fill", `${percent}%`);
  }

  // Signing up puts you on the list: we let people know when the first public beta is available,
  // so the TestFlight join link is never shown here, even if the server sends one back.
  function showUnlockedState(state) {
    const wasInForm = form.contains(document.activeElement);
    form.hidden = true;
    unlockedEl.hidden = false;
    setTileFill(100);
    if (unlockTitleEl) unlockTitleEl.textContent = state.alreadySignedUp ? "You’re already on the list." : "You’re on the list.";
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
        analytics.register({ beta_signed_up: true });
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
      failed(email ? "invalid_email" : "empty_email");
      emailInput.focus();
      return;
    }

    if (!config.endpoint) {
      showError("Signup is temporarily unavailable. Please try again later.");
      failed("unavailable");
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
        failed(typeof data.error === "string" && /^[a-z_]{1,40}$/.test(data.error) ? data.error : `http_${response.status}`);
        return;
      }

      const unlocked = {
        email: data.email || email,
        mode: data.mode || (data.testflightUrl ? "instant" : "waitlist"),
        alreadySignedUp: Boolean(data.alreadySignedUp),
      };

      persistUnlock(unlocked);
      showUnlockedState(unlocked);
      analytics.register({ beta_signed_up: true });
      analytics.capture("beta_signup_unlocked", {
        mode: unlocked.mode,
        already_signed_up: unlocked.alreadySignedUp,
      }, { instant: true });
    } catch {
      showError("Could not reach the signup server. Check your connection and try again.");
      failed("network");
    } finally {
      setBusy(false);
    }
  });

  let started = false;
  emailInput.addEventListener("input", () => {
    setTileFill(EMAIL_REGEX.test(emailInput.value.trim()) ? 50 : 0);
    if (!errorEl.hidden) clearError();
    if (!started) {
      started = true;
      analytics.capture("beta_signup_started", {}, { instant: true });
    }
  });

  if (appStoreLink) {
    // It leaves for the App Store, so this goes as a beacon that outlives the page.
    appStoreLink.addEventListener("click", () => analytics.capture("beta_testflight_install_clicked", {}, { beacon: true }));
  }

  restoreUnlock();
})();
