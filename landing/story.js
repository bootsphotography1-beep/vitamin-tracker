(() => {
  "use strict";

  const root = document.documentElement;
  const story = document.querySelector("[data-story]");
  const stage = story?.querySelector(".story-stage");
  if (!story || !stage) return;

  const motion = window.matchMedia?.("(prefers-reduced-motion: no-preference)");
  function webgl2() {
    try {
      const probe = document.createElement("canvas");
      const gl = probe.getContext("webgl2");
      if (!gl) return false;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return true;
    } catch {
      return false;
    }
  }
  /* ---- Analytics (analytics.js): how far each visit gets through the story, so we can see where people leave ---- */
  const analytics = window.mikeAnalytics || { capture() {}, register() {} };
  const BEAT_NAMES = ["food", "chat", "nutrients", "ring", "fill", "mike", "signup"];
  const beatEls = Array.from(story.querySelectorAll(".beat"));
  let furthest = 0;   // the furthest beat reached on this visit (1-7); 0 until the story shows
  let shownAs = "";   // "3d" or "static", once the visitor can see the story
  let jumped = false; // the skip link jumps over beats, so those do not count as seen

  function reach(n) {
    if (!shownAs || n <= furthest) return;
    // Scrolling passes through every beat on the way, even in one quick fling.
    for (let k = jumped ? n : furthest + 1; k <= n; k += 1) {
      // From here on every event carries it, including PostHog's page-leave event.
      analytics.register({ story_furthest_beat: k, story_furthest_beat_name: BEAT_NAMES[k - 1] });
      const heading = beatEls[k - 1]?.querySelector("h1, h2");
      analytics.capture("story_beat_reached", {
        beat: k,
        beat_name: BEAT_NAMES[k - 1],
        beat_caption: heading ? heading.textContent.replace(/\s+/g, " ").trim() : "",
      }, { instant: true });
    }
    furthest = n;
  }

  function showStory(mode, details) {
    shownAs = mode;
    analytics.register({ story_mode: mode });
    analytics.capture("story_ready", { story_mode: mode, load_ms: Math.round(performance.now()), ...details }, { instant: true });
    analytics.start?.();
  }

  function skippedToSignup() {
    if (jumped || furthest >= BEAT_NAMES.length) return;
    jumped = true;
    analytics.capture("story_skipped_to_signup", { from_beat: furthest }, { instant: true });
  }
  document.querySelector(".skip-signup")?.addEventListener("click", skippedToSignup);

  /* On the plain page, a beat counts once its top is 60% of the way up the screen. */
  function watchPlainPage() {
    if (!("IntersectionObserver" in window)) return;
    const seen = new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) reach(beatEls.indexOf(entry.target) + 1); });
    }, { rootMargin: "0px 0px -40% 0px" });
    beatEls.forEach((el) => seen.observe(el));
  }

  const motionOk = Boolean(motion?.matches);
  const gl2 = motionOk && webgl2();
  const live = gl2 && "ResizeObserver" in window;
  if (!live) {
    root.classList.remove("story-on");
    showStory("static", { static_reason: !motionOk ? "reduced_motion" : !gl2 ? "no_webgl" : "old_browser" });
    watchPlainPage();
    return;
  }
  root.classList.add("story-on");

  const beats = beatEls.map((el) => ({ el, copy: el.querySelector(".beat-copy") }));
  const tiles = Array.from(story.querySelectorAll(".nt")).map((el) => ({
    el,
    pct: el.querySelector(".nt-pct"),
    word: el.querySelector(".nt-word"),
    shown: "",
    // as written in the page (all covered), to put back if the 3D gives up
    base: { style: el.getAttribute("style") || "", pct: el.querySelector(".nt-pct")?.textContent, word: el.querySelector(".nt-word")?.textContent },
  }));
  const signupTile = story.querySelector("[data-tile]");
  const slot = signupTile?.closest(".tile-slot");
  const glHost = story.querySelector(".story-gl");

  /* When each caption is on screen; the words always describe what is drawn. */
  const RANGES = [[-1, 0.105], [0.12, 0.205], [0.22, 0.365], [0.375, 0.51], [0.52, 0.69], [0.725, 0.885], [0.905, 2]];
  const FADE = 0.012;

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const span = (p, a, b) => clamp((p - a) / (b - a));
  const smooth = (t) => t * t * (3 - 2 * t);

  /* The app's palette for a segment's top face: red (missing) -> amber (half) -> green (covered). */
  const PAL = { missing: [0xd9, 0x30, 0x36], mid: [0xc7, 0x7a, 0x0a], accent: [0x1f, 0x92, 0x54] };
  function coverageColor(k) {
    const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const c = k < 0.5 ? mix(PAL.missing, PAL.mid, k / 0.5) : mix(PAL.mid, PAL.accent, (k - 0.5) / 0.5);
    return `rgb(${c[0]} ${c[1]} ${c[2]})`;
  }
  /* The app's tile words (NutrientMap.tsx). */
  function statusOf(k) {
    const pct = Math.round(k * 100);
    if (k >= 1) return ["100%", "Covered"];
    if (pct === 0) return ["0%", "Missing"];
    return [`${Math.min(99, pct)}%`, pct >= 50 ? "Getting there" : "Low"];
  }

  let api = null;
  let T = null;
  let ease = (t) => t;
  let W = 0, H = 0, top = 0, travel = 1;
  let starts = [];      // where each tile leaves the ring (stage px)
  let slots = [];       // each tile's resting centre (stage px)
  let tileSize = 80;
  let signupRest = null;
  let frame = 0;
  let last = -1;

  /* Each tile fills at its own pace inside the fill window (a fixed shuffle, so it replays the same). */
  const fillWindow = tiles.map((_, i) => {
    const a = ((i * 37) % 28) / 28, b = ((i * 11) % 28) / 28;
    return [a * 0.55, 0.45 + b * 0.55];
  });

  // The stage fills the large viewport so nothing is cut off behind a browser toolbar;
  // S is the part that is always visible (the small viewport), where everything is placed.
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  let S = 0;

  function measure() {
    W = stage.clientWidth;
    H = stage.clientHeight;
    S = Math.min(H, probe.offsetHeight || H);
    const rect = story.getBoundingClientRect();
    top = window.scrollY + rect.top;
    travel = Math.max(1, story.offsetHeight - H);
    const stageRect = stage.getBoundingClientRect();
    slots = tiles.map(({ el }) => {
      const r = el.offsetParent ? { x: el.offsetLeft + el.offsetParent.getBoundingClientRect().left - stageRect.left, y: el.offsetTop + el.offsetParent.getBoundingClientRect().top - stageRect.top } : { x: 0, y: 0 };
      return { x: r.x + el.offsetWidth / 2, y: r.y + el.offsetHeight / 2, w: el.offsetWidth, h: el.offsetHeight };
    });
    tileSize = slots[0]?.h || 80;
    if (slot) {
      const r = slot.getBoundingClientRect();
      signupRest = { top: r.top - stageRect.top, left: r.left - stageRect.left, w: r.width, h: r.height };
    }
    if (api) {
      api.resize(W, H, S);
      starts = tiles.map((_, i) => api.segmentScreen(i, launchAt(i)));
    }
  }

  const launchAt = (i) => T.launchStart + (i / (tiles.length - 1)) * (T.launchEnd - T.launchStart - T.flight);
  /* Which beat a progress is in: a beat is reached once its caption is fully up. */
  const beatAt = (p) => RANGES.reduce((n, [start]) => (p >= start ? n + 1 : n), 0);

  function progress() {
    return clamp((window.scrollY - top) / travel);
  }

  function captions(p) {
    beats.forEach(({ copy }, i) => {
      if (!copy) return;
      const [a, b] = RANGES[i];
      const o = Math.min(span(p, a - FADE, a), 1 - span(p, b - FADE, b));
      const y = (1 - smooth(span(p, a - FADE, a))) * 18 - smooth(span(p, b - FADE, b)) * 18;
      const key = `${o.toFixed(3)}|${y.toFixed(1)}`;
      if (copy.dataset.k === key) return;
      copy.dataset.k = key;
      copy.style.opacity = String(o);
      copy.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`;
    });
  }

  function tileFrame(p) {
    const fillSpan = T.fillEnd - T.fillStart;
    tiles.forEach((tile, i) => {
      const at = launchAt(i);
      const s = slots[i], st = starts[i];
      if (!s || !st || p < at) {
        if (tile.shown !== "hidden") { tile.el.style.opacity = "0"; tile.shown = "hidden"; }
        return;
      }
      // the flight out of the ring: the app's nutrient-map tile flight
      const f = span(p, at, at + T.flight);
      const move = ease(f);
      const turn = 55 * (1 - ease(Math.min(1, f / 0.4)));
      const fade = 0.4 + 0.6 * Math.min(1, f / 0.25);
      const s0 = clamp(st.size / tileSize, 0.18, 0.6);
      let dx = (st.x - s.x) * (1 - move), dy = (st.y - s.y) * (1 - move);
      const scale = s0 + (1 - s0) * move;
      // then it swipes out to the right, rightmost columns first
      const order = 1 - s.x / Math.max(1, W);
      const out = smooth(span(p, T.swipeOut + order * 0.035, T.swipeOut + order * 0.035 + 0.03));
      dx += out * (W - s.x + s.w);
      const opacity = fade * (1 - out);
      // its fill, at its own pace
      const [a, b] = fillWindow[i];
      const k = ease(span(p, T.fillStart + a * fillSpan, T.fillStart + b * fillSpan));
      const [pct, word] = statusOf(k);
      const key = `${dx.toFixed(1)}|${dy.toFixed(1)}|${scale.toFixed(3)}|${turn.toFixed(1)}|${opacity.toFixed(3)}|${pct}`;
      if (tile.shown === key) return;
      tile.shown = key;
      tile.el.style.opacity = opacity.toFixed(3);
      tile.el.style.transform = `perspective(600px) translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(4)}) rotateY(${turn.toFixed(1)}deg)`;
      if (tile.pct.textContent !== pct) {
        tile.pct.textContent = pct;
        tile.word.textContent = word;
        tile.el.style.setProperty("--nm-c", coverageColor(k));
        tile.el.style.setProperty("--nm-fill", `${Math.round(k * 100)}%`);
      }
    });
  }

  function signupFrame(p) {
    if (!signupTile || !signupRest) return null;
    const r = ease(span(p, T.hopEnd, T.riseEnd));
    const from = H - signupRest.top + 24;   // just below the bottom edge
    const dy = (1 - r) * from;
    signupTile.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
    story.classList.toggle("is-signup", r > 0.92);
    return { top: signupRest.top + dy, cx: signupRest.left + signupRest.w / 2 };
  }

  function draw() {
    frame = 0;
    if (dead) return;
    const p = progress();
    if (p === last) return;
    last = p;
    story.dataset.p = p.toFixed(4);
    // The hero's beta button is only tappable while the first beat shows.
    story.classList.toggle("is-hero", p < 0.04);
    captions(p);
    if (!api) return;
    tileFrame(p);
    const tile = signupFrame(p);
    api.render(p, tile);
    reach(beatAt(p));
  }

  function queue() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function relayout() {
    measure();
    last = -1;
    queue();
  }

  // Keyboard users (and the skip link) go straight to the end, where the signup is up.
  const toSignup = () => {
    if (dead || progress() >= 0.97) return;
    skippedToSignup();
    window.scrollTo({ top: top + travel, behavior: "auto" });
  };
  signupTile?.addEventListener("focusin", toSignup);
  document.querySelector(".skip-signup")?.addEventListener("click", (event) => {
    if (!root.classList.contains("story-on")) return;
    event.preventDefault();
    window.scrollTo({ top: top + travel, behavior: "auto" });
    requestAnimationFrame(() => document.getElementById("testflight-join-link")?.focus({ preventScroll: true }));
  });

  const loader = document.querySelector(".story-loader");
  const progressTo = (v) => loader?.style.setProperty("--load", String(clamp(v)));
  // Everything renders before the story shows: the page waits behind a loader, at the top, until the
  // 3D is built, every shader is compiled and a first frame is drawn.
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.scrollTo(0, 0);

  let dead = false;
  async function start() {
    progressTo(0.1);
    const canvas = document.createElement("canvas");
    canvas.className = "story-canvas";
    const context = canvas.getContext("webgl2", { antialias: true, alpha: true, powerPreference: "high-performance" });
    if (!context) throw new Error("no webgl2");
    glHost.append(canvas);
    const mod = await import("./story3d.js");
    if (dead) return;
    progressTo(0.35);
    T = mod.T;
    ease = mod.tileEase;
    tiles.forEach((tile, i) => { tile.el.dataset.launch = launchAt(i).toFixed(4); });
    api = await mod.mountStory(canvas, context, {
      screens: ["./assets/screens/story-food.jpg", "./assets/screens/story-chat.2.jpg", "./assets/screens/story-today.2.jpg"],
      onProgress: progressTo,
    });
    if (dead) return;
    measure();
    await api.warm(W, H, S);
    if (dead) return;
    canvas.addEventListener("webglcontextlost", () => fallBack("context_lost"), { once: true });
    story.classList.add("is-ready");
    relayout();
    draw();
    // reveal on the next frame, once the first real frame is on screen
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (dead) return;
    root.classList.add("story-ready");
    showStory("3d", {});
    reach(beatAt(progress()));
  }

  function fallBack(reason = "error") {
    // No 3D (or too slow to load): the static page, right away.
    if (dead) return;
    dead = true;
    api = null;
    root.classList.remove("story-on");
    root.classList.add("story-ready");
    story.classList.remove("is-ready", "is-signup");
    glHost.replaceChildren();
    // Put back what the story changed, so the plain page shows as written.
    beats.forEach(({ copy }) => {
      if (!copy) return;
      copy.style.removeProperty("opacity");
      copy.style.removeProperty("transform");
      delete copy.dataset.k;
    });
    tiles.forEach((tile) => {
      tile.el.setAttribute("style", tile.base.style);
      if (tile.pct) tile.pct.textContent = tile.base.pct;
      if (tile.word) tile.word.textContent = tile.base.word;
    });
    signupTile?.style.removeProperty("transform");
    if (shownAs) {
      shownAs = "static";
      analytics.register({ story_mode: "static" });
      analytics.capture("story_fallback", { reason, at_beat: furthest }, { instant: true });
    } else {
      showStory("static", { fallback_reason: reason });
    }
    watchPlainPage();
  }

  measure();
  queue();
  window.addEventListener("scroll", queue, { passive: true });
  // The stage, and the signup tile: it changes height when you join, and Mike holds its top edge.
  const sizes = new ResizeObserver(relayout);
  sizes.observe(stage);
  if (signupTile) sizes.observe(signupTile);
  const giveUp = setTimeout(() => { if (!root.classList.contains("story-ready")) fallBack("timeout"); }, 15000);
  start().then(() => clearTimeout(giveUp), () => { clearTimeout(giveUp); fallBack("error"); });
})();
