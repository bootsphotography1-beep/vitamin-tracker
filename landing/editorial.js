(() => {
  "use strict";

  const root = document.documentElement;

  const TILE_MS = 420;
  const TILE_FLIP_DEG = 55;
  const TILE_FACE_UP_AT = .4;
  const TILE_FADE_FROM = .4;
  const TILE_FADE_IN_AT = .25;
  const TILE_SAMPLES = 14;

  // y(x) of cubic-bezier(.2, .8, .2, 1), as in the app, so the flip can finish at 40% of the
  // time while the move keeps the tile curve.
  function tileEase(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const axis = (a, b, u) => 3 * a * (1 - u) * (1 - u) * u + 3 * b * (1 - u) * u * u + u * u * u;
    let low = 0;
    let high = 1;
    let u = t;
    for (let i = 0; i < 24; i += 1) {
      u = (low + high) / 2;
      if (axis(.2, .2, u) < t) low = u;
      else high = u;
    }
    return axis(.8, 1, u);
  }

  function tileFlight(rise, scale) {
    return Array.from({ length: TILE_SAMPLES + 1 }, (_, i) => {
      const time = i / TILE_SAMPLES;
      const move = tileEase(time);
      const turn = TILE_FLIP_DEG * (1 - tileEase(Math.min(1, time / TILE_FACE_UP_AT)));
      return {
        offset: time,
        opacity: TILE_FADE_FROM + (1 - TILE_FADE_FROM) * Math.min(1, time / TILE_FADE_IN_AT),
        transform: `translate3d(0, ${(rise * (1 - move)).toFixed(2)}px, 0) scale(${(scale + (1 - scale) * move).toFixed(4)}) rotateY(${turn.toFixed(2)}deg)`,
      };
    });
  }
  const motion = window.matchMedia?.("(prefers-reduced-motion: no-preference)");
  const canAnimate = Boolean(motion?.matches && "IntersectionObserver" in window);

  // Wrap each word in a span so it can lift out of a blur, keeping any inline markup (em, sup).
  function splitWords(element, className, startIndex = 0) {
    let index = startIndex;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (node.parentElement?.closest("sup")) continue;
      const parts = node.textContent.split(/(\s+)/);
      if (parts.every((part) => !part.trim())) continue;
      const fragment = document.createDocumentFragment();
      for (const part of parts) {
        if (!part) continue;
        if (!part.trim()) {
          fragment.append(part);
          continue;
        }
        const word = document.createElement("span");
        word.className = className;
        word.style.setProperty("--i", String(index));
        word.textContent = part;
        fragment.append(word);
        index += 1;
      }
      node.replaceWith(fragment);
    }
    return index;
  }

  // In the nutrient runs each name plus its index number is one unit.
  function splitRun(run) {
    const sups = Array.from(run.querySelectorAll("sup"));
    let start = run.firstChild;
    sups.forEach((sup, index) => {
      const unit = document.createElement("span");
      unit.className = "n";
      unit.style.setProperty("--i", String(index));
      const nodes = [];
      for (let node = start; node && node !== sup.nextSibling; node = node.nextSibling) nodes.push(node);
      start = sup.nextSibling;
      const leading = nodes[0]?.nodeType === Node.TEXT_NODE ? nodes[0].textContent.match(/^\s*/)[0] : "";
      if (leading) nodes[0].textContent = nodes[0].textContent.slice(leading.length);
      sup.before(unit);
      unit.append(...nodes);
      if (leading) unit.before(leading);
    });
  }

  // Each nutrient name and its number stay on one line, with or without motion.
  document.querySelectorAll("[data-run]").forEach(splitRun);

  if (!canAnimate) root.classList.remove("motion");
  if (canAnimate) {
    root.classList.add("motion");
    document.querySelectorAll("[data-reveal]").forEach((element) => {
      splitWords(element, "w");
      element.classList.add("is-split");
    });
    document.querySelectorAll("[data-rule]").forEach((rule) => rule.classList.add("is-armed"));

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-in");
        observer.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -8% 0px", threshold: .15 });
    document.querySelectorAll("[data-reveal], [data-run], [data-rule]").forEach((element) => observer.observe(element));
  }

  // The TestFlight tile slides up the way a micronutrient tile flies out of the score ring in
  // the app (NutrientMap.tsx): 420ms on cubic-bezier(.2, .8, .2, 1) sampled into linear keyframes,
  // turned 55° and face-up by 40% of the flight, fading in from 0.4 over the first quarter.
  const tile = document.querySelector("[data-tile]");
  if (tile) {
    if (!canAnimate || typeof tile.animate !== "function") {
      tile.dataset.tile = "landed";
    } else {
      tile.dataset.tile = "waiting";
      let launched = false;
      const launch = () => {
        if (launched) return;
        launched = true;
        tileObserver.disconnect();
        const box = tile.getBoundingClientRect();
        // Same depth as a tile in the app, scaled to this tile's width.
        tile.parentElement.style.perspective = `${Math.round(box.width * 7.5)}px`;
        // It leaves from the bottom edge of the screen and rises into its slot.
        const rise = Math.max(box.height * .9, window.innerHeight - box.top);
        tile.dataset.tile = "flying";
        const flight = tile.animate(tileFlight(rise, .5), { duration: TILE_MS, easing: "linear", fill: "backwards" });
        const land = () => { tile.dataset.tile = "landed"; };
        flight.finished.then(land, land);
      };
      const tileObserver = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) launch();
      }, { threshold: .6 });
      tileObserver.observe(tile.parentElement);
      // Keyboard users (and the skip link) never meet an invisible tile.
      tile.addEventListener("focusin", launch);
    }
  }

  // The nutrient field: a Three.js shader, loaded only near the section and only with WebGL 2.
  const section = document.querySelector("[data-spectrum]");
  const field = section?.querySelector(".spectrum-field");
  if (!section || !field || !("IntersectionObserver" in window)) return;

  let spectrum = null;
  let requested = false;
  let visible = false;
  let frame = 0;
  let startTime = 0;
  const pointer = { x: .7, y: .45, tx: .7, ty: .45 };

  function progress() {
    const box = section.getBoundingClientRect();
    const span = box.height + window.innerHeight;
    return Math.max(0, Math.min(1, (window.innerHeight - box.top) / span));
  }

  function tick(now) {
    frame = 0;
    if (!spectrum) return;
    pointer.x += (pointer.tx - pointer.x) * .045;
    pointer.y += (pointer.ty - pointer.y) * .045;
    spectrum.render((now - startTime) / 1000, progress(), pointer.x, pointer.y);
    if (visible && motion?.matches && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function play() {
    if (!spectrum || frame) return;
    frame = requestAnimationFrame(tick);
  }

  async function mount() {
    if (requested) return;
    requested = true;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
    if (!context) return;
    try {
      const { mountSpectrum } = await import("./spectrum.js");
      if (context.isContextLost()) return;
      field.append(canvas);
      spectrum = mountSpectrum(canvas, context);
      spectrum.resize(field.clientWidth, field.clientHeight);
      startTime = performance.now();
      requestAnimationFrame(() => field.classList.add("is-live"));
      canvas.addEventListener("webglcontextlost", () => {
        cancelAnimationFrame(frame);
        frame = 0;
        spectrum?.dispose();
        spectrum = null;
        field.classList.remove("is-live");
      }, { once: true });
      play();
    } catch {
      canvas.remove();
      spectrum = null;
    }
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) {
      mount();
      play();
    }
  }, { rootMargin: "300px 0px" }).observe(section);

  section.addEventListener("pointermove", (event) => {
    const box = field.getBoundingClientRect();
    pointer.tx = (event.clientX - box.left) / box.width;
    pointer.ty = 1 - (event.clientY - box.top) / box.height;
  }, { passive: true });

  window.addEventListener("scroll", () => {
    // Reduced motion still follows scroll, one still frame at a time.
    if (spectrum && visible && !motion?.matches && !frame) frame = requestAnimationFrame(tick);
  }, { passive: true });

  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => {
      spectrum?.resize(field.clientWidth, field.clientHeight);
      if (spectrum && !frame) frame = requestAnimationFrame(tick);
    }).observe(field);
  }

  document.addEventListener("visibilitychange", play);
  motion?.addEventListener?.("change", play);
})();
