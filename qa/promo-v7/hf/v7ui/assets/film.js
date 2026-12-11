/* Mike promo v7: shared motion helpers for both HyperFrames films (copied into each project as assets/film.js).
   House curves from VIDEOCREATOR section 6.1; caption reveal from section 15.5. Everything is a pure function of the
   timeline position: no clocks, no random numbers, no state carried between frames. */
(function () {
  function bez(x1, y1, x2, y2) {
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let lo = 0, hi = 1, t = 0.5;
      for (let i = 0; i < 32; i++) {
        t = (lo + hi) / 2;
        const bx = 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
        if (bx < x) lo = t; else hi = t;
      }
      t = (lo + hi) / 2;
      return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
    };
  }
  const E = {
    MOVE: bez(0.42, 0, 0.12, 1),   // entries and moves, no overshoot
    EXIT: bez(0.5, 0, 0.85, 0.45), // exits accelerate out
    STAGE: bez(0.62, 0, 0.14, 1),  // big staging moves
    EASY: bez(0.33, 0, 0.67, 1),   // pushes, settles, fades
    expoOut: (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
    backOut: (s) => (x) => { const t = x - 1; return t * t * ((s + 1) * t + s) + 1; },
  };
  const F = (n) => n / 30;

  /* A caption: lines of words; a word wrapped in *stars* takes the accent colour. Spaces are text nodes between
     inline-block spans (VIDEOCREATOR 6.4: spaces inside the spans collapse). */
  function caption(el, lines, accent) {
    el.textContent = "";
    const words = [];
    lines.forEach((line) => {
      const row = document.createElement("div");
      row.className = "cap-line";
      line.split(" ").forEach((w, i) => {
        if (i) row.appendChild(document.createTextNode(" "));
        const s = document.createElement("span");
        s.className = "w";
        const isAccent = /^\*.*\*[?.,!]?$/.test(w);
        s.textContent = w.replace(/\*/g, "");
        if (isAccent) { s.classList.add("accent"); if (accent) s.style.color = accent; }
        row.appendChild(s);
        words.push(s);
      });
      el.appendChild(row);
    });
    return words;
  }
  /* v4 word reveal: each word rises 22 px out of a 12 px blur over 14 f on expo-out, 3 f stagger;
     exit up 18 px into an 8 px blur over 10 f on EXIT. */
  function captionIn(tl, words, t) {
    words.forEach((w, i) => {
      tl.fromTo(w, { y: 22, opacity: 0, filter: "blur(12px)" },
        { y: 0, opacity: 1, filter: "blur(0px)", duration: F(14), ease: E.expoOut, immediateRender: true }, t + i * F(3));
    });
  }
  function captionOut(tl, words, t) {
    tl.to(words, { y: -18, opacity: 0, filter: "blur(8px)", duration: F(10), ease: E.EXIT }, t);
  }
  /* House float: a 16 x 9 px ellipse on a 110 f cycle, as finite sine tweens (no repeat: -1). */
  function float(tl, el, t0, t1, ax = 8, ay = 4.5, period = 110 / 30, phase = 0) {
    const proxy = { u: 0 };
    tl.fromTo(proxy, { u: 0 }, {
      u: 1, duration: t1 - t0, ease: "none",
      onUpdate() {
        const s = t0 + proxy.u * (t1 - t0);
        const a = (2 * Math.PI * (s - t0)) / period + phase;
        const ramp = Math.min(1, (s - t0) / 0.6);
        gsap.set(el, { "--fx": (ax * Math.sin(a) * ramp).toFixed(2) + "px", "--fy": (ay * Math.sin(2 * a) * ramp).toFixed(2) + "px" });
      },
    }, t0);
  }
  window.Film = { bez, E, F, caption, captionIn, captionOut, float };
})();
