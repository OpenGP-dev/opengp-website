// The Internet Ranking page: GP 2's and GP 1's Time Attack boards, read from
// OpenGP's services (OpenGP-dev/opengp-services, GET /v1/rankings/...).
// Everything the server sends is put on the page as text, never as HTML.
(() => {
  "use strict";

  const API = "https://api.opengp.officiallysp.net/v1/rankings";

  // Course n is cup n / 2's first (even) or second (odd) course, as the server
  // numbers them; the names are the ones OpenGP uses (games/common/status.h).
  // GP 1 has the first six cups and the first eleven characters.
  const CUPS = [
    ["Mario Cup", "Mario Highway", "Mario Beach"],
    ["DK Cup", "DK Jungle", "Bananan Ruins"],
    ["Wario Cup", "Diamond City", "Snow Panic"],
    ["Pac-Man Cup", "Pac Mountain", "Pac Labyrinth"],
    ["Bowser Cup", "Bowser's Castle", "Castle Wall"],
    ["Rainbow Cup", "Rainbow Coaster", "Rainbow Downhill"],
    ["Yoshi Cup", "Yoshi Park 1", "Yoshi Park 2"],
    ["Waluigi Cup", "Arena Stadium", "Waluigi Stadium"],
  ];
  const CHARACTERS = ["Mario", "Luigi", "Wario", "Peach", "Bowser", "Toad", "Donkey Kong", "Yoshi", "Pac-Man",
    "Ms. Pac-Man", "Blinky", "Waluigi", "Mametchi"];
  const KARTS = ["Standard", "Own kart", "Enhanced"];
  // Each game's classes by the server's numbers, slower first. GP 1's
  // passwords don't say which kart.
  const GAMES = {
    gp2: { name: "GP 2", cups: 8, characters: 13, karts: true, engines: [[1, "100cc"], [2, "150cc"]] },
    gp1: { name: "GP 1", cups: 6, characters: 11, karts: false, engines: [[0, "50cc"], [1, "150cc"]] },
  };

  const $ = (sel) => document.querySelector(sel);
  const game = () => GAMES[state.game];
  const courseName = (course) => CUPS[course >> 1]?.[1 + (course & 1)] ?? `Course ${course + 1}`;
  const engineName = (engine) => game().engines.find(([value]) => value === engine)?.[1] ?? "";

  // 1'55"494, as the game shows a time.
  function formatTime(ms) {
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    const millis = ms % 1000;
    return `${minutes}'${String(seconds).padStart(2, "0")}"${String(millis).padStart(3, "0")}`;
  }
  const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

  const state = { game: "gp2", engine: 1, direction: "normal", course: null };
  let charts = new Map();  // "course|direction|engine" -> { record_ms, players }, this game's
  let chartsLoaded = false;
  let chartsRequest = 0;   // the latest charts asked for; older answers (another game's) are dropped
  let boardRequest = 0;    // the latest board asked for; older answers are dropped
  let open = null;         // the games taking times: { gp2: true, gp1: false }, once read

  const key = (course, direction, engine) => `${course}|${direction}|${engine}`;

  async function getJson(url) {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  // ---- The address: #game=gp1&course=3&cc=50&dir=reverse ---------------
  // No game is GP 2's, as the page's first links were.

  // Whether the game changed.
  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    const was = state.game;
    state.game = params.get("game") === "gp1" ? "gp1" : "gp2";
    // The class asked for, else the one before (in the same game), else the game's first.
    const cc = game().engines.find(([, name]) => name === `${params.get("cc")}cc`);
    if (cc) state.engine = cc[0];
    else if (state.game !== was || !engineName(state.engine)) state.engine = game().engines[0][0];
    const dir = params.get("dir");
    if (dir === "normal" || dir === "reverse") state.direction = dir;
    const course = Number.parseInt(params.get("course") ?? "", 10);
    state.course = course >= 0 && course < game().cups * 2 ? course : null;
    return state.game !== was;
  }
  function writeHash() {
    const params = new URLSearchParams();
    params.set("game", state.game);
    if (state.course !== null) params.set("course", String(state.course));
    params.set("cc", engineName(state.engine).replace("cc", ""));
    params.set("dir", state.direction);
    history.replaceState(null, "", `#${params}`);
  }

  // ---- Filters ----------------------------------------------------------

  function renderFilters() {
    // The game's classes.
    const engines = $('.seg[data-filter="engine"]');
    engines.replaceChildren(...game().engines.map(([value, name]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "radio");
      button.dataset.value = String(value);
      button.textContent = name;
      return button;
    }));
    for (const group of document.querySelectorAll(".seg")) {
      const filter = group.dataset.filter;
      const current =
        filter === "engine" ? String(state.engine) : filter === "game" ? state.game : state.direction;
      for (const button of group.querySelectorAll("button")) {
        const on = button.dataset.value === current;
        button.setAttribute("aria-checked", on ? "true" : "false");
        button.tabIndex = on ? 0 : -1;
      }
    }
  }
  for (const group of document.querySelectorAll(".seg")) {
    group.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (group.dataset.filter === "game") {
        if (button.dataset.value === state.game) return;
        // Another game: its own courses and classes, from its busiest course.
        state.game = button.dataset.value === "gp1" ? "gp1" : "gp2";
        state.engine = game().engines[0][0];
        state.direction = "normal";
        state.course = null;
        loadCharts(true);
        return;
      }
      if (group.dataset.filter === "engine") state.engine = Number(button.dataset.value);
      else state.direction = button.dataset.value;
      update();
    });
    // Arrow keys move between a group's choices, as radio buttons do.
    group.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      const buttons = [...group.querySelectorAll("button")];
      const at = buttons.indexOf(document.activeElement);
      if (at < 0) return;
      event.preventDefault();
      const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const next = buttons[(at + step + buttons.length) % buttons.length];
      next.focus();
      next.click();
    });
  }

  // ---- Courses ----------------------------------------------------------

  function renderCourses() {
    const list = $("[data-courses]");
    list.replaceChildren();
    CUPS.slice(0, game().cups).forEach(([cup], cupIndex) => {
      const item = document.createElement("li");
      const heading = document.createElement("p");
      heading.className = "cup";
      heading.textContent = cup;
      item.append(heading);
      for (const n of [0, 1]) {
        const course = cupIndex * 2 + n;
        const chart = charts.get(key(course, state.direction, state.engine));
        const button = document.createElement("button");
        button.type = "button";
        button.className = "course";
        if (course === state.course) button.setAttribute("aria-current", "true");
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = courseName(course);
        const record = document.createElement("span");
        record.className = "record";
        if (chart) {
          record.textContent = `${formatTime(chart.record_ms)} · ${chart.players} ${chart.players === 1 ? "player" : "players"}`;
        } else {
          record.textContent = chartsLoaded ? "No times yet" : "";
          button.classList.add("empty");
        }
        button.append(name, record);
        button.addEventListener("click", () => {
          state.course = course;
          update();
          if (window.matchMedia("(max-width: 860px)").matches) $(".board").scrollIntoView({ block: "start" });
        });
        item.append(button);
      }
      list.append(item);
    });
  }

  // `busiest`: with no course chosen, open on the game's busiest.
  async function loadCharts(busiest) {
    const request = ++chartsRequest;
    const status = $("[data-courses-status]");
    status.hidden = false;
    status.textContent = "Loading…";
    charts = new Map();
    chartsLoaded = false;
    renderFilters();
    renderCourses();
    if (state.course === null) loadBoard();  // "Pick a course" while they load
    try {
      const data = await getJson(`${API}/${state.game}/charts`);
      if (request !== chartsRequest) return;
      const engines = new Set(game().engines.map(([value]) => value));
      const known = (data.charts ?? []).filter(
        (c) => c.course < game().cups * 2 && engines.has(c.engine_class));
      for (const c of known) charts.set(key(c.course, c.direction, c.engine_class), c);
      chartsLoaded = true;
      status.hidden = true;
      if (busiest && state.course === null && known.length) {
        const top = [...known].sort((a, b) => b.players - a.players)[0];
        state.course = top.course;
        state.direction = top.direction;
        state.engine = top.engine_class;
      }
      // A game the server doesn't take times for yet.
      if (open && open[state.game] === false) {
        status.hidden = false;
        status.textContent = `${game().name}'s times aren't open on the server yet.`;
      }
    } catch {
      if (request !== chartsRequest) return;
      status.textContent = "Couldn't load the rankings. ";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "linkish";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => loadCharts(busiest));
      status.append(retry);
    }
    update();
  }

  // Which games take times (GET /v1/rankings); shown for a closed one.
  async function loadGames() {
    try {
      const data = await getJson(API);
      open = Object.fromEntries((data.games ?? []).map((g) => [g.game, Boolean(g.submissions_open)]));
    } catch {
      return;  // the page works without it
    }
    if (chartsLoaded && open[state.game] === false) {
      const status = $("[data-courses-status]");
      status.hidden = false;
      status.textContent = `${game().name}'s times aren't open on the server yet.`;
    }
  }

  // ---- A board ----------------------------------------------------------

  async function loadBoard() {
    const title = $("[data-board-title]");
    const sub = $("[data-board-sub]");
    const status = $("[data-board-status]");
    const table = $("[data-board]");
    if (state.course === null) {
      title.textContent = "Pick a course";
      sub.textContent = "";
      table.hidden = true;
      status.hidden = true;
      return;
    }
    const { course, direction, engine } = state;
    const { name, characters, karts } = game();
    title.textContent = courseName(course);
    const way = direction === "reverse" ? "Reverse" : "Normal";
    sub.textContent = `${name} · ${CUPS[course >> 1][0]} · ${engineName(engine)} · ${way}`;
    table.classList.toggle("no-karts", !karts);
    const request = ++boardRequest;
    status.hidden = false;
    status.textContent = "Loading…";
    try {
      const data = await getJson(`${API}/${state.game}/boards/${course}/${direction}/${engine}?limit=100`);
      if (request !== boardRequest) return;
      const rows = (data.entries ?? []).map((entry) => {
        const row = document.createElement("tr");
        const cells = [
          [String(entry.rank), "num"],
          [entry.player?.display_name ?? "?", "player"],
          [entry.character < characters ? CHARACTERS[entry.character] ?? "?" : "?", ""],
          [karts ? KARTS[entry.kart] ?? "" : "", "kart"],
          [formatTime(entry.time_ms), "num time"],
          [entry.created_at ? dateFormat.format(new Date(entry.created_at)) : "", "when"],
        ];
        for (const [text, className] of cells) {
          const cell = document.createElement("td");
          cell.textContent = text;
          if (className) cell.className = className;
          row.append(cell);
        }
        if (entry.card_name) row.cells[1].title = `Mario Card: ${entry.card_name}`;
        if (entry.rank === 1) row.className = "first";
        return row;
      });
      table.tBodies[0].replaceChildren(...rows);
      table.hidden = rows.length === 0;
      if (rows.length) {
        status.hidden = true;
      } else {
        status.textContent = "No times yet.";
      }
    } catch {
      if (request !== boardRequest) return;
      table.hidden = true;
      status.textContent = "Couldn't load the times. ";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "linkish";
      retry.textContent = "Retry";
      retry.addEventListener("click", loadBoard);
      status.append(retry);
    }
  }

  function update() {
    renderFilters();
    renderCourses();
    writeHash();
    loadBoard();
  }

  window.addEventListener("hashchange", () => {
    if (readHash()) loadCharts(false);
    else update();
  });
  // With nothing asked for, the busiest course.
  const asked = location.hash.length > 1;
  readHash();
  loadCharts(!asked || state.course === null);
  loadGames();
})();
