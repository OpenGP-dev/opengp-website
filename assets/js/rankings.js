// The Internet Ranking page: GP 2's Time Attack boards, read from OpenGP's
// services (OpenGP-dev/opengp-services, GET /v1/rankings/...). Everything the
// server sends is put on the page as text, never as HTML.
(() => {
  "use strict";

  const API = "https://api.opengp.officiallysp.net/v1/rankings/gp2";

  // Course n is cup n / 2's first (even) or second (odd) course, as the server
  // numbers them; the names are the ones OpenGP uses (games/common/status.h).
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
  const ENGINES = { 1: "100cc", 2: "150cc" };

  const $ = (sel) => document.querySelector(sel);
  const courseName = (course) => CUPS[course >> 1]?.[1 + (course & 1)] ?? `Course ${course + 1}`;

  // 1'55"494, as the game shows a time.
  function formatTime(ms) {
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    const millis = ms % 1000;
    return `${minutes}'${String(seconds).padStart(2, "0")}"${String(millis).padStart(3, "0")}`;
  }
  const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

  const state = { engine: 1, direction: "normal", course: null };
  let charts = new Map();  // "course|direction|engine" -> { record_ms, players }
  let chartsLoaded = false;
  let boardRequest = 0;    // the latest board asked for; older answers are dropped

  const key = (course, direction, engine) => `${course}|${direction}|${engine}`;

  async function getJson(url) {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  // ---- The address: #course=3&cc=150&dir=reverse -----------------------

  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    const cc = params.get("cc");
    if (cc === "100" || cc === "150") state.engine = cc === "150" ? 2 : 1;
    const dir = params.get("dir");
    if (dir === "normal" || dir === "reverse") state.direction = dir;
    const course = Number.parseInt(params.get("course") ?? "", 10);
    state.course = course >= 0 && course < CUPS.length * 2 ? course : null;
  }
  function writeHash() {
    const params = new URLSearchParams();
    if (state.course !== null) params.set("course", String(state.course));
    params.set("cc", ENGINES[state.engine].replace("cc", ""));
    params.set("dir", state.direction);
    history.replaceState(null, "", `#${params}`);
  }

  // ---- Filters ----------------------------------------------------------

  function renderFilters() {
    for (const group of document.querySelectorAll(".seg")) {
      const current = group.dataset.filter === "engine" ? String(state.engine) : state.direction;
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
    CUPS.forEach(([cup], cupIndex) => {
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

  async function loadCharts() {
    const status = $("[data-courses-status]");
    status.hidden = false;
    status.textContent = "Loading the courses…";
    try {
      const data = await getJson(`${API}/charts`);
      charts = new Map();
      for (const c of data.charts ?? []) charts.set(key(c.course, c.direction, c.engine_class), c);
      chartsLoaded = true;
      status.hidden = true;
      // With nothing asked for, open on the busiest course.
      if (state.course === null && !location.hash && data.charts?.length) {
        const busiest = [...data.charts].sort((a, b) => b.players - a.players)[0];
        state.course = busiest.course;
        state.direction = busiest.direction;
        state.engine = busiest.engine_class;
      }
    } catch {
      status.textContent = "The Internet Ranking can't be reached right now. ";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "linkish";
      retry.textContent = "Try again";
      retry.addEventListener("click", loadCharts);
      status.append(retry);
    }
    update();
  }

  // ---- A board ----------------------------------------------------------

  async function loadBoard() {
    const title = $("[data-board-title]");
    const sub = $("[data-board-sub]");
    const status = $("[data-board-status]");
    const table = $("[data-board]");
    if (state.course === null) {
      title.textContent = "Choose a course";
      sub.textContent = "";
      table.hidden = true;
      status.hidden = true;
      return;
    }
    const { course, direction, engine } = state;
    title.textContent = courseName(course);
    sub.textContent = `${CUPS[course >> 1][0]} · ${ENGINES[engine]} · ${direction === "reverse" ? "Reverse" : "Normal"}`;
    const request = ++boardRequest;
    status.hidden = false;
    status.textContent = "Loading the times…";
    try {
      const data = await getJson(`${API}/boards/${course}/${direction}/${engine}?limit=100`);
      if (request !== boardRequest) return;
      const rows = (data.entries ?? []).map((entry) => {
        const row = document.createElement("tr");
        const cells = [
          [String(entry.rank), "num"],
          [entry.player?.display_name ?? "?", "player"],
          [CHARACTERS[entry.character] ?? "?", ""],
          [KARTS[entry.kart] ?? "", "kart"],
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
        status.textContent = "No times on this course yet. Play it in Time Attack with a Mario Card, signed in, to set the first.";
      }
    } catch {
      if (request !== boardRequest) return;
      table.hidden = true;
      status.textContent = "These times can't be loaded right now. ";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "linkish";
      retry.textContent = "Try again";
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
    readHash();
    update();
  });
  readHash();
  renderFilters();
  renderCourses();
  loadCharts();
})();
