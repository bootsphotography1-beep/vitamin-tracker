(() => {
  "use strict";

  const app = document.getElementById("mike-demo");
  if (!app) return;

  // Sample portions from the app’s USDA catalogue. Percentages come from
  // computeTotals and buildProgressRow in the app, against general Daily Values.
  // The photo uses the portions shown in the Mike recording, totaling 581 kcal.
  // Breakfast: oats 50 g, blueberries 150 g, milk 195 g, almonds 25 g.
  // Bowl: salmon 140 g, rice 150 g, spinach 40 g, sesame oil 10 g.
  // Other samples: salmon 150 g, spinach 40 g, Chobani blueberry yogurt 150 g.
  const foods = {
    breakfast: { name: "Breakfast", macros: [517.25, 19.42, 70.34, 20.1] },
    bowl: { name: "Salmon bowl", macros: [581, 35.65, 44.34, 27.77] },
    salmon: { name: "Atlantic salmon", macros: [309, 33.15, 0, 18.52] },
    spinach: { name: "Spinach", macros: [9.2, 1.14, 1.45, .16] },
    yogurt: { name: "Blueberry Greek yogurt", macros: [190.5, 15, 15, 9] },
  };

  // Columns are breakfast, the bowl, the salmon search result, the spinach
  // search result, and the scanned yogurt. Null means unavailable or incomparable.
  const nutrientRows = [
    ["Vitamin A", 12.417, 31.578, 11.5, 20.844, null],
    ["Vitamin C", 16.6, 18.244, 6.167, 12.489, 1.333],
    ["Vitamin D", 11.7, 91.7, 98.25, 0, null],
    ["Vitamin E", 50.267, 17, 11.4, 5.4, null],
    ["Vitamin K", 25.283, 162.217, .125, 160.967, null],
    ["Thiamin", 35, 63.333, 42.5, 2.5, null],
    ["Riboflavin", 60, 22.308, 15.385, 6.154, null],
    ["Niacin"],
    ["Vitamin B6", 13.529, 62.941, 57.059, 4.706, null],
    ["Folate", 11.438, 67.675, 12.75, 19.4, null],
    ["Vitamin B12", 42.917, 163.333, 175, 0, null],
    ["Pantothenic acid", 31.2, 54.4, 44.2, .6, null],
    ["Biotin"],
    ["Choline", 13.493, 24.444, 24.682, 1.404, null],
    ["Calcium", 25.865, 5.008, 1.731, 3.046, 11.538],
    ["Phosphorus", 41.812, 34.232, 30.24, 1.568, null],
    ["Magnesium", 39.75, 22.167, 10.714, 7.524, null],
    ["Iron", 19.556, 21.111, 2.833, 6, 8],
    ["Zinc", 34.364, 13.091, 5.909, 1.909, null],
    ["Potassium", 16.016, 17.113, 12.255, 4.749, null],
    ["Copper", 62.222, 20, 7.778, 5.556, null],
    ["Manganese", 125.652, 41.304, .87, 15.652, null],
    ["Selenium", 37.273, 126.564, 112.909, .727, null],
    ["Iodine"],
    ["Fluoride"],
    ["Chloride"],
    ["Molybdenum"],
    ["Chromium"],
  ];
  const foodColumns = { breakfast: 0, bowl: 1, salmon: 2, spinach: 3, yogurt: 4 };
  const featureNutrients = ["Vitamin D", "Calcium", "Iron"];
  const foodIdeas = {
    "Vitamin C": "orange slices or bell peppers",
    "Vitamin D": "salmon or fortified milk",
    "Calcium": "plain yogurt or fortified soy milk",
    "Iron": "lentils or chickpeas",
    "Magnesium": "pumpkin seeds or almonds",
    "Potassium": "baked potato or white beans",
    "Folate": "spinach or lentils",
  };

  const get = (id) => document.getElementById(id);
  const tabs = Array.from(app.querySelectorAll("[data-view]"));
  const modes = Array.from(app.querySelectorAll("[data-log-mode]"));
  const logPanels = Array.from(app.querySelectorAll("[data-log-panel]"));
  const prompts = Array.from(app.querySelectorAll("[data-ask]"));
  const results = Array.from(app.querySelectorAll(".search-results [data-add-food]"));
  const macroValues = Array.from(app.querySelectorAll("[data-macro]"));
  const reset = get("demo-reset");
  const search = get("demo-search");
  const scan = get("demo-scan");
  const yogurt = app.querySelector('[data-add-food="yogurt"]');
  const ring = get("sim-ring-segments");
  const entries = ["breakfast"];
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const replyDelayMs = 1500;
  let selectedPrompt = null;
  let replyTimer = null;
  let panelSlide = null;

  const segments = nutrientRows.map((_, index) => {
    const angle = (index / nutrientRows.length) * 360;
    const segment = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    segment.setAttribute("x", "66.6");
    segment.setAttribute("y", "5");
    segment.setAttribute("width", "6.8");
    segment.setAttribute("height", "15");
    segment.setAttribute("rx", "1.3");
    segment.setAttribute("transform", `rotate(${angle} 70 70)`);
    ring.append(segment);
    return segment;
  });

  const featureRows = featureNutrients.map((name) => {
    const row = document.createElement("div");
    row.className = "nutrient-row";
    const label = document.createElement("span");
    label.textContent = name;
    const amount = document.createElement("strong");
    row.append(label, amount);
    get("demo-nutrients").append(row);
    return [name, amount];
  });

  function summarize(log) {
    const nutrients = nutrientRows.map(([name, ...percentages]) => {
      const values = log.map((food) => percentages[foodColumns[food]]).filter(Number.isFinite);
      const percent = values.length ? values.reduce((sum, value) => sum + value, 0) : null;
      return { name, percent };
    });
    const covered = nutrients.filter(({ percent }) => percent >= 100).length;
    const partial = nutrients.filter(({ percent }) => percent >= 50 && percent < 100).length;
    const score = Math.round(((covered + partial * .5) / nutrients.length) * 100);
    const macros = [0, 0, 0, 0];
    for (const food of log) {
      foods[food].macros.forEach((value, index) => { macros[index] += value; });
    }
    return { nutrients, covered, score, macros };
  }

  const breakfast = summarize(entries);
  let day = breakfast;

  function formatPercent(percent) {
    if (percent === null) return "—";
    if (percent < 100) return `${Math.min(99, Math.round(percent))}%`;
    return `${Math.round(percent)}%`;
  }

  function renderToday() {
    get("sim-score").textContent = day.score;
    get("demo-coverage").textContent = `${day.covered} of ${day.nutrients.length} goals met`;
    get("demo-last-meal").textContent = `${foods[entries.at(-1)].name} logged`;
    featureRows.forEach(([name, element]) => {
      element.textContent = formatPercent(day.nutrients.find((item) => item.name === name).percent);
    });
    segments.forEach((segment, index) => {
      const { percent } = day.nutrients[index];
      let state = "unknown";
      if (percent >= 100) state = "covered";
      else if (percent >= 50) state = "partial";
      else if (percent !== null) state = "low";
      segment.setAttribute("class", `score-segment is-${state}`);
    });
    macroValues.forEach((element, index) => {
      element.textContent = `${Math.round(day.macros[index]).toLocaleString("en-US")} ${index === 0 ? "kcal" : "g"}`;
    });
  }

  function switchView(view, focus = false) {
    const previousIndex = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
    const nextIndex = tabs.findIndex((tab) => tab.dataset.view === view);
    for (const tab of tabs) {
      const active = tab.dataset.view === view;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      get(tab.getAttribute("aria-controls")).hidden = !active;
      if (active && focus) tab.focus({ preventScroll: true });
    }

    if (nextIndex !== previousIndex && !reducedMotion?.matches) {
      const panel = get(tabs[nextIndex].getAttribute("aria-controls"));
      const direction = Math.sign(nextIndex - previousIndex);
      panelSlide?.cancel();
      panelSlide = panel.animate?.(
        [{ transform: `translateX(${direction * 48}px)` }, { transform: "translateX(0)" }],
        { duration: 290, easing: "cubic-bezier(.22, 1, .36, 1)" },
      );
    }
  }

  function switchMode(mode) {
    modes.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.logMode === mode)));
    logPanels.forEach((panel) => { panel.hidden = panel.dataset.logPanel !== mode; });
  }

  function filterFoods() {
    const words = search.value.trim().toLowerCase().split(/\s+/);
    results.forEach((result) => {
      const name = foods[result.dataset.addFood].name.toLowerCase();
      result.hidden = !words.every((word) => name.includes(word));
    });
    get("demo-no-results").hidden = results.some((result) => !result.hidden);
  }

  function renderReply() {
    const question = get("demo-question");
    const reply = get("sim-chat-reply");
    prompts.forEach((prompt) => prompt.setAttribute("aria-pressed", String(prompt === selectedPrompt)));
    question.hidden = !selectedPrompt;
    question.textContent = selectedPrompt?.textContent.trim() ?? "";
    reply.classList.toggle("chat-thinking", replyTimer !== null);
    if (!selectedPrompt) {
      reply.textContent = "Pick a question about your sample diary.";
      return;
    }

    if (replyTimer !== null) {
      reply.textContent = "Thinking…";
      return;
    }

    if (selectedPrompt.dataset.ask === "change") {
      reply.textContent = entries.length > 1
        ? `Lunch brought your micronutrient score from ${breakfast.score} to ${day.score}. You’ve met ${day.covered} of ${day.nutrients.length} goals in this sample diary.`
        : "Log a food to see how lunch changes your micronutrient score.";
      return;
    }

    const gaps = day.nutrients
      .filter(({ percent }) => percent !== null && percent < 100)
      .sort((first, second) => first.percent - second.percent);
    const describe = ({ name, percent }) => `${name} (${formatPercent(percent)} of the Daily Value)`;

    if (selectedPrompt.dataset.ask === "low") {
      reply.textContent = gaps.length
        ? `${gaps.slice(0, 2).map(describe).join(" and ")} are the lowest readings in your sample diary.`
        : "The nutrients with measurements have reached their Daily Values.";
      return;
    }

    const gap = gaps.find(({ name }) => Object.hasOwn(foodIdeas, name));
    reply.textContent = gap
      ? `${describe(gap)} is still below target. Try adding ${foodIdeas[gap.name]} to your next meal.`
      : "Pick a few different foods to keep building on what you’ve logged.";
  }

  function queueReply() {
    clearTimeout(replyTimer);
    replyTimer = setTimeout(() => {
      replyTimer = null;
      renderReply();
    }, replyDelayMs);
    renderReply();
  }

  function addFood(id) {
    entries.push(id);
    day = summarize(entries);
    renderToday();
    if (selectedPrompt) queueReply();
    reset.hidden = false;
    switchView("today", true);
    get("demo-notice").textContent = `${foods[id].name} logged. Micronutrient score ${day.score} of 100.`;
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => switchView(tab.dataset.view));
    tab.addEventListener("keydown", (event) => {
      const positions = {
        ArrowLeft: (index - 1 + tabs.length) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      if (!Object.hasOwn(positions, event.key)) return;
      event.preventDefault();
      switchView(tabs[positions[event.key]].dataset.view, true);
    });
  });

  modes.forEach((button) => button.addEventListener("click", () => switchMode(button.dataset.logMode)));
  search.addEventListener("input", filterFoods);
  scan.addEventListener("click", () => {
    scan.hidden = true;
    get("demo-barcode").hidden = true;
    yogurt.hidden = false;
    yogurt.focus();
  });

  app.querySelectorAll("[data-add-food]").forEach((button) => {
    button.addEventListener("click", () => addFood(button.dataset.addFood));
  });
  app.querySelectorAll("[data-show-view]").forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.showView, true));
  });
  prompts.forEach((prompt) => prompt.addEventListener("click", () => {
    selectedPrompt = prompt;
    queueReply();
  }));
  reset.addEventListener("click", () => {
    entries.length = 1;
    day = breakfast;
    clearTimeout(replyTimer);
    replyTimer = null;
    selectedPrompt = null;
    search.value = "";
    scan.hidden = false;
    yogurt.hidden = true;
    get("demo-barcode").hidden = false;
    get("demo-notice").textContent = "";
    reset.hidden = true;
    filterFoods();
    renderToday();
    renderReply();
    switchMode("photo");
    switchView("log", true);
  });

  renderToday();
})();
