(() => {
  "use strict";

  const tour = document.querySelector("[data-phone-tour]");
  const scene = tour?.querySelector(".hero-scene");
  const stage = tour?.querySelector(".camera-stage");
  const depth = stage?.querySelector(".camera-depth");
  const camera = depth?.querySelector(".phone-camera");
  const screens = camera?.querySelector(".phone-screens");
  if (!scene || !camera?.animate || !screens || !window.matchMedia) return;

  const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 350px)");
  const embeddedScroller = tour.closest("[data-tour-scroll]");
  const scroller = embeddedScroller || document.scrollingElement;
  const scrollTarget = embeddedScroller || window;
  const hasTimeline = typeof ScrollTimeline === "function" && "rangeEnd" in Animation.prototype;
  const timeline = hasTimeline ? new ScrollTimeline({ source: scroller, axis: "block" }) : null;
  const ease = "cubic-bezier(.34, .03, .28, 1)";
  const exitAt = .74;

  // Translation as a fraction of the phone size, then pitch, yaw, roll and scale.
  const cameraTrack = [
    { offset: 0, pose: [.04, .09, 46, -15, -23, 1.04] },
    { offset: .26, pose: [.01, .05, 12, -6, -6, 1.02] },
    { offset: .53, pose: [0, .09, 0, 0, 0, 1.22] },
    { offset: .69, pose: [0, .09, 0, 0, 0, 1.22] },
    { offset: .91, pose: [0, .13, 0, 0, 0, 1.02] },
    { offset: 1, pose: [0, .13, 0, 0, 0, 1.02] },
  ];
  const screenTrack = [
    { offset: 0, pose: [0] },
    { offset: .29, pose: [0] },
    { offset: .50, pose: [1] },
    { offset: .68, pose: [1] },
    { offset: .88, pose: [2] },
    { offset: 1, pose: [2] },
  ];
  const cameraMoves = cameraTrack.map(({ offset, pose: [x, y, pitch, yaw, roll, zoom] }) => ({
    offset,
    easing: ease,
    transform: `translate3d(${x * 100}%, ${y * 100}%, 0) rotateX(${pitch}deg) rotateY(${yaw}deg) rotateZ(${roll}deg) scale(${zoom})`,
  }));
  const screenMoves = screenTrack.map(({ offset, pose: [index] }) => ({
    offset,
    easing: ease,
    transform: `translateX(${-index * 100}%)`,
  }));

  let animations = [];
  let exitAnimation = null;
  let start = 0;
  let distance = 0;
  let frame = 0;
  let inView = false;
  let sceneRequested = false;
  let phone = null;
  let lastProgress = null;

  function sample(track, progress) {
    const next = track.findIndex(({ offset }) => offset >= progress);
    if (next === 0) return track[0].pose;

    const from = track[next - 1];
    const to = track[next];
    const fraction = (progress - from.offset) / (to.offset - from.offset);
    if (fraction === 1) return to.pose;

    // Resolve the same cubic-bezier timing curve as the CSS fallback.
    const bezier = (t, first, second) => 3 * (1 - t) * t * ((1 - t) * first + t * second) + t ** 3;
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 12; iteration += 1) {
      const midpoint = (low + high) / 2;
      if (bezier(midpoint, .34, .28) < fraction) low = midpoint;
      else high = midpoint;
    }
    const amount = bezier((low + high) / 2, .03, 1);
    return from.pose.map((value, index) => value + (to.pose[index] - value) * amount);
  }

  // Mark the shot on screen so the hero's numbered index follows the phone.
  function markShot() {
    if (!distance) return;
    const progress = Math.max(0, Math.min(1, (scroller.scrollTop - start) / distance));
    const shot = String(Math.round(sample(screenTrack, Math.min(1, progress / exitAt))[0]));
    if (tour.dataset.shot !== shot) tour.dataset.shot = shot;
  }

  function draw() {
    frame = 0;
    if (!animations.length || !distance) return;
    const progress = Math.max(0, Math.min(1, (scroller.scrollTop - start) / distance));
    const tourProgress = Math.min(1, progress / exitAt);
    if (!timeline) {
      for (const animation of animations) animation.currentTime = tourProgress * 1000;
      const exitProgress = Math.max(0, (progress - exitAt) / (1 - exitAt));
      exitAnimation.currentTime = exitProgress * 1000;
    }
    if (phone && inView && !document.hidden && tourProgress !== lastProgress) {
      phone.draw(sample(cameraTrack, tourProgress), sample(screenTrack, tourProgress)[0]);
      lastProgress = tourProgress;
      depth.classList.add("has-3d-phone");
    }
  }

  function queueFrame() {
    if (!frame && animations.length && (!timeline || (phone && inView && !document.hidden))) {
      frame = requestAnimationFrame(draw);
    }
  }

  function refresh() {
    if (!motion.matches) {
      tour.classList.remove("is-pinned");
      depth.classList.remove("has-3d-phone");
      animations.forEach((animation) => animation.cancel());
      animations = [];
      exitAnimation?.cancel();
      exitAnimation = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      return;
    }

    tour.classList.add("is-pinned");
    const scrollerTop = embeddedScroller ? embeddedScroller.getBoundingClientRect().top + embeddedScroller.clientTop : 0;
    start = Math.max(0, Math.round(scroller.scrollTop + tour.getBoundingClientRect().top - scrollerTop));
    const stageHeight = scene.offsetHeight;
    distance = tour.offsetHeight - stageHeight;
    if (distance <= 0) return;

    // Size the rendered phone first: its overscan decides how far the exit has to go.
    if (phone) {
      phone.resize(camera.offsetWidth, parseFloat(getComputedStyle(depth).perspective));
      lastProgress = null;
    }

    // Move the shared phone layer so the rendered body, shadow and CSS fallback exit together,
    // far enough that the whole layer (render overscan included) clears the top of the screen.
    let stageTop = 0;
    for (let node = depth; node && node !== scene; node = node.offsetParent) stageTop += node.offsetTop;
    const render = depth.querySelector(".phone-render");
    const renderBottom = render ? render.offsetTop + render.offsetHeight : 0;
    const exitDistance = stageTop + Math.max(stageHeight + camera.offsetHeight / 2, renderBottom) + 4;
    const exitMoves = [
      { transform: "translateY(0)", easing: "cubic-bezier(.5, 0, .8, .65)" },
      { transform: `translateY(-${exitDistance}px)` },
    ];
    if (!animations.length) {
      const options = timeline
        ? { timeline, duration: "auto", fill: "both" }
        : { duration: 1000, fill: "both" };
      animations = [camera.animate(cameraMoves, options), screens.animate(screenMoves, options)];
      exitAnimation = depth.animate(exitMoves, options);
      if (!timeline) {
        animations.forEach((animation) => animation.pause());
        exitAnimation.pause();
      }
    } else {
      exitAnimation.effect.setKeyframes(exitMoves);
    }

    if (timeline) {
      const finalShot = start + distance * exitAt;
      for (const animation of animations) {
        animation.rangeStart = `${start}px`;
        animation.rangeEnd = `${finalShot}px`;
      }
      exitAnimation.rangeStart = `${finalShot}px`;
      exitAnimation.rangeEnd = `${start + distance}px`;
    }

    markShot();
    queueFrame();
    startPhoneScene();
  }

  function restoreFallback() {
    depth.classList.remove("has-3d-phone");
    phone?.dispose();
    phone = null;
  }

  async function startPhoneScene() {
    if (sceneRequested || !inView || !motion.matches || document.hidden) return;
    sceneRequested = true;
    const canvas = document.createElement("canvas");
    canvas.className = "phone-render";
    canvas.setAttribute("aria-hidden", "true");
    try {
      const context = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
      if (!context) return;
      const images = Array.from(screens.querySelectorAll("img"));
      const [{ mountPhoneScene }] = await Promise.all([
        import("./phone-scene.js"),
        Promise.all(images.map((image) => image.decode())),
      ]);
      if (context.isContextLost()) return;
      phone = mountPhoneScene(depth, canvas, context, images);
      canvas.addEventListener("webglcontextlost", restoreFallback, { once: true });
      refresh();
    } catch {
      restoreFallback();
      canvas.remove();
    }
  }

  scrollTarget.addEventListener("scroll", () => {
    markShot();
    queueFrame();
  }, { passive: true });
  window.addEventListener("resize", refresh, { passive: true });
  motion.addEventListener("change", refresh);
  document.addEventListener("visibilitychange", () => {
    startPhoneScene();
    queueFrame();
  });
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(refresh);
    observer.observe(tour);
    observer.observe(depth);
  }
  if (typeof IntersectionObserver !== "undefined") {
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      startPhoneScene();
      queueFrame();
    }, { root: embeddedScroller });
    observer.observe(stage);
  }
  refresh();
})();
