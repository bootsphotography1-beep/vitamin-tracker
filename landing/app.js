(() => {
  "use strict";

  const STORAGE_KEY = "mike_beta_unlock_v1";
  const EMAIL_REGEX =
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

  const CYCLE_PHRASES = [
    "how you feel",
    "28 micronutrients",
    "macros & micros",
    "steady energy",
  ];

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
  const closingCtaBtn = document.getElementById("closing-cta-btn");
  const headerEl = document.getElementById("site-header");
  const cycleWordEl = document.getElementById("hero-cycle-word");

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
    emailInput.disabled = isBusy;
    submitBtn.textContent = isBusy ? "Unlocking…" : "Get TestFlight →";
  }

  function showUnlockedState(state) {
    form.hidden = true;
    unlockedEl.hidden = false;

    const hasInstantLink =
      state.mode === "instant" &&
      typeof state.testflightUrl === "string" &&
      state.testflightUrl.startsWith("https://testflight.apple.com/");

    if (hasInstantLink) {
      unlockTitleEl.textContent = state.alreadySignedUp
        ? "Welcome back — your TestFlight link is ready"
        : "You're in — open Mike in TestFlight";
      unlockSubEl.textContent = `Saved ${state.email}. Open below on your iPhone to install.`;
      openTestflightLink.href = state.testflightUrl;
      openTestflightLink.hidden = false;
      copyLinkBtn.hidden = false;
      copyLinkBtn.dataset.url = state.testflightUrl;
      unlockStepsEl.hidden = false;
      if (closingCtaBtn) {
        closingCtaBtn.textContent = "Open in TestFlight →";
        closingCtaBtn.href = state.testflightUrl;
        closingCtaBtn.target = "_blank";
        closingCtaBtn.rel = "noopener noreferrer";
      }
    } else {
      unlockTitleEl.textContent = state.alreadySignedUp
        ? "You're already on the beta list"
        : "You're on the beta list";
      unlockSubEl.textContent = `Saved ${state.email} — we'll email your TestFlight invite shortly.`;
      openTestflightLink.hidden = true;
      copyLinkBtn.hidden = true;
      unlockStepsEl.hidden = true;
    }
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
    clearError();

    const email = emailInput.value.trim().toLowerCase();
    if (!email || !EMAIL_REGEX.test(email)) {
      showError("Enter a valid email address you can open on your iPhone.");
      emailInput.focus();
      return;
    }

    if (!config.endpoint) {
      showError("Signup endpoint isn't configured yet. Check landing/config.js.");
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
      if (closingCtaBtn) {
        closingCtaBtn.textContent = "Get TestFlight access ↑";
        closingCtaBtn.href = "#beta-signup-card";
        closingCtaBtn.removeAttribute("target");
        closingCtaBtn.removeAttribute("rel");
      }
    });
  }

  document.querySelectorAll("[data-focus-email]").forEach((el) => {
    el.addEventListener("click", () => {
      if (!form.hidden) {
        setTimeout(() => emailInput.focus({ preventScroll: true }), 320);
      }
    });
  });

  if (headerEl) {
    const syncHeader = () => headerEl.classList.toggle("is-scrolled", window.scrollY > 10);
    window.addEventListener("scroll", syncHeader, { passive: true });
    syncHeader();
  }

  const prefersReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Rotating hero phrase
  if (cycleWordEl && !prefersReducedMotion) {
    let idx = 0;
    window.setInterval(() => {
      idx = (idx + 1) % CYCLE_PHRASES.length;
      cycleWordEl.classList.add("is-swapping");
      window.setTimeout(() => {
        cycleWordEl.textContent = CYCLE_PHRASES[idx];
        cycleWordEl.classList.remove("is-swapping");
      }, 220);
    }, 2800);
  }

  // Play real app videos ONLY while visible in viewport (saves battery & CPU)
  const videos = Array.from(document.querySelectorAll("video[data-auto-video]"));
  if (videos.length > 0 && !prefersReducedMotion && typeof IntersectionObserver !== "undefined") {
    const videoObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const vid = entry.target;
          if (entry.isIntersecting) {
            const p = vid.play();
            if (p && typeof p.catch === "function") p.catch(() => {});
          } else {
            vid.pause();
          }
        });
      },
      { threshold: 0.25 },
    );
    videos.forEach((vid) => videoObserver.observe(vid));
  }

  // Sticky sidebar scroll-spy
  const chapterSections = Array.from(document.querySelectorAll("[data-chapter-section]"));
  const navLinks = Array.from(document.querySelectorAll("#chapter-nav .sidebar-link"));
  if (
    chapterSections.length > 0 &&
    navLinks.length > 0 &&
    typeof IntersectionObserver !== "undefined"
  ) {
    const setActive = (id) => {
      navLinks.forEach((link) => {
        link.classList.toggle("is-active", link.dataset.chapter === id);
      });
    };
    const chapterObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible && visible.target.id) setActive(visible.target.id);
      },
      { rootMargin: "-18% 0px -55% 0px", threshold: [0.1, 0.35, 0.6] },
    );
    chapterSections.forEach((section) => chapterObserver.observe(section));
  }

  // Interactive Bento 1: Live 28-segment SVG micronutrient ring
  const ringGroup = document.getElementById("sim-ring-segments");
  const scoreEl = document.getElementById("sim-score");
  const mealButtons = Array.from(document.querySelectorAll("[data-meal]"));

  if (ringGroup && scoreEl && mealButtons.length > 0) {
    const MEAL_SEGMENTS = {
      salmon: 12,
      spinach: 7,
      yogurt: 6,
    };
    const TOTAL = 28;
    const ns = "http://www.w3.org/2000/svg";
    const segEls = [];

    for (let i = 0; i < TOTAL; i += 1) {
      const angle = (i / TOTAL) * Math.PI * 2 - Math.PI / 2;
      const r = 56;
      const cx = 70 + Math.cos(angle) * r;
      const cy = 70 + Math.sin(angle) * r;
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", (cx - 3.2).toFixed(2));
      rect.setAttribute("y", (cy - 6.5).toFixed(2));
      rect.setAttribute("width", "6.4");
      rect.setAttribute("height", "13");
      rect.setAttribute("rx", "2");
      rect.setAttribute("class", "ring-seg");
      rect.setAttribute(
        "transform",
        `rotate(${((i / TOTAL) * 360).toFixed(1)} ${cx.toFixed(2)} ${cy.toFixed(2)})`,
      );
      ringGroup.appendChild(rect);
      segEls.push(rect);
    }

    const renderRing = () => {
      let covered = 2;
      mealButtons.forEach((btn) => {
        if (btn.classList.contains("is-on")) {
          covered += MEAL_SEGMENTS[btn.dataset.meal] || 0;
        }
      });
      covered = Math.min(TOTAL, covered);
      const score = Math.round((covered / TOTAL) * 100);
      scoreEl.textContent = String(score);
      segEls.forEach((seg, idx) => {
        const active = idx < covered;
        seg.setAttribute("fill", active ? (idx % 3 === 0 ? "#AFF36A" : "#31DEB6") : "#2A2F34");
        seg.setAttribute("opacity", active ? "1" : "0.65");
      });
    };

    mealButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.classList.toggle("is-on");
        renderRing();
      });
    });
    renderRing();
  }

  // Interactive Bento 2: Logging Mode Switcher
  const logButtons = Array.from(document.querySelectorAll("[data-log-mode]"));
  const logOutput = document.getElementById("sim-log-output");
  if (logButtons.length > 0 && logOutput) {
    const LOG_COPY = {
      photo: "Salmon, avocado &amp; rice &middot; <strong>540 kcal</strong> &middot; Vit D 82%",
      usda: "Atlantic salmon, cooked (150 g) &middot; <strong>309 kcal</strong> &middot; B12 190%",
      barcode: "Greek yogurt 2% (170 g) &middot; <strong>120 kcal</strong> &middot; Calcium 18%",
    };
    logButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        logButtons.forEach((b) => b.classList.toggle("is-active", b === btn));
        logOutput.innerHTML = LOG_COPY[btn.dataset.logMode] || LOG_COPY.photo;
      });
    });
  }

  // Interactive Bento 3: Ask Mike Prompt Switcher
  const askButtons = Array.from(document.querySelectorAll("[data-ask]"));
  const chatReply = document.getElementById("sim-chat-reply");
  if (askButtons.length > 0 && chatReply) {
    const ASK_COPY = {
      foggy:
        "Magnesium (41%) and Iron (38%) are low today — try pumpkin seeds or a spinach omelet next.",
      tired:
        "Vitamin B12 and Folate are behind pace — wild salmon or eggs with greens closes both.",
      workout:
        "You're short on Potassium and Protein — Greek yogurt with berries and oats hits both fast.",
    };
    askButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        askButtons.forEach((b) => b.classList.toggle("is-on", b === btn));
        chatReply.textContent = ASK_COPY[btn.dataset.ask] || ASK_COPY.foggy;
      });
    });
  }

  restoreUnlock();
  track("beta_page_view");
})();
