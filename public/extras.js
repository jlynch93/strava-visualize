/* Extras: personal records, aerobic efficiency, race-day pacing, the command
   palette and the weekly recap image. Loads after script.js and hooks into its
   render functions; calculations live in fitness-core.js. */

const unitMeters = () => preferences.units === "metric" ? 1000 : 1609.344;
const unitLabel = () => preferences.units === "metric" ? "km" : "mi";
const recordDate = (date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });

/* ---------- 1. Personal records ---------- */

let recordsCache = { key: "", records: [] };
function currentRecords() {
  const runs = state.rawActivities.map(normalizeActivity).filter(isRun);
  const key = JSON.stringify([runs.length, runs[0]?.id, runs.at(-1)?.id, new Date().toDateString()]);
  if (recordsCache.key !== key) recordsCache = { key, records: FitnessCore.personalRecords(runs, parseActivityDate) };
  return recordsCache.records;
}

function recordValue(record) {
  if (record.unit === "pace") return formatPace(record.value * 1609.344);
  if (record.unit === "days") return `${record.value} days`;
  return record.key === "climb" ? `${Math.round(preferences.units === "metric" ? record.value : feet(record.value)).toLocaleString()} ${preferences.units === "metric" ? "m" : "ft"}` : displayDistance(miles(record.value), 1);
}

function recordDetail(record) {
  if (record.key === "biggest-week" && record.start) return `Week of ${recordDate(record.start)}`;
  if (record.key === "streak" && record.start) return `${recordDate(record.start)} – ${recordDate(record.date)}`;
  const over = record.unit === "pace" && record.run ? ` over ${displayDistance(miles(record.run.distance), 1)}` : "";
  return `${recordDate(record.date)}${over}`;
}

function renderRecords() {
  const host = document.querySelector("#records");
  if (!host) return;
  const records = state.activityMode === "walk" ? [] : currentRecords();
  host.hidden = !records.length;
  if (!records.length) return;
  const inWindow = new Set(state.filteredRuns.map((run) => String(run.id)));
  const fresh = records.filter((record) => record.isNew);
  document.querySelector("#recordsSummary").textContent = fresh.length
    ? `${fresh.length} new in the last two weeks: ${fresh.map((record) => record.label.charAt(0).toLowerCase() + record.label.slice(1)).join(", ")}.`
    : "Across your whole history. A new best gets a badge for two weeks.";
  const ordered = [...fresh, ...records.filter((record) => !record.isNew)];
  // One row: new bests first, the rest a tap away.
  const shown = Math.max(4, fresh.length);
  document.querySelector("#recordsList").innerHTML = ordered.map((record, index) => {
    const previous = record.isNew && record.previous ? `<small class="record-previous">Beat ${escapeHtml(recordValue({ ...record, value: record.previous.value }))} from ${escapeHtml(recordDate(record.previous.date))}</small>` : "";
    const body = `<span class="record-label">${escapeHtml(record.label)}${record.isNew ? ' <b class="record-new">New</b>' : ""}</span><strong class="record-value">${escapeHtml(recordValue(record))}</strong><small>${escapeHtml(recordDetail(record))}</small>${previous}`;
    const openable = record.run && inWindow.has(String(record.run.id));
    return `<li class="record${record.isNew ? " is-new" : ""}${index >= shown ? " record-more" : ""}">${openable ? `<button type="button" class="record-open" data-action="open-record" data-run-id="${escapeHtml(String(record.run.id))}" aria-label="${escapeHtml(`${record.label}: ${recordValue(record)}, ${recordDetail(record)}. Open run`)}">${body}</button>` : `<div class="record-body">${body}</div>`}</li>`;
  }).join("");
  const toggle = document.querySelector("#recordsToggle");
  const hiddenCount = Math.max(0, ordered.length - shown);
  toggle.hidden = !hiddenCount;
  toggle.textContent = host.classList.contains("is-expanded") ? "Show fewer" : `All ${ordered.length} records`;
  toggle.setAttribute("aria-expanded", String(host.classList.contains("is-expanded")));
}
document.querySelector("#recordsToggle")?.addEventListener("click", () => { document.querySelector("#records").classList.toggle("is-expanded"); renderRecords(); });

document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-action='open-record']");
  if (button) showWorkoutModal(button.dataset.runId, button);
});

/* ---------- 2. Aerobic efficiency ---------- */

function renderEfficiency() {
  const panel = document.querySelector("#efficiencyPanel");
  const model = fitnessModel();
  if (!panel || !model) return;
  const trend = FitnessCore.efficiencyTrend(model.runs, parseActivityDate, { types: model.types });
  panel.hidden = trend.series.length < 3;
  if (panel.hidden) return;
  const perBeat = (value) => preferences.units === "metric" ? `${value.toFixed(2)} m` : `${(value * 1.09361).toFixed(2)} yd`;
  const summary = document.querySelector("#efficiencySummary");
  if (trend.change === null) {
    summary.innerHTML = trend.current ? `<strong>${perBeat(trend.current)} per heartbeat</strong> over the last eight weeks. A trend appears once there are 16 weeks of easy runs with heart rate.` : "Easy and steady runs with heart rate in the last eight weeks build this measure.";
  } else {
    const percent = Math.abs(trend.change * 100).toFixed(1);
    const verdict = trend.change > 0.01 ? "your aerobic engine is improving: more speed for the same effort" : trend.change < -0.01 ? "the same speed is costing more heartbeats; fatigue, heat or illness are common causes" : "holding steady";
    summary.innerHTML = `<strong>${perBeat(trend.current)} per heartbeat</strong>, ${trend.change > 0 ? "up" : "down"} ${percent}% on the eight weeks before: ${verdict}.`;
  }
  if (activeView !== "fitness") return;
  const { start, end } = getRangeDates();
  const points = trend.series.filter((point) => (!start || point.week >= new Date(start.getFullYear(), start.getMonth(), start.getDate() - 6)) && (!end || point.week <= end));
  const chart = document.querySelector("#efficiencyChart");
  if (points.length < 2) { renderEmpty(chart, "Not enough easy runs with heart rate in this window."); return; }
  const factor = preferences.units === "metric" ? 1 : 1.09361;
  timeChart(chart, {
    dates: points.map((point) => point.week),
    series: [{ label: "Per heartbeat", short: preferences.units === "metric" ? "m/beat" : "yd/beat", className: "efficiency-line", values: points.map((point) => point.value * factor) }],
    yFormat: (value) => value.toFixed(2),
    ariaLabel: `Weekly aerobic efficiency in ${preferences.units === "metric" ? "metres" : "yards"} per heartbeat. Use arrow keys to move between weeks.`,
    tooltip: (index) => ({ title: `Week of ${recordDate(points[index].week)}`, rows: [
      { label: "Per heartbeat", value: perBeat(points[index].value) },
      { label: "Runs counted", value: points[index].runs }
    ] })
  });
}

/* ---------- Progress tabs (VO2 max, efficiency, intensity) ---------- */

let progressTab = (() => { try { return localStorage.getItem("runlore-progress-tab") || "vo2Section"; } catch { return "vo2Section"; } })();
const progressTabs = () => [...document.querySelectorAll("#progressPanel [role='tab']")];
// A measure without enough data hides its tab; the chosen tab falls back to the first one shown.
function syncProgressTabs() {
  const tabs = progressTabs();
  tabs.forEach((tab) => { tab.hidden = document.getElementById(tab.dataset.tab).hidden; });
  const available = tabs.filter((tab) => !tab.hidden);
  const active = available.find((tab) => tab.dataset.tab === progressTab) || available[0];
  tabs.forEach((tab) => {
    const on = tab === active;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    document.getElementById(tab.dataset.tab).classList.toggle("is-active", on);
  });
}
function chooseProgressTab(tab, focus = false) {
  progressTab = tab.dataset.tab;
  try { localStorage.setItem("runlore-progress-tab", progressTab); } catch { /* Per-device convenience only. */ }
  syncProgressTabs();
  if (focus) tab.focus();
  renderFitness(); // Charts measure their panel, so draw the one now shown.
}
document.querySelector("#progressPanel .progress-tabs")?.addEventListener("click", (event) => {
  const tab = event.target.closest("[role='tab']");
  if (tab) chooseProgressTab(tab);
});
document.querySelector("#progressPanel .progress-tabs")?.addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = progressTabs().filter((tab) => !tab.hidden);
  const index = tabs.indexOf(document.activeElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault();
  chooseProgressTab(tabs[next], true);
});

/* ---------- 3. Race-day pacing ---------- */

const openPacing = new Set();
function pacingDetails({ race, meters, predicted }) {
  const target = race.goalSeconds || predicted;
  const even = FitnessCore.pacingPlan(meters, target, { splitMeters: unitMeters() });
  const negative = FitnessCore.pacingPlan(meters, target, { splitMeters: unitMeters(), negative: 0.02 });
  if (!even.length) return "";
  const clock = (seconds) => formatRaceTime(Math.round(seconds));
  const split = (seconds) => { const rounded = Math.round(seconds); return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`; };
  // Negative split: first-half pace p and second-half pace 0.98p, same finish time.
  const firstPace = target / (meters / 2 * (2 - 0.02));
  const key = `${race.id}:${target}`;
  const rows = even.map((item, index) => `<tr><th scope="row">${item.partial ? `${(item.distance / unitMeters()).toFixed(1)}` : item.index}</th><td>${split(item.splitSeconds)}<small>${clock(item.elapsed)}</small></td><td>${split(negative[index].splitSeconds)}<small>${clock(negative[index].elapsed)}</small></td></tr>`).join("");
  return `<details class="pacing-plan" data-pacing="${escapeHtml(key)}"${openPacing.has(key) ? " open" : ""}>
    <summary>Race-day pacing <span>${race.goalSeconds ? "for your goal" : "at the predicted time"} of ${clock(target)}</span></summary>
    <p class="pacing-note">Even pace is ${formatPace(target / (meters / 1609.344))} throughout. A 2% negative split runs the first half at ${formatPace(firstPace * 1609.344)}, passes halfway in ${clock(firstPace * meters / 2)}, then runs the second half at ${formatPace(firstPace * 0.98 * 1609.344)}.</p>
    <p class="pacing-note">Each cell shows that split, then the total time at its end.</p>
    <div class="pacing-scroll"><table class="pacing-table"><thead><tr><th scope="col">${unitLabel() === "km" ? "Km" : "Mile"}</th><th scope="col">Even</th><th scope="col">2% negative</th></tr></thead><tbody>${rows}</tbody></table></div>
  </details>`;
}
document.addEventListener("toggle", (event) => {
  const details = event.target;
  if (!details.matches?.(".pacing-plan")) return;
  if (details.open) openPacing.add(details.dataset.pacing); else openPacing.delete(details.dataset.pacing);
}, true);

/* ---------- 4. Command palette ---------- */

document.body.insertAdjacentHTML("beforeend", `<dialog id="commandPalette" class="command-palette" aria-label="Search and commands">
  <div class="palette-field"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
  <input id="paletteInput" type="text" role="combobox" aria-expanded="true" aria-controls="paletteList" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search runs, views, themes, ranges…"></div>
  <ul id="paletteList" class="palette-list" role="listbox" aria-label="Results"></ul>
  <p class="palette-hint"><kbd>↑</kbd><kbd>↓</kbd> to move · <kbd>Enter</kbd> to choose · <kbd>Esc</kbd> to close</p>
</dialog>`);
const palette = { dialog: document.querySelector("#commandPalette"), input: document.querySelector("#paletteInput"), list: document.querySelector("#paletteList"), items: [], active: 0, trigger: null };

function paletteCommands(query) {
  const go = (label, hash, keywords) => ({ group: "Go to", label, keywords, run: () => { location.hash = hash; } });
  const commands = [
    go("Overview", "#overview", "home dashboard trends"), go("Fitness", "#fitness", "readiness vo2 form fatigue"),
    go("Plan", "#planning", "week schedule races goal"), go("Runs", "#runs", "ledger list activities"),
    { group: "Do", label: "Share this week as an image", keywords: "recap export png weekly", run: () => openRecap() },
    { group: "Do", label: "Share your year as an image", keywords: "year review recap wrapped annual", run: () => openYearRecap() },
    { group: "Go to", label: "Shoes", keywords: "gear mileage trainers", run: () => { location.hash = "#runs"; requestAnimationFrame(() => document.querySelector("#shoes")?.scrollIntoView({ block: "start" })); } },
    { group: "Do", label: "Edit your profile", keywords: "account age gender heart rate birth", run: () => openAccountDialog() },
    { group: "Do", label: "Import a file", keywords: "upload csv json strava export", run: () => els.fileInput.click() },
    { group: "Do", label: preferences.units === "metric" ? "Switch to miles" : "Switch to kilometres", keywords: "units metric imperial km mi", run: () => { const select = document.querySelector("#unitPreference"); select.value = preferences.units === "metric" ? "imperial" : "metric"; select.dispatchEvent(new Event("change", { bubbles: true })); } },
    ...[["30", "Last 30 days"], ["90", "Last 90 days"], ["180", "Last 6 months"], ["365", "Last year"], ["all", "All time"]].map(([value, label]) => ({ group: "Range", label, keywords: "window period dates", current: els.rangeSelect.value === value, run: () => { els.rangeSelect.value = value; els.rangeSelect.dispatchEvent(new Event("change", { bubbles: true })); } })),
    ...(document.querySelector("#activityModeControl")?.hidden ? [] : ["run", "walk"].map((mode) => ({ group: "Show", label: mode === "run" ? "Runs" : "Walks", keywords: "mode activity", current: state.activityMode === mode, run: () => document.querySelector(`input[name="activityMode"][value="${mode}"]`)?.click() }))),
    { group: "Theme", label: "Match system", keywords: "theme appearance auto", current: preferences.theme === "system", run: () => setTheme("system") },
    ...Object.entries(THEMES).map(([value, theme]) => ({ group: "Theme", label: theme.label, keywords: `theme appearance ${theme.base}`, current: preferences.theme === value, run: () => setTheme(value) }))
  ];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text) => words.every((word) => text.includes(word));
  const found = commands.filter((command) => matches(`${command.group} ${command.label} ${command.keywords || ""}`.toLowerCase()));
  // Runs in the window, newest first, matched by name or date.
  const runs = words.length ? [...state.filteredRuns].reverse().filter((run) => matches(`${run.name} ${parseActivityDate(run).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} ${localDateValue(parseActivityDate(run))}`.toLowerCase())).slice(0, 6)
    .map((run) => ({ group: "Runs", label: run.name, detail: `${recordDate(parseActivityDate(run))} · ${displayDistance(miles(run.distance), 1)} · ${formatPace(paceSeconds(run))}`, run: () => showWorkoutModal(run.id, palette.trigger) })) : [];
  // Commands named by the query come first, then runs, then commands that only matched a keyword.
  const named = found.filter((command) => matches(`${command.group} ${command.label}`.toLowerCase()));
  return words.length ? [...named, ...runs, ...found.filter((command) => !named.includes(command))] : found;
}

function setTheme(value) {
  preferences.theme = value;
  persist("run-trends-preferences", preferences);
  applyTheme();
  const input = document.querySelector(`#themePreference input[value="${value}"]`); if (input) input.checked = true;
  render();
}

function renderPalette() {
  palette.items = paletteCommands(palette.input.value.trim());
  palette.active = Math.min(palette.active, Math.max(0, palette.items.length - 1));
  let group = "";
  palette.list.innerHTML = palette.items.length ? palette.items.map((item, index) => {
    const heading = item.group !== group ? `<li class="palette-group" role="presentation">${escapeHtml(item.group)}</li>` : "";
    group = item.group;
    return `${heading}<li id="palette-${index}" class="palette-item${index === palette.active ? " is-active" : ""}" role="option" aria-selected="${index === palette.active}" data-index="${index}"><span>${escapeHtml(item.label)}</span>${item.detail ? `<small>${escapeHtml(item.detail)}</small>` : ""}${item.current ? '<em>Current</em>' : ""}</li>`;
  }).join("") : '<li class="palette-empty" role="presentation">Nothing matches. Try a run name, a view, a theme or a range.</li>';
  palette.input.setAttribute("aria-activedescendant", palette.items.length ? `palette-${palette.active}` : "");
  palette.list.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
}

function openPalette() {
  if (palette.dialog.open) return;
  palette.trigger = document.activeElement;
  palette.input.value = ""; palette.active = 0;
  renderPalette();
  palette.dialog.showModal();
  palette.input.focus();
}
function choosePalette(index) {
  const item = palette.items[index];
  if (!item) return;
  palette.dialog.close();
  item.run();
}
palette.input.addEventListener("input", () => { palette.active = 0; renderPalette(); });
palette.input.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const count = palette.items.length;
    if (count) { palette.active = (palette.active + (event.key === "ArrowDown" ? 1 : -1) + count) % count; renderPalette(); }
  } else if (event.key === "Enter") { event.preventDefault(); choosePalette(palette.active); }
});
palette.list.addEventListener("click", (event) => { const option = event.target.closest(".palette-item"); if (option) choosePalette(Number(option.dataset.index)); });
palette.dialog.addEventListener("click", (event) => { if (event.target === palette.dialog) palette.dialog.close(); });
palette.dialog.addEventListener("close", () => { if (palette.trigger?.isConnected && !document.querySelector("dialog[open]") && els.workoutModal.hidden) palette.trigger.focus(); });
document.addEventListener("keydown", (event) => {
  const typing = event.target.closest?.("input, textarea, select, [contenteditable='true']");
  if ((event.key === "k" || event.key === "K") && (event.metaKey || event.ctrlKey)) { event.preventDefault(); palette.dialog.open ? palette.dialog.close() : openPalette(); }
  else if (event.key === "/" && !typing && !document.querySelector("dialog[open]")) { event.preventDefault(); openPalette(); }
});
// A button for it, beside the other header actions.
const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
document.querySelector(".header-actions .actions")?.insertAdjacentHTML("afterbegin", `<button id="paletteButton" class="ghost-action palette-button" type="button" aria-keyshortcuts="${mac ? "Meta+K" : "Control+K"}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search</span><kbd>${mac ? "⌘K" : "Ctrl K"}</kbd></button>`);
document.querySelector("#paletteButton")?.addEventListener("click", openPalette);

/* ---------- 5. Weekly recap image ---------- */

document.body.insertAdjacentHTML("beforeend", `<dialog id="recapDialog" class="recap-dialog" aria-labelledby="recapTitle">
  <div class="recap-head"><h2 id="recapTitle">Your week</h2><button id="recapClose" class="modal-close" type="button" aria-label="Close">×</button></div>
  <fieldset id="recapStyles" class="recap-styles" hidden><legend class="visually-hidden">Image style</legend>${["year:The year", "distance:Distance", "speed:Speed", "consistency:Consistency", "habits:Habits"].map((item) => { const [value, label] = item.split(":"); return `<label><input type="radio" name="recapStyle" value="${value}"><span>${label}</span></label>`; }).join("")}</fieldset>
  <div id="recapRunOptions" class="recap-run-options" hidden><label><input type="checkbox"> Show the route shape</label><small>Off by default: a route can show where you live or start from.</small></div>
  <img id="recapImage" alt="">
  <div class="recap-actions"><button id="recapShare" class="primary" type="button" hidden>Share</button><a id="recapDownload" class="ghost-action recap-download" download>Download image</a></div>
  <p class="recap-note">Made on this device. Nothing is uploaded.</p>
</dialog>`);

function weekRecapData() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const end = new Date(start); end.setDate(start.getDate() + 7);
  const activities = state.rawActivities.map(normalizeActivity).filter(inMode);
  const inWeek = activities.filter((run) => { const date = parseActivityDate(run); return date >= start && date < end; });
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start); day.setDate(start.getDate() + index);
    const key = localDateValue(day);
    return { day, meters: inWeek.filter((run) => localDateValue(parseActivityDate(run)) === key).reduce((sum, run) => sum + run.distance, 0) };
  });
  const meters = inWeek.reduce((sum, run) => sum + run.distance, 0);
  const seconds = inWeek.reduce((sum, run) => sum + run.moving_time, 0);
  const climb = inWeek.reduce((sum, run) => sum + (run.total_elevation_gain || 0), 0);
  const longest = inWeek.reduce((best, run) => run.distance > (best?.distance || 0) ? run : best, null);
  return { start, end: new Date(end - 86400000), days, meters, seconds, climb, count: inWeek.length, longest, walking: state.activityMode === "walk", readiness: fitnessModel()?.readiness || null };
}

function drawRecap(data) {
  const canvas = document.createElement("canvas");
  const W = 1080, H = 1350; canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const font = (weight, size) => `${weight} ${size}px "SF Pro Display", "Inter", "Segoe UI", system-ui, sans-serif`;
  const background = ctx.createLinearGradient(0, 0, W, H);
  background.addColorStop(0, "#0d181c"); background.addColorStop(1, "#10292c");
  ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.85, H * 0.1, 0, W * 0.85, H * 0.1, 700);
  glow.addColorStop(0, "rgba(200, 240, 74, 0.22)"); glow.addColorStop(1, "rgba(200, 240, 74, 0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  // Brand.
  ctx.fillStyle = "#c8f04a"; ctx.beginPath(); ctx.arc(96, 104, 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#e8f1ec"; ctx.font = font(800, 40); ctx.fillText("runlore", 126, 118);
  const range = `${data.start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${data.end.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  ctx.fillStyle = "#9db4ad"; ctx.font = font(600, 34); ctx.textAlign = "right"; ctx.fillText(range, W - 80, 118); ctx.textAlign = "left";
  // Headline distance.
  ctx.fillStyle = "#9db4ad"; ctx.font = font(700, 36); ctx.fillText(`THIS WEEK'S ${data.walking ? "WALKING" : "RUNNING"}`, 80, 300);
  const [value, unit] = displayDistance(miles(data.meters), 1).split(" ");
  ctx.fillStyle = "#ffffff"; ctx.font = font(800, 230); ctx.fillText(value, 72, 520);
  const valueWidth = ctx.measureText(value).width;
  ctx.fillStyle = "#c8f04a"; ctx.font = font(800, 80); ctx.fillText(unit, 72 + valueWidth + 24, 520);
  // Stats.
  const stats = [
    [String(data.count), data.count === 1 ? (data.walking ? "walk" : "run") : (data.walking ? "walks" : "runs")],
    [formatDuration(data.seconds), "moving"],
    [data.meters ? formatPace(data.seconds / miles(data.meters)) : "–", "average pace"],
    [preferences.units === "metric" ? `${Math.round(data.climb).toLocaleString()} m` : `${Math.round(feet(data.climb)).toLocaleString()} ft`, "climbed"]
  ];
  stats.forEach(([big, small], index) => {
    const x = 80 + (index % 2) * 470, y = 650 + Math.floor(index / 2) * 150;
    ctx.fillStyle = "#ffffff"; ctx.font = font(800, 64); ctx.fillText(big, x, y);
    ctx.fillStyle = "#9db4ad"; ctx.font = font(600, 30); ctx.fillText(small, x, y + 46);
  });
  // Day bars.
  const top = 1000, base = 1180, barWidth = 92, gap = (W - 160 - barWidth * 7) / 6;
  const most = Math.max(...data.days.map((day) => day.meters), 1);
  data.days.forEach((day, index) => {
    const x = 80 + index * (barWidth + gap);
    const height = day.meters ? Math.max(10, (base - top) * day.meters / most) : 6;
    ctx.fillStyle = day.meters ? (day.meters === most ? "#c8f04a" : "#3d8f86") : "rgba(255,255,255,0.12)";
    ctx.beginPath(); ctx.roundRect(x, base - height, barWidth, height, 12); ctx.fill();
    ctx.fillStyle = "#9db4ad"; ctx.font = font(700, 28); ctx.textAlign = "center";
    ctx.fillText(day.day.toLocaleDateString(undefined, { weekday: "narrow" }), x + barWidth / 2, base + 44); ctx.textAlign = "left";
  });
  // Footer: longest and readiness.
  ctx.fillStyle = "#e8f1ec"; ctx.font = font(600, 30);
  const footer = [data.longest ? `Longest ${displayDistance(miles(data.longest.distance), 1)}` : "", data.readiness ? `Readiness ${data.readiness.score} · ${data.readiness.label}` : ""].filter(Boolean).join("   ·   ");
  ctx.fillText(footer, 80, 1300);
  return canvas;
}

let recapUrl = null;
function showRecapCanvas(canvas, name, alt, title) {
  const dialog = document.querySelector("#recapDialog");
  const image = document.querySelector("#recapImage");
  document.querySelector("#recapTitle").textContent = title;
  image.src = canvas.toDataURL("image/png");
  image.alt = alt;
  const download = document.querySelector("#recapDownload");
  download.download = name;
  download.href = image.src;
  const share = document.querySelector("#recapShare");
  share.hidden = true;
  canvas.toBlob((blob) => {
    if (!blob) return;
    if (recapUrl) URL.revokeObjectURL(recapUrl);
    recapUrl = URL.createObjectURL(blob);
    download.href = recapUrl;
    const file = new File([blob], name, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      share.hidden = false;
      share.onclick = () => navigator.share({ files: [file], title }).catch(() => { /* Cancelled. */ });
    }
  }, "image/png");
  if (!dialog.open) dialog.showModal();
}
document.querySelector("#recapRunOptions input").addEventListener("change", (event) => { if (runShareId) openRunShare(runShareId, event.target.checked); });
document.querySelector("#recapStyles").addEventListener("change", (event) => { if (event.target.name === "recapStyle") openYearRecap(event.target.value); });
function openRecap() {
  document.querySelector("#recapStyles").hidden = true;
  document.querySelector("#recapRunOptions").hidden = true;
  const data = weekRecapData();
  showRecapCanvas(drawRecap(data), `runlore-week-${localDateValue(data.start)}.png`, `Weekly recap: ${displayDistance(miles(data.meters), 1)} over ${data.count} ${data.walking ? "walks" : "runs"}, ${formatDuration(data.seconds)} moving.`, "Your week");
}
document.querySelector("#recapClose").addEventListener("click", () => document.querySelector("#recapDialog").close());
document.querySelector("#recapDialog").addEventListener("click", (event) => { if (event.target.id === "recapDialog") event.target.close(); });
document.addEventListener("click", (event) => { if (event.target.closest?.("[data-action='share-week']")) openRecap(); });

/* ---------- 6. Yearly distance goal ---------- */

const yearRuns = (year) => state.rawActivities.map(normalizeActivity).filter(isRun).filter((run) => parseActivityDate(run).getFullYear() === year);
function renderYearGoal() {
  const host = document.querySelector("#yearGoal");
  if (!host) return;
  const today = new Date();
  const year = today.getFullYear();
  const runs = state.rawActivities.length && state.activityMode !== "walk" ? yearRuns(year) : [];
  host.hidden = !runs.length;
  if (!runs.length) return;
  if (host.contains(document.activeElement) && document.activeElement.matches("input")) return; // Do not redraw under the cursor.
  const goalMiles = coachingContext.yearGoals?.[year] || 0;
  const plan = FitnessCore.yearProjection({ soFar: runs.reduce((sum, run) => sum + run.distance, 0), today, goal: goalMiles * 1609.344 });
  const distance = (meters, digits = 0) => displayDistance(miles(meters), digits);
  const fill = plan.goal ? Math.min(100, plan.soFar / plan.goal * 100) : Math.min(100, plan.elapsedDays / plan.totalDays * 100);
  const marker = plan.goal ? Math.min(100, plan.expectedByNow / plan.goal * 100) : null;
  const verdict = !plan.goal ? `At this pace, ${distance(plan.projected)} by December 31.`
    : plan.done ? `Goal reached, ${distance(plan.soFar - plan.goal)} past it with ${plan.remainingDays} days to spare.`
    : plan.onTrack ? `On pace for ${distance(plan.projected)}: ${distance(plan.ahead)} ahead of schedule.`
    : `On pace for ${distance(plan.projected)}, ${distance(plan.goal - plan.projected)} short. ${distance(plan.neededPerWeek, 1)} a week from here gets you there.`;
  const unit = preferences.units === "metric" ? "km" : "mi";
  const goalValue = goalMiles ? Math.round(goalMiles * (preferences.units === "metric" ? 1.609344 : 1)) : "";
  host.innerHTML = `
    <div class="year-head">
      <div><h2 id="yearGoalTitle">${year} so far <span>${distance(plan.soFar)} · ${runs.length} runs</span></h2><p>${escapeHtml(verdict)}</p></div>
      <button type="button" class="ghost-action share-year" data-action="share-year">Share your year</button>
    </div>
    <div class="year-meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(fill)}" aria-label="${plan.goal ? `${Math.round(fill)}% of your ${distance(plan.goal)} goal` : `${Math.round(fill)}% of the year gone`}">
      <span style="width:${fill}%"></span>${marker !== null ? `<i style="left:${marker}%" title="Where the goal pace would have you today"></i>` : ""}
    </div>
    <div class="year-foot">
      <dl class="year-facts">
        <div><dt>Projected</dt><dd>${distance(plan.projected)}</dd></div>
        ${plan.goal && !plan.done ? `<div><dt>Needed a week</dt><dd>${distance(plan.neededPerWeek, 1)}</dd></div><div><dt>Left</dt><dd>${distance(plan.left)}</dd></div>` : ""}
        <div><dt>Days left</dt><dd>${plan.remainingDays}</dd></div>
      </dl>
      <form id="yearGoalForm" class="year-goal-form"><label for="yearGoalInput">Goal for ${year} (${unit})</label><input id="yearGoalInput" type="number" min="1" max="30000" step="1" inputmode="numeric" value="${goalValue}" placeholder="e.g. ${preferences.units === "metric" ? "2000" : "1200"}"><button type="submit">${goalMiles ? "Update" : "Set goal"}</button>${goalMiles ? '<button type="button" class="link-action" data-action="clear-year-goal">Clear</button>' : ""}</form>
    </div>`;
}
document.addEventListener("submit", (event) => {
  if (event.target.id !== "yearGoalForm") return;
  event.preventDefault();
  const value = Number(event.target.yearGoalInput.value);
  const year = String(new Date().getFullYear());
  coachingContext.yearGoals = { ...(coachingContext.yearGoals || {}) };
  if (value > 0) coachingContext.yearGoals[year] = Math.round(value / (preferences.units === "metric" ? 1.609344 : 1) * 10) / 10; else delete coachingContext.yearGoals[year];
  saveCoachingContext();
  document.activeElement?.blur?.();
  renderYearGoal();
});
document.addEventListener("click", (event) => {
  if (event.target.closest?.("[data-action='clear-year-goal']")) { delete coachingContext.yearGoals?.[new Date().getFullYear()]; saveCoachingContext(); renderYearGoal(); }
  if (event.target.closest?.("[data-action='share-year']")) openYearRecap();
});

/* ---------- 7. Intensity balance ---------- */

const INTENSITY_VERDICT = {
  "too-hard": "More than 30% hard. That is more intensity than most plans hold for long: swap a hard day for an easy one.",
  "hard-side": "A little on the hard side of 80/20. Fine in a build; keep the easy days truly easy.",
  balanced: "Close to 80/20: mostly easy, with room for quality.",
  "all-easy": "Almost all easy. Building toward a race? One quality session a week adds speed."
};
function renderIntensity() {
  const panel = document.querySelector("#intensityPanel");
  const model = fitnessModel();
  if (!panel || !model) return;
  const balance = FitnessCore.intensityBalance(model.runs, model.types, parseActivityDate);
  panel.hidden = !balance;
  if (!balance) return;
  const hard = Math.round(balance.hardShare * 100), easy = 100 - hard;
  document.querySelector("#intensityBalance").innerHTML = `
    <div class="intensity-bar" role="img" aria-label="${easy}% easy, ${hard}% hard over the last four weeks; the guideline is 80% easy.">
      <span class="intensity-easy" style="width:${easy}%">${easy >= 12 ? `${easy}% easy` : ""}</span><span class="intensity-hard" style="width:${hard}%">${hard >= 12 ? `${hard}% hard` : ""}</span>
      <i class="intensity-target" style="left:80%"><b>80/20</b></i>
    </div>
    <p class="intensity-verdict status-${balance.key}">${escapeHtml(INTENSITY_VERDICT[balance.key])}</p>
    <dl class="intensity-facts"><div><dt>Easy, steady and long</dt><dd>${formatDuration(balance.easySeconds)}</dd></div><div><dt>Quality and races</dt><dd>${formatDuration(balance.hardSeconds)}</dd></div><div><dt>Runs</dt><dd>${balance.runs}</dd></div></dl>`;
}

/* ---------- 8. Shoes ---------- */

function renderShoes() {
  const host = document.querySelector("#shoes");
  if (!host) return;
  const shoes = coachingContext.shoes || [];
  const runs = state.rawActivities.map(normalizeActivity).filter(isRun);
  const rows = FitnessCore.shoeMileage(runs, shoes, parseActivityDate).sort((a, b) => (a.retired ? 1 : 0) - (b.retired ? 1 : 0) || b.start.localeCompare(a.start));
  document.querySelectorAll(".shoe-unit").forEach((node) => { node.textContent = unitLabel(); });
  const form = document.querySelector("#shoeForm");
  if (form && !form.shoeStart.value) form.shoeStart.value = localDateValue(new Date());
  if (form) form.shoeLimit.placeholder = preferences.units === "metric" ? "650" : "400";
  const active = rows.filter((shoe) => !shoe.retired);
  document.querySelector("#shoesSummary").textContent = active.length
    ? active.map((shoe) => `${shoe.name}: ${displayDistance(miles(shoe.meters), 0)}`).join(" · ")
    : "Add a pair to see how far you have run in it, and when to replace it.";
  const date = (value) => new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const statusText = { fine: "", nearly: "Replace soon", worn: "Past its limit", retired: "Retired" };
  document.querySelector("#shoeList").innerHTML = rows.map((shoe) => `
    <li class="shoe status-${shoe.status}">
      <div class="shoe-main"><strong>${escapeHtml(shoe.name)}</strong><small>Since ${escapeHtml(date(shoe.start))}${shoe.retired ? ` · retired ${escapeHtml(date(shoe.retired))}` : ""} · ${shoe.runs} ${shoe.runs === 1 ? "run" : "runs"}</small></div>
      <div class="shoe-meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(Math.min(1, shoe.share) * 100)}" aria-label="${escapeHtml(`${shoe.name}: ${Math.round(shoe.share * 100)}% of ${displayDistance(miles(shoe.limit), 0)}`)}"><span style="width:${Math.min(100, shoe.share * 100)}%"></span></div>
      <div class="shoe-distance"><strong>${displayDistance(miles(shoe.meters), 0)}</strong><small>of ${displayDistance(miles(shoe.limit), 0)}${statusText[shoe.status] ? ` · <b>${statusText[shoe.status]}</b>` : ""}</small></div>
      <div class="shoe-actions">${shoe.retired ? "" : `<button type="button" class="link-action" data-shoe-action="retire" data-shoe-id="${escapeHtml(shoe.id)}">Retire<span class="visually-hidden"> ${escapeHtml(shoe.name)}</span></button>`}<button type="button" class="link-action danger" data-shoe-action="remove" data-shoe-id="${escapeHtml(shoe.id)}">Remove<span class="visually-hidden"> ${escapeHtml(shoe.name)}</span></button></div>
    </li>`).join("") || '<li class="shoe-empty">No shoes yet.</li>';
}
document.querySelector("#shoeForm")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const limit = Number(form.shoeLimit.value) || (preferences.units === "metric" ? 650 : 400);
  coachingContext.shoes = [...(coachingContext.shoes || []), { id: crypto.randomUUID(), name: form.shoeName.value.trim() || "Shoes", start: form.shoeStart.value, limit: Math.round(limit * unitMeters()) }];
  coachingContext = sanitizeCoachingContext(coachingContext);
  saveCoachingContext();
  form.reset();
  renderShoes();
  setStatus("Shoes added.", false, "shoeForm");
});
document.querySelector("#shoeList")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-shoe-action]");
  if (!button) return;
  const id = button.dataset.shoeId;
  const shoe = coachingContext.shoes.find((item) => item.id === id);
  if (!shoe) return;
  if (button.dataset.shoeAction === "retire") shoe.retired = localDateValue(new Date());
  else if (window.confirm(`Remove ${shoe.name}? Its runs stop counting toward any shoe.`)) coachingContext.shoes = coachingContext.shoes.filter((item) => item.id !== id);
  else return;
  saveCoachingContext();
  renderShoes();
});

/* ---------- 9. How a run felt ---------- */

const RPE_WORDS = ["", "Very easy", "Easy", "Easy", "Comfortable", "Steady", "Moderately hard", "Hard", "Very hard", "Near max", "All out"];
const runNote = (id) => coachingContext.notes?.[String(id)] || null;
function feelSection(run) {
  const note = runNote(run.id) || {};
  const scale = Array.from({ length: 10 }, (_, index) => {
    const value = index + 1;
    return `<label title="${escapeHtml(RPE_WORDS[value])}"><input type="radio" name="runRpe" value="${value}"${note.rpe === value ? " checked" : ""}><span>${value}</span></label>`;
  }).join("");
  const answered = Boolean(note.rpe || note.note);
  return `<section class="run-feel${answered ? " answered" : ""}" aria-labelledby="runFeelTitle" data-run-id="${escapeHtml(String(run.id))}">
    <div class="run-feel-head"><h3 id="runFeelTitle">How it felt</h3><span id="runFeelWord">${note.rpe ? `${note.rpe} · ${RPE_WORDS[note.rpe]}` : "Effort from 1 (very easy) to 10 (all out)"}</span></div>
    <fieldset class="rpe-scale"><legend class="visually-hidden">Effort, 1 to 10</legend>${scale}</fieldset>
    <label class="visually-hidden" for="runFeelNote">Note</label>
    <textarea id="runFeelNote" rows="2" maxlength="280" placeholder="A note for later: legs, weather, shoes, fuelling…">${escapeHtml(note.note || "")}</textarea>
    ${note.note ? `<p class="run-feel-saved-note">${escapeHtml(note.note)}</p>` : ""}
    <button type="button" class="ghost-action run-feel-edit">Answer again</button>
    <p class="run-feel-status" role="status"></p>
  </section>`;
}
// Toggled from the modal click handler: reveals the RPE scale and note field.
document.addEventListener("click", (event) => {
  const button = event.target.closest?.(".run-feel-edit");
  if (!button) return;
  const section = button.closest(".run-feel");
  if (!section) return;
  section.classList.remove("answered");
  section.querySelector("#runFeelNote")?.focus();
});
function saveFeel(section) {
  const id = section.dataset.runId;
  const rpe = Number(section.querySelector("input[name='runRpe']:checked")?.value) || undefined;
  const text = section.querySelector("#runFeelNote").value.trim().slice(0, 280);
  coachingContext.notes = { ...(coachingContext.notes || {}) };
  if (rpe || text) coachingContext.notes[id] = { ...(rpe ? { rpe } : {}), ...(text ? { note: text } : {}) }; else delete coachingContext.notes[id];
  saveCoachingContext();
  section.querySelector("#runFeelWord").textContent = rpe ? `${rpe} · ${RPE_WORDS[rpe]}` : "Effort from 1 (very easy) to 10 (all out)";
  section.querySelector(".run-feel-status").textContent = "Saved";
  // Once an answer exists the prompt has done its job: collapse to the saved
  // summary with a button to answer again.
  if (rpe || text) {
    section.classList.add("answered");
    let summary = section.querySelector(".run-feel-saved-note");
    if (!summary) {
      summary = document.createElement("p");
      summary.className = "run-feel-saved-note";
      section.querySelector(".run-feel-head").after(summary);
    }
    summary.textContent = text;
    section.querySelector(".run-feel-status").textContent = "";
    renderTable();
    return;
  }
  renderTable();
}
document.addEventListener("change", (event) => {
  const section = event.target.closest?.(".run-feel");
  if (section && event.target.matches("input[name='runRpe'], #runFeelNote")) saveFeel(section);
});

/* ---------- 10. Year in review ---------- */

function yearRecapData(year = new Date().getFullYear()) {
  const runs = yearRuns(year);
  const months = Array.from({ length: 12 }, (_, month) => runs.filter((run) => parseActivityDate(run).getMonth() === month).reduce((sum, run) => sum + run.distance, 0));
  const records = currentRecords().filter((record) => record.date.getFullYear() === year);
  const days = new Set(runs.map((run) => localDateValue(parseActivityDate(run)))).size;
  // A run's local start hour, only when its timestamp has a time of day.
  const hourOf = (run) => /\d{1,2}:\d{2}/.test(String(run.start_date_local || run.start_date || "")) ? parseActivityDate(run).getHours() : null;
  const facts = FitnessCore.yearHighlights(runs, parseActivityDate, year, { hourOf });
  return {
    year, runs: runs.length, days, months, records, facts,
    meters: runs.reduce((sum, run) => sum + run.distance, 0),
    seconds: runs.reduce((sum, run) => sum + run.moving_time, 0),
    climb: runs.reduce((sum, run) => sum + (run.total_elevation_gain || 0), 0),
    longest: runs.reduce((best, run) => run.distance > (best?.distance || 0) ? run : best, null)
  };
}

// Up to eight accolades earned this year, most notable first.
function yearAccolades(data) {
  const facts = data.facts;
  const metric = preferences.units === "metric";
  const unit = metric ? "km" : "mi";
  const total = metric ? facts.meters / 1000 : miles(facts.meters);
  const list = [];
  const clubs = metric ? [500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 8000, 10000] : [250, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000];
  const club = clubs.filter((size) => total >= size).pop();
  if (club) list.push({ title: `${club.toLocaleString()} ${unit} club`, detail: `${Math.round(total).toLocaleString()} ${unit} this year` });
  if (facts.ultras) list.push({ title: facts.ultras === 1 ? "Ultra distance" : `${facts.ultras}× ultra distance`, detail: "Runs of 50 km or longer" });
  else if (facts.marathons) list.push({ title: facts.marathons === 1 ? "Marathon distance" : `${facts.marathons}× marathon distance`, detail: "Runs of 26.2 mi or longer" });
  // Records the image already shows elsewhere (longest run, biggest week) are left out here.
  data.records.filter((record) => !["longest", "biggest-week"].includes(record.key)).slice(0, 2).forEach((record) => list.push({ title: record.label, detail: `Record · ${recordValue(record)}, ${recordDate(record.date)}` }));
  if (facts.longestStreak >= 3) list.push({ title: `${facts.longestStreak}-day streak`, detail: "Most days in a row" });
  if (facts.monthsSoFar >= 3 && facts.monthsActive === facts.monthsSoFar) list.push({ title: "Every month", detail: facts.monthsSoFar === 12 ? "Ran in all 12 months" : `Ran in all ${facts.monthsSoFar} months so far` });
  else if (facts.weeksSoFar >= 8 && facts.weeksActive / facts.weeksSoFar >= 0.75) list.push({ title: `${facts.weeksActive} of ${facts.weeksSoFar} weeks`, detail: "Weeks with a run" });
  const everests = facts.climb / 8849;
  if (everests >= 0.5) list.push({ title: everests >= 1 ? `${everests.toFixed(1)}× Everest` : "Half an Everest", detail: `${metric ? `${Math.round(facts.climb).toLocaleString()} m` : `${Math.round(feet(facts.climb)).toLocaleString()} ft`} climbed` });
  if (facts.halves >= 2 && facts.halves > facts.marathons) list.push({ title: `${facts.halves} half-marathon+ runs`, detail: "Runs of 13.1 mi or longer" });
  if (facts.biggestWeek) list.push({ title: `Biggest week ${displayDistance(miles(facts.biggestWeek.meters), 1)}`, detail: `Week of ${recordDate(facts.biggestWeek.start)}` });
  if (facts.earlyRuns >= 10) list.push({ title: "Early bird", detail: `${facts.earlyRuns} runs before 7 am` });
  if (facts.lateRuns >= 10) list.push({ title: "Night owl", detail: `${facts.lateRuns} runs after 8 pm` });
  const earth = facts.meters / 40075000;
  if (earth >= 0.01) list.push({ title: earth >= 1 ? `${earth.toFixed(2)}× around the Earth` : `${Math.round(earth * 100)}% around the Earth`, detail: "Measured at the equator" });
  return list.slice(0, 8);
}

/* The year image comes in five styles, each with its own chart and accolades. */
const YEAR_STYLES = [
  { key: "year", label: "The year", accent: "#c8f04a", subtitle: "YOUR YEAR IN RUNNING" },
  { key: "distance", label: "Distance", accent: "#5fd4c4", subtitle: "YOUR YEAR IN DISTANCE" },
  { key: "speed", label: "Speed", accent: "#ff9b5e", subtitle: "YOUR YEAR IN SPEED" },
  { key: "consistency", label: "Consistency", accent: "#b9a4ff", subtitle: "YOUR YEAR OF SHOWING UP" },
  { key: "habits", label: "Habits", accent: "#ff8fc8", subtitle: "HOW YOU RAN THIS YEAR" }
];
let yearStyle = (() => { try { return localStorage.getItem("runlore-year-style") || "year"; } catch { return "year"; } })();

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const distanceText = (meters, digits = 1) => displayDistance(miles(meters), digits);
const climbText = (meters) => preferences.units === "metric" ? `${Math.round(meters).toLocaleString()} m` : `${Math.round(feet(meters)).toLocaleString()} ft`;
const paceText = (secondsPerMeter) => formatPace(secondsPerMeter * 1609.344);

// Extra figures the Distance, Speed and Habits cards need.
function yearCardExtras(data) {
  const runs = yearRuns(data.year);
  const weekStart = (date) => { const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7)); return monday; };
  const firstMonday = weekStart(new Date(data.year, 0, 1));
  const weekly = Array.from({ length: 53 }, () => 0);
  runs.forEach((run) => { const index = Math.floor((weekStart(parseActivityDate(run)) - firstMonday) / (7 * 86400000)); if (index >= 0 && index < 53) weekly[index] += run.distance; });
  const monthPace = Array.from({ length: 12 }, (_, month) => {
    const inMonth = runs.filter((run) => parseActivityDate(run).getMonth() === month && run.distance > 0);
    const meters = inMonth.reduce((sum, run) => sum + run.distance, 0);
    return meters ? inMonth.reduce((sum, run) => sum + run.moving_time, 0) / meters : null;
  });
  const bests = Object.fromEntries(FitnessCore.personalRecords(runs, parseActivityDate).map((record) => [record.key, record]));
  const model = fitnessModel();
  const vo2Start = model?.vo2Points.find((point) => point.vo2max !== null && point.date.getFullYear() === data.year)?.vo2max ?? null;
  const dayMeters = new Map();
  runs.forEach((run) => { const key = localDateValue(parseActivityDate(run)); dayMeters.set(key, (dayMeters.get(key) || 0) + run.distance); });
  // Median start time of day, when times are known.
  const starts = runs.filter((run) => /\d{1,2}:\d{2}/.test(String(run.start_date_local || run.start_date || ""))).map((run) => { const date = parseActivityDate(run); return date.getHours() * 60 + date.getMinutes(); }).sort((a, b) => a - b);
  const median = starts.length ? starts[Math.floor(starts.length / 2)] : null;
  const medianStart = median === null ? null : new Date(2000, 0, 1, Math.floor(median / 60), median % 60).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return { weekly, monthPace, bests, medianStart, vo2Now: model?.vo2?.value ?? null, vo2Start, dayMeters, averageMeters: runs.length ? data.meters / runs.length : 0, averageSeconds: runs.length ? data.seconds / runs.length : 0 };
}

function styleAccolades(style, data, extra) {
  const facts = data.facts;
  const list = [];
  const push = (title, detail) => list.push({ title, detail });
  if (style === "year") return yearAccolades(data);
  if (style === "distance") {
    const total = preferences.units === "metric" ? facts.meters / 1000 : miles(facts.meters);
    const clubs = preferences.units === "metric" ? [500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 8000, 10000] : [250, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000];
    const club = clubs.filter((size) => total >= size).pop();
    if (club) push(`${club.toLocaleString()} ${unitLabel()} club`, `${Math.round(total).toLocaleString()} ${unitLabel()} this year`);
    if (data.longest) push(`Longest ${distanceText(data.longest.distance)}`, recordDate(parseActivityDate(data.longest)));
    if (facts.biggestWeek) push(`Biggest week ${distanceText(facts.biggestWeek.meters)}`, `Week of ${recordDate(facts.biggestWeek.start)}`);
    if (facts.ultras) push(`${facts.ultras}× ultra distance`, "Runs of 50 km or longer");
    if (facts.marathons) push(`${facts.marathons}× marathon distance`, "Runs of 26.2 mi or longer");
    if (facts.halves) push(`${facts.halves} half-marathon+ runs`, "Runs of 13.1 mi or longer");
    const earth = facts.meters / 40075000;
    if (earth >= 0.01) push(earth >= 1 ? `${earth.toFixed(2)}× around the Earth` : `${Math.round(earth * 100)}% around the Earth`, "Measured at the equator");
    const everests = facts.climb / 8849;
    if (everests >= 0.5) push(everests >= 1 ? `${everests.toFixed(1)}× Everest` : "Half an Everest", `${climbText(facts.climb)} climbed`);
  } else if (style === "speed") {
    // The year's best pace in each run length; called an all-time best when it is one.
    [["fastest-5k", "5–10K"], ["fastest-10k", "10K–half"], ["fastest-half", "half+"]].forEach(([key, name]) => {
      const best = extra.bests[key];
      if (!best) return;
      const allTime = data.records.find((record) => record.key === key);
      push(`${allTime ? "All-time best" : "Year's best"} ${name}`, `${paceText(best.value)} · ${recordDate(best.date)}, ${distanceText(best.run.distance)}`);
    });
    if (extra.vo2Now && extra.vo2Start && extra.vo2Now - extra.vo2Start >= 0.5) push(`VO2 max +${(extra.vo2Now - extra.vo2Start).toFixed(1)}`, `${extra.vo2Start.toFixed(1)} → ${extra.vo2Now.toFixed(1)} since January`);
    const paced = extra.monthPace.map((pace, month) => ({ pace, month })).filter((item) => item.pace);
    if (paced.length >= 2) {
      const fastest = paced.reduce((best, item) => item.pace < best.pace ? item : best);
      push(`Fastest month: ${new Date(data.year, fastest.month, 1).toLocaleDateString(undefined, { month: "long" })}`, `${paceText(fastest.pace)} average`);
    }
  } else if (style === "consistency") {
    if (facts.longestStreak >= 2) push(`${facts.longestStreak}-day streak`, "Most days in a row");
    if (facts.monthsSoFar >= 3 && facts.monthsActive === facts.monthsSoFar) push("Every month", facts.monthsSoFar === 12 ? "Ran in all 12 months" : `All ${facts.monthsSoFar} months so far`);
    if (facts.weeksSoFar) push(`${facts.weeksActive} of ${facts.weeksSoFar} weeks`, "Weeks with a run");
    if (facts.mostRunsInWeek >= 3) push(`${facts.mostRunsInWeek} runs in a week`, "Your busiest week by runs");
    if (facts.weeksSoFar) push(`${(facts.runs / facts.weeksSoFar).toFixed(1)} runs a week`, "On average");
    push(`${facts.days} days you ran`, `${Math.round(facts.days / Math.max(1, Math.round((Math.min(new Date(), new Date(data.year, 11, 31)) - new Date(data.year, 0, 1)) / 86400000) + 1) * 100)}% of the year so far`);
  } else if (style === "habits") {
    const favourite = facts.weekdays.indexOf(Math.max(...facts.weekdays));
    if (facts.runs) push(`${DAY_NAMES[favourite]} runner`, `${facts.weekdays[favourite]} runs on ${DAY_NAMES[favourite]}s`);
    const weekend = facts.runs ? (facts.weekdays[5] + facts.weekdays[6]) / facts.runs : 0;
    if (weekend >= 0.4) push("Weekend warrior", `${Math.round(weekend * 100)}% of runs on Sat or Sun`);
    if (facts.knownTimes) {
      if (facts.earlyRuns >= 5) push("Early bird", `${facts.earlyRuns} runs before 7 am`);
      if (facts.lateRuns >= 5) push("Night owl", `${facts.lateRuns} runs after 8 pm`);
      const slots = FitnessCore.TIME_OF_DAY;
      const top = facts.timesOfDay.indexOf(Math.max(...facts.timesOfDay));
      const words = { early: "Dawn patrol", morning: "Morning runner", midday: "Lunch-break runner", afternoon: "Afternoon runner", evening: "After-work runner", night: "Night runner" };
      push(words[slots[top].key], `${Math.round(facts.timesOfDay[top] / facts.knownTimes * 100)}% of runs ${slots[top].label.toLowerCase().startsWith("before") || slots[top].label.toLowerCase().startsWith("after") ? slots[top].label.toLowerCase() : `between ${slots[top].label}`}`);
    }
    if (extra.averageMeters) push(`Typical run ${distanceText(extra.averageMeters)}`, `${formatDuration(extra.averageSeconds)} on average`);
    if (extra.medianStart) push(`Out the door ${extra.medianStart}`, "Your usual start time");
    const quietest = facts.weekdays.indexOf(Math.min(...facts.weekdays));
    if (facts.runs >= 20) push(`${DAY_NAMES[quietest]} rest day`, facts.weekdays[quietest] ? `Only ${facts.weekdays[quietest]} ${facts.weekdays[quietest] === 1 ? "run" : "runs"} on ${DAY_NAMES[quietest]}s` : `No runs on ${DAY_NAMES[quietest]}s`);
    const busiestMonth = data.months.indexOf(Math.max(...data.months));
    if (data.runs) push(`Busiest in ${new Date(data.year, busiestMonth, 1).toLocaleDateString(undefined, { month: "long" })}`, `${distanceText(data.months[busiestMonth], 0)} that month`);
    if (facts.weeksSoFar) push(`${(facts.runs / facts.weeksSoFar).toFixed(1)} runs a week`, "Your usual rhythm");
  }
  return list.slice(0, 8);
}

function drawYearCard(data, styleKey) {
  const style = YEAR_STYLES.find((item) => item.key === styleKey) || YEAR_STYLES[0];
  const extra = yearCardExtras(data);
  const canvas = document.createElement("canvas");
  const W = 1080, H = 1920; canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const font = (weight, size) => `${weight} ${size}px "SF Pro Display", "Inter", "Segoe UI", system-ui, sans-serif`;
  const muted = "#9db4ad";
  // Background with a glow in the style's colour.
  const background = ctx.createLinearGradient(0, 0, 0, H);
  background.addColorStop(0, "#101a2e"); background.addColorStop(1, "#0d181c");
  ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.85, H * 0.08, 0, W * 0.85, H * 0.08, 820);
  glow.addColorStop(0, `${style.accent}40`); glow.addColorStop(1, `${style.accent}00`);
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  // Header.
  ctx.fillStyle = "#c8f04a"; ctx.beginPath(); ctx.arc(96, 104, 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#e8f1ec"; ctx.font = font(800, 40); ctx.fillText("runlore", 126, 118);
  ctx.fillStyle = style.accent; ctx.font = font(800, 150); ctx.fillText(String(data.year), 72, 330);
  ctx.fillStyle = muted; ctx.font = font(700, 36); ctx.fillText(style.subtitle, 80, 395);

  const big = (value, unit, y, caption) => {
    ctx.fillStyle = "#ffffff"; ctx.font = font(800, value.length > 7 ? 130 : 170); ctx.fillText(value, 72, y);
    const width = ctx.measureText(value).width;
    if (unit) { ctx.fillStyle = style.accent; ctx.font = font(800, 64); ctx.fillText(unit, 72 + width + 20, y); }
    if (caption) { ctx.fillStyle = muted; ctx.font = font(600, 32); ctx.fillText(caption, 80, y + 52); }
  };
  const stats = (pairs, top) => pairs.forEach(([value, label], index) => {
    const x = 80 + (index % 2) * 470, y = top + Math.floor(index / 2) * 140;
    ctx.fillStyle = "#ffffff"; ctx.font = font(800, 60); ctx.fillText(value, x, y);
    ctx.fillStyle = muted; ctx.font = font(600, 30); ctx.fillText(label, x, y + 44);
  });
  const bars = (values, labels, top, base, { highlight = -1, gapRatio = 0.25, invert = false } = {}) => {
    const count = values.length, width = W - 160;
    const step = width / count, barWidth = step * (1 - gapRatio);
    const present = values.filter((value) => value);
    const most = Math.max(...present, 1), least = Math.min(...present, most);
    values.forEach((value, index) => {
      const x = 80 + index * step;
      // Inverted values (pace: lower is better) scale so the fastest is tallest.
      const share = !value ? 0 : invert ? 0.35 + 0.65 * (most === least ? 1 : (most - value) / (most - least)) : value / most;
      const height = value ? Math.max(8, (base - top) * share) : 4;
      ctx.fillStyle = value ? (index === highlight ? style.accent : `${style.accent}99`) : "rgba(255,255,255,0.12)";
      ctx.beginPath(); ctx.roundRect(x, base - height, barWidth, height, Math.min(10, barWidth / 3)); ctx.fill();
      if (labels[index]) { ctx.fillStyle = muted; ctx.font = font(700, 26); ctx.textAlign = "center"; ctx.fillText(labels[index], x + barWidth / 2, base + 40); ctx.textAlign = "left"; }
    });
  };
  const monthLetters = Array.from({ length: 12 }, (_, month) => new Date(data.year, month, 1).toLocaleDateString(undefined, { month: "narrow" }));
  let accoladesTop = 1394;

  if (style.key === "year") {
    const [value, unit] = distanceText(data.meters, 0).split(" ");
    big(Number(value).toLocaleString(), unit, 580);
    stats([[data.runs.toLocaleString(), "runs"], [`${Math.round(data.seconds / 3600).toLocaleString()} h`, "on your feet"], [data.days.toLocaleString(), "days you ran"], [climbText(data.climb), "climbed"]], 700);
    const busiest = data.months.indexOf(Math.max(...data.months));
    bars(data.months, monthLetters, 990, 1170, { highlight: busiest });
    ctx.fillStyle = "#e8f1ec"; ctx.font = font(600, 30);
    ctx.fillText([data.longest ? `Longest ${distanceText(data.longest.distance)}` : "", `Busiest ${new Date(data.year, busiest, 1).toLocaleDateString(undefined, { month: "long" })}`, data.records.length ? `${data.records.length} ${data.records.length === 1 ? "record" : "records"} set` : ""].filter(Boolean).join("   ·   "), 80, 1290);
  } else if (style.key === "distance") {
    const [value, unit] = distanceText(data.meters, 0).split(" ");
    big(Number(value).toLocaleString(), unit, 580);
    stats([[distanceText(extra.averageMeters), "average run"], [data.longest ? distanceText(data.longest.distance) : "–", "longest run"], [data.facts.biggestWeek ? distanceText(data.facts.biggestWeek.meters) : "–", "biggest week"], [climbText(data.climb), "climbed"]], 700);
    const busiestWeek = extra.weekly.indexOf(Math.max(...extra.weekly));
    ctx.fillStyle = muted; ctx.font = font(700, 26); ctx.fillText("EVERY WEEK", 80, 960);
    bars(extra.weekly, extra.weekly.map((_, index) => index % 13 === 0 ? monthLetters[Math.min(11, Math.floor(index / 4.42))] : ""), 990, 1240, { highlight: busiestWeek, gapRatio: 0.3 });
    accoladesTop = 1394;
  } else if (style.key === "speed") {
    const headline = extra.bests["fastest-5k"] || extra.bests["fastest-10k"] || extra.bests["fastest-half"];
    if (headline) {
      const [value, unit] = paceText(headline.value).split("/");
      big(value, `/${unit}`, 580, `your fastest ${headline.label.replace(/^Fastest /, "").replace(/ run$/, "")} run this year`);
    } else big("–", "", 580, "Not enough runs to rank paces yet");
    const totalPace = data.meters ? data.seconds / data.meters : null;
    stats([[totalPace ? paceText(totalPace) : "–", "average pace"], [extra.vo2Now ? extra.vo2Now.toFixed(1) : "–", "VO2 max now"], [extra.vo2Now && extra.vo2Start ? `${extra.vo2Now - extra.vo2Start >= 0 ? "+" : ""}${(extra.vo2Now - extra.vo2Start).toFixed(1)}` : "–", "VO2 max since January"], [String(data.records.filter((record) => record.unit === "pace").length), "pace records set"]], 760);
    const fastest = extra.monthPace.reduce((best, pace, index) => pace && (best < 0 || pace < extra.monthPace[best]) ? index : best, -1);
    ctx.fillStyle = muted; ctx.font = font(700, 26); ctx.fillText("AVERAGE PACE BY MONTH · TALLER IS FASTER", 80, 1020);
    bars(extra.monthPace.map((pace) => pace || 0), monthLetters, 1050, 1250, { highlight: fastest, invert: true });
    accoladesTop = 1394;
  } else if (style.key === "consistency") {
    big(data.days.toLocaleString(), "days", 580, `you ran on ${data.days === 1 ? "one day" : `${data.days} days`} this year`);
    // A dot for every day: months across, days of the month down.
    const left = 92, cell = (W - 184) / 12, rowHeight = 21, top = 690;
    const most = Math.max(...extra.dayMeters.values(), 1);
    for (let month = 0; month < 12; month += 1) {
      const daysInMonth = new Date(data.year, month + 1, 0).getDate();
      ctx.fillStyle = muted; ctx.font = font(700, 24); ctx.textAlign = "center"; ctx.fillText(monthLetters[month], left + month * cell + cell / 2, top - 14); ctx.textAlign = "left";
      for (let day = 1; day <= daysInMonth; day += 1) {
        const meters = extra.dayMeters.get(localDateValue(new Date(data.year, month, day))) || 0;
        ctx.beginPath(); ctx.arc(left + month * cell + cell / 2, top + (day - 1) * rowHeight + 8, meters ? 6 + 3 * Math.min(1, meters / most) : 3, 0, Math.PI * 2);
        ctx.fillStyle = meters ? style.accent : "rgba(255,255,255,0.12)"; ctx.globalAlpha = meters ? 0.55 + 0.45 * Math.min(1, meters / most) : 1; ctx.fill(); ctx.globalAlpha = 1;
      }
    }
    accoladesTop = top + 31 * rowHeight + 70;
  } else if (style.key === "habits") {
    const favourite = data.facts.weekdays.indexOf(Math.max(...data.facts.weekdays));
    big(DAY_NAMES[favourite], "", 560, `your favourite day: ${data.facts.weekdays[favourite]} runs`);
    ctx.fillStyle = muted; ctx.font = font(700, 26); ctx.fillText("RUNS BY DAY", 80, 690);
    bars(data.facts.weekdays, ["M", "T", "W", "T", "F", "S", "S"], 720, 900, { highlight: favourite, gapRatio: 0.35 });
    if (data.facts.knownTimes) {
      const slots = FitnessCore.TIME_OF_DAY;
      const top = data.facts.timesOfDay.indexOf(Math.max(...data.facts.timesOfDay));
      ctx.fillStyle = muted; ctx.font = font(700, 26); ctx.fillText("RUNS BY TIME OF DAY", 80, 1010);
      bars(data.facts.timesOfDay, slots.map((slot) => slot.label), 1040, 1220, { highlight: top, gapRatio: 0.3 });
    }
    accoladesTop = 1394;
  }

  // Accolades: two columns of badges, as many rows as fit.
  const accolades = styleAccolades(style.key, data, extra);
  const columnWidth = (W - 160 - 24) / 2, rowHeight = 108, rowGap = 14;
  const rows = Math.max(0, Math.floor((H - 30 - accoladesTop + rowGap) / (rowHeight + rowGap)));
  const shown = accolades.slice(0, rows * 2);
  if (shown.length) {
    ctx.fillStyle = muted; ctx.font = font(700, 30); ctx.fillText("ACCOLADES", 80, accoladesTop - 24);
    const fit = (text, weight, size, maxWidth, minimum) => {
      let current = size;
      ctx.font = font(weight, current);
      while (ctx.measureText(text).width > maxWidth && current > minimum) { current -= 2; ctx.font = font(weight, current); }
      if (ctx.measureText(text).width <= maxWidth) return text;
      let cut = text;
      while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
      return `${cut}…`;
    };
    shown.forEach((accolade, index) => {
      const x = 80 + (index % 2) * (columnWidth + 24), y = accoladesTop + Math.floor(index / 2) * (rowHeight + rowGap);
      ctx.fillStyle = "rgba(255, 255, 255, 0.06)"; ctx.strokeStyle = `${style.accent}55`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(x, y, columnWidth, rowHeight, 18); ctx.fill(); ctx.stroke();
      ctx.fillStyle = style.accent; ctx.beginPath(); ctx.arc(x + 46, y + rowHeight / 2, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#0d181c"; ctx.font = font(800, 28); ctx.textAlign = "center"; ctx.fillText("★", x + 46, y + rowHeight / 2 + 10); ctx.textAlign = "left";
      const textWidth = columnWidth - 104;
      const title = fit(accolade.title, 800, 32, textWidth, 24);
      ctx.fillStyle = "#ffffff"; ctx.fillText(title, x + 88, y + 48);
      const detail = fit(accolade.detail, 600, 24, textWidth, 20);
      ctx.fillStyle = muted; ctx.fillText(detail, x + 88, y + 82);
    });
  }
  return { canvas, accolades: shown };
}

function openYearRecap(styleKey = yearStyle) {
  yearStyle = YEAR_STYLES.some((item) => item.key === styleKey) ? styleKey : "year";
  try { localStorage.setItem("runlore-year-style", yearStyle); } catch { /* Per-device convenience only. */ }
  const data = yearRecapData();
  const style = YEAR_STYLES.find((item) => item.key === yearStyle);
  const { canvas, accolades } = drawYearCard(data, yearStyle);
  const names = accolades.map((accolade) => accolade.title).join(", ");
  showRecapCanvas(canvas, `runlore-${data.year}-${yearStyle}.png`, `${data.year} in running, ${style.label.toLowerCase()} card: ${displayDistance(miles(data.meters), 0)} over ${data.runs} runs.${names ? ` Accolades: ${names}.` : ""}`, `Your ${data.year}`);
  const picker = document.querySelector("#recapStyles");
  picker.hidden = false;
  document.querySelector("#recapRunOptions").hidden = true;
  picker.querySelectorAll("input").forEach((input) => { input.checked = input.value === yearStyle; });
}

/* ---------- 11. One run, in depth ---------- */

const rawActivity = (id) => state.rawActivities.find((item) => String(normalizeActivity(item).id) === String(id)) || null;
const routeOf = (id) => rawActivity(id)?.map?.summary_polyline || state.activityDetails?.get(String(id))?.map?.summary_polyline || "";

// The runner's usual metres per heartbeat on easy runs in the six weeks before a run.
function typicalPerBeat(run, model) {
  const date = parseActivityDate(run);
  const since = new Date(date - 42 * 86400000);
  const values = model.runs.filter((item) => String(item.id) !== String(run.id) && ["easy", "long"].includes(model.types.get(String(item.id))?.group))
    .filter((item) => { const when = parseActivityDate(item); return when < date && when >= since; })
    .map(FitnessCore.metersPerBeat).filter((value) => value !== null).sort((a, b) => a - b);
  return values.length >= 3 ? values[Math.floor(values.length / 2)] : null;
}

function runInsightsFor(run) {
  const model = fitnessModel();
  if (!model) return null;
  const profile = model.profile?.usable ? model.profile : null;
  const insights = FitnessCore.runInsights(run, { profile, typicalPerBeat: typicalPerBeat(run, model) });
  const loadEntry = model.runLoads.find((item) => String(item.run.id) === String(run.id));
  const date = parseActivityDate(run);
  const weekLoads = model.runLoads.filter((item) => item.date < date && item.date >= new Date(date - 28 * 86400000)).reduce((sum, item) => sum + item.load, 0) / 4;
  return { ...insights, load: loadEntry?.load ?? null, usualWeekLoad: weekLoads || null, type: model.types.get(String(run.id)) || runType(run) };
}

function runAnalysisSection(run) {
  const insights = runInsightsFor(run);
  if (!insights) return "";
  const cards = [];
  const card = (label, value, detail) => cards.push(`<div class="run-insight"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></div>`);
  if (insights.load !== null) card("Training load", `${Math.round(insights.load)} points`, insights.usualWeekLoad ? `${insights.type.label} · ${Math.round(insights.load / insights.usualWeekLoad * 100)}% of your usual week` : insights.type.label);
  if (insights.zone) card("Heart-rate zone", `Zone ${insights.zone.zone} · ${insights.zone.label}`, `${Math.round(insights.zone.reserve * 100)}% of heart-rate reserve${insights.percentOfMax ? ` · ${Math.round(insights.percentOfMax * 100)}% of max` : ""}`);
  if (insights.metersPerBeat) {
    const perBeat = preferences.units === "metric" ? `${insights.metersPerBeat.toFixed(2)} m` : `${(insights.metersPerBeat * 1.09361).toFixed(2)} yd`;
    const easy = ["easy", "long"].includes(insights.type.group);
    card("Efficiency", `${perBeat} per heartbeat`, insights.efficiencyChange === null ? "Climbing counted as extra distance" : easy ? `${insights.efficiencyChange >= 0 ? "+" : "−"}${Math.abs(insights.efficiencyChange * 100).toFixed(1)}% on your usual easy runs` : "Harder runs read higher; easy runs compare best");
  }
  if (insights.strideMeters) card("Stride", preferences.units === "metric" ? `${insights.strideMeters.toFixed(2)} m` : `${(insights.strideMeters * 3.28084).toFixed(1)} ft`, `${Math.round(insights.cadence)} steps a minute`);
  if (insights.vo2) card("VO2 max from this run", insights.vo2.toFixed(1), "From pace against heart-rate reserve");
  if (["quality", "race"].includes(insights.type.group) || insights.type.key === "race") {
    const [fiveK, tenK, half, marathon] = insights.equivalents;
    if (fiveK) card("Equal to", `${formatRaceTime(Math.round(fiveK.seconds))} for 5K`, `10K ${formatRaceTime(Math.round(tenK.seconds))} · half ${formatRaceTime(Math.round(half.seconds))} · marathon ${formatRaceTime(Math.round(marathon.seconds))}`);
  }
  if (!cards.length) return "";
  return `<section class="run-analysis" aria-labelledby="runAnalysisTitle"><div class="run-analysis-head"><h3 id="runAnalysisTitle">What this run tells you</h3><button type="button" class="ghost-action share-run" data-action="share-run" data-run-id="${escapeHtml(String(run.id))}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg><span>Share run</span></button></div><div class="run-insights">${cards.join("")}</div></section>`;
}

// Pacing, drift, grade-adjusted pace and best efforts once Strava's detail arrives.
function pacingSection(activity) {
  const metric = preferences.units === "metric";
  const splits = (metric ? activity.splits_metric : activity.splits_standard) || activity.splits_metric || activity.splits_standard || [];
  const analysis = FitnessCore.splitAnalysis(splits);
  const efforts = (Array.isArray(activity.best_efforts) ? activity.best_efforts : []).filter((effort) => effort?.elapsed_time > 0);
  if (!analysis && !efforts.length) return "";
  const parts = [];
  if (analysis) {
    const split = (row) => formatPace(row.seconds / miles(row.meters));
    const kindText = { negative: "Negative split", even: "Even split", positive: "Positive split" }[analysis.kind];
    const cards = [
      [`${kindText}`, analysis.kind === "even" ? "Within 1% each half" : `${Math.abs(analysis.change * 100).toFixed(1)}% ${analysis.change < 0 ? "faster" : "slower"} second half`],
      ["Fastest split", `${unitLabel() === "km" ? "Km" : "Mile"} ${analysis.fastest.index + 1}: ${split(analysis.fastest)}`],
      ["Slowest split", `${unitLabel() === "km" ? "Km" : "Mile"} ${analysis.slowest.index + 1}: ${split(analysis.slowest)}`],
      ["Steadiness", `${(analysis.spread * 100).toFixed(1)}% pace variation`]
    ];
    if (analysis.decoupling !== null) cards.push([`${Math.abs(analysis.decoupling * 100).toFixed(1)}% heart-rate drift`, analysis.decoupling < 0.05 ? "Under 5%: a steady aerobic effort" : analysis.decoupling < 0.1 ? "Some drift: heat, hills or building fatigue" : "Large drift: this effort was costly"]);
    if (analysis.gradeAdjustedPace) cards.push(["Grade-adjusted pace", `${formatPace(analysis.gradeAdjustedPace * 1609.344)} on the flat`]);
    parts.push(`<div class="run-insights">${cards.map(([value, detail]) => `<div class="run-insight"><strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></div>`).join("")}</div>`);
    // A bar per split: taller is faster.
    const paces = analysis.rows.map((row) => row.seconds / row.meters);
    const slowest = Math.max(...paces), fastest = Math.min(...paces);
    const full = Math.max(...analysis.rows.map((row) => row.meters));
    const label = (row, index) => row.meters < full * 0.9 ? (row.meters / unitMeters()).toFixed(1) : String(index + 1);
    const bars = analysis.rows.map((row, index) => {
      const share = slowest === fastest ? 0.8 : 0.3 + 0.7 * (slowest - paces[index]) / (slowest - fastest);
      const partial = row.meters < full * 0.9;
      return `<li style="--h:${Math.round(share * 100)}%" title="${escapeHtml(`${label(row, index)}: ${split(row)}${row.hr ? ` · ${Math.round(row.hr)} bpm` : ""}${partial ? " (partial)" : ""}`)}"><span class="split-bar${row === analysis.fastest ? " is-fastest" : ""}${partial ? " is-partial" : ""}"></span><small>${label(row, index)}</small></li>`;
    }).join("");
    parts.push(`<div class="split-chart-wrap"><span class="split-chart-label">Pace by ${metric ? "kilometre" : "mile"} · taller is faster</span><ol class="split-chart" aria-hidden="true">${bars}</ol></div>`);
    // Every split, in the runner's units.
    const rows = analysis.rows.map((row, index) => `<tr><th scope="row">${label(row, index)}</th><td>${split(row)}</td><td>${row.hr ? `${Math.round(row.hr)} bpm` : "–"}</td><td>${row.gradeSpeed ? formatPace(1609.344 / row.gradeSpeed) : "–"}</td><td>${row.climb ? (metric ? `${row.climb > 0 ? "+" : ""}${Math.round(row.climb)} m` : `${row.climb > 0 ? "+" : ""}${Math.round(feet(row.climb))} ft`) : "–"}</td></tr>`).join("");
    parts.push(`<details class="split-table"><summary>All ${metric ? "kilometre" : "mile"} splits</summary><table><thead><tr><th scope="col">${metric ? "Km" : "Mile"}</th><th scope="col">Pace</th><th scope="col">Heart rate</th><th scope="col">Grade-adjusted</th><th scope="col">Elevation</th></tr></thead><tbody>${rows}</tbody></table></details>`);
  }
  if (efforts.length) {
    const named = efforts.slice(0, 8).map((effort) => `<li${effort.pr_rank === 1 ? ' class="is-pr"' : ""}><span>${escapeHtml(effort.name)}</span><strong>${escapeHtml(formatRaceTime(effort.elapsed_time))}</strong>${effort.pr_rank ? `<b>${effort.pr_rank === 1 ? "PR" : `${effort.pr_rank === 2 ? "2nd" : "3rd"} best`}</b>` : ""}</li>`).join("");
    parts.push(`<div class="best-efforts"><h4>Best efforts in this run</h4><ul>${named}</ul></div>`);
  }
  return `<section class="run-pacing" aria-labelledby="runPacingTitle"><h3 id="runPacingTitle">Pacing</h3>${parts.join("")}</section>`;
}

// The run as a story image.
function drawRunCard(run, { showRoute = false } = {}) {
  const insights = runInsightsFor(run) || {};
  const detail = state.activityDetails?.get(String(run.id)) || null;
  const metric = preferences.units === "metric";
  const analysis = detail ? FitnessCore.splitAnalysis((metric ? detail.splits_metric : detail.splits_standard) || detail.splits_metric || []) : null;
  const accents = { easy: "#5fd4c4", long: "#b9a4ff", quality: "#ff9b5e", race: "#ff8fc8" };
  const accent = accents[insights.type?.group] || "#c8f04a";
  const canvas = document.createElement("canvas");
  const W = 1080, H = 1920; canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const font = (weight, size) => `${weight} ${size}px "SF Pro Display", "Inter", "Segoe UI", system-ui, sans-serif`;
  const muted = "#9db4ad";
  const background = ctx.createLinearGradient(0, 0, 0, H);
  background.addColorStop(0, "#101a2e"); background.addColorStop(1, "#0d181c");
  ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.8, H * 0.1, 0, W * 0.8, H * 0.1, 820);
  glow.addColorStop(0, `${accent}40`); glow.addColorStop(1, `${accent}00`);
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#c8f04a"; ctx.beginPath(); ctx.arc(96, 104, 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#e8f1ec"; ctx.font = font(800, 40); ctx.fillText("runlore", 126, 118);
  const date = parseActivityDate(run);
  ctx.fillStyle = muted; ctx.font = font(600, 34); ctx.textAlign = "right"; ctx.fillText(date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }), W - 80, 118); ctx.textAlign = "left";
  // Name: up to two lines.
  ctx.fillStyle = accent; ctx.font = font(800, 72);
  const words = String(run.name || "Run").split(/\s+/); const lines = [""];
  words.forEach((word) => { const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word; if (ctx.measureText(next).width > W - 160 && lines.at(-1)) lines.push(word); else lines[lines.length - 1] = next; });
  lines.slice(0, 2).forEach((line, index) => ctx.fillText(index === 1 && lines.length > 2 ? `${line}…` : line, 80, 250 + index * 84));
  let y = 250 + Math.min(2, lines.length) * 84 + 30;
  ctx.fillStyle = muted; ctx.font = font(700, 32); ctx.fillText(`${(insights.type?.label || "Run").toUpperCase()}${insights.zone ? ` · ZONE ${insights.zone.zone}` : ""}`, 80, y); y += 190;
  const [value, unit] = displayDistance(miles(run.distance), 2).split(" ");
  ctx.fillStyle = "#ffffff"; ctx.font = font(800, 180); ctx.fillText(value, 72, y);
  const width = ctx.measureText(value).width; ctx.fillStyle = accent; ctx.font = font(800, 70); ctx.fillText(unit, 72 + width + 20, y);
  y += 120;
  const stats = [[formatDuration(run.moving_time), "time"], [formatPace(paceSeconds(run)), "pace"], [metric ? `${Math.round(run.total_elevation_gain || 0)} m` : `${Math.round(feet(run.total_elevation_gain)).toLocaleString()} ft`, "climbed"], [run.average_heartrate ? `${Math.round(run.average_heartrate)} bpm` : "–", "heart rate"]];
  stats.forEach(([big, small], index) => { const x = 80 + (index % 2) * 470, row = y + Math.floor(index / 2) * 140; ctx.fillStyle = "#ffffff"; ctx.font = font(800, 60); ctx.fillText(big, x, row); ctx.fillStyle = muted; ctx.font = font(600, 30); ctx.fillText(small, x, row + 44); });
  y += 300;
  // Middle: the route (opt-in), or pace by split, or nothing.
  const box = { x: 80, y, w: W - 160, h: 420 };
  const points = showRoute ? FitnessCore.decodePolyline(routeOf(run.id)) : [];
  if (points.length > 1) {
    const lats = points.map(([lat]) => lat), lngs = points.map(([, lng]) => lng);
    const midLat = (Math.min(...lats) + Math.max(...lats)) / 2 * Math.PI / 180;
    const xs = lngs.map((lng) => lng * Math.cos(midLat));
    const spanX = Math.max(...xs) - Math.min(...xs) || 1e-6, spanY = Math.max(...lats) - Math.min(...lats) || 1e-6;
    const scale = Math.min(box.w / spanX, box.h / spanY) * 0.92;
    const ox = box.x + (box.w - spanX * scale) / 2, oy = box.y + (box.h - spanY * scale) / 2;
    ctx.strokeStyle = accent; ctx.lineWidth = 9; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.shadowColor = `${accent}99`; ctx.shadowBlur = 18;
    ctx.beginPath();
    points.forEach(([lat], index) => { const px = ox + (xs[index] - Math.min(...xs)) * scale, py = oy + (Math.max(...lats) - lat) * scale; if (index) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
    ctx.stroke(); ctx.shadowBlur = 0;
  } else if (analysis) {
    ctx.fillStyle = muted; ctx.font = font(700, 26); ctx.fillText(`PACE BY ${metric ? "KILOMETRE" : "MILE"} · TALLER IS FASTER`, 80, box.y + 10);
    const paces = analysis.rows.map((row) => row.seconds / row.meters); const slow = Math.max(...paces), fast = Math.min(...paces);
    const step = box.w / analysis.rows.length, barWidth = step * 0.7, base = box.y + box.h - 40;
    const full = Math.max(...analysis.rows.map((row) => row.meters));
    analysis.rows.forEach((row, index) => {
      const share = slow === fast ? 0.8 : 0.3 + 0.7 * (slow - paces[index]) / (slow - fast);
      const height = (box.h - 110) * share;
      ctx.fillStyle = row === analysis.fastest ? accent : row.meters < full * 0.9 ? `${accent}44` : `${accent}99`;
      ctx.beginPath(); ctx.roundRect(box.x + index * step, base - height, barWidth, height, Math.min(10, barWidth / 3)); ctx.fill();
      if (analysis.rows.length <= 30 && (analysis.rows.length <= 15 || index % 2 === 0)) { ctx.fillStyle = muted; ctx.font = font(700, 24); ctx.textAlign = "center"; ctx.fillText(String(index + 1), box.x + index * step + barWidth / 2, base + 34); ctx.textAlign = "left"; }
    });
  } else box.h = 0;
  y = box.y + (box.h ? box.h + 60 : 20);
  // Highlights.
  const highlights = [];
  const note = runNote(run.id);
  const records = currentRecords().filter((record) => record.run && String(record.run.id) === String(run.id));
  records.forEach((record) => highlights.push({ title: record.label, detail: "All-time record" }));
  (detail?.best_efforts || []).filter((effort) => effort.pr_rank === 1).slice(0, 2).forEach((effort) => highlights.push({ title: `${effort.name} PR`, detail: formatRaceTime(effort.elapsed_time) }));
  if (analysis && analysis.kind === "negative") highlights.push({ title: "Negative split", detail: `${Math.abs(analysis.change * 100).toFixed(1)}% faster second half` });
  if (insights.load !== null && insights.load !== undefined) highlights.push({ title: `${Math.round(insights.load)} load points`, detail: insights.usualWeekLoad ? `${Math.round(insights.load / insights.usualWeekLoad * 100)}% of a usual week` : "Training load" });
  if (insights.vo2) highlights.push({ title: `VO2 max ${insights.vo2.toFixed(1)}`, detail: "Estimated from this run" });
  if (insights.efficiencyChange !== null && insights.efficiencyChange !== undefined && insights.efficiencyChange > 0.02 && ["easy", "long"].includes(insights.type?.group)) highlights.push({ title: `+${(insights.efficiencyChange * 100).toFixed(0)}% efficiency`, detail: "Against your usual easy runs" });
  if (["quality", "race"].includes(insights.type?.group) && insights.equivalents?.[0]) highlights.push({ title: `Worth a ${formatRaceTime(Math.round(insights.equivalents[0].seconds))} 5K`, detail: "Equivalent effort" });
  if (note?.rpe) highlights.push({ title: `Felt ${note.rpe}/10`, detail: RPE_WORDS[note.rpe] });
  if (analysis?.decoupling !== null && analysis?.decoupling !== undefined && analysis.decoupling < 0.05) highlights.push({ title: "Steady heart rate", detail: `${(analysis.decoupling * 100).toFixed(1)}% drift` });
  const columnWidth = (W - 160 - 24) / 2, rowHeight = 108, rowGap = 14;
  const rows = Math.max(0, Math.floor((H - 30 - y - 40 + rowGap) / (rowHeight + rowGap)));
  const shown = highlights.slice(0, rows * 2);
  if (shown.length) {
    ctx.fillStyle = muted; ctx.font = font(700, 30); ctx.fillText("HIGHLIGHTS", 80, y);
    y += 24;
    shown.forEach((item, index) => {
      const x = 80 + (index % 2) * (columnWidth + 24), top = y + Math.floor(index / 2) * (rowHeight + rowGap);
      ctx.fillStyle = "rgba(255, 255, 255, 0.06)"; ctx.strokeStyle = `${accent}55`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(x, top, columnWidth, rowHeight, 18); ctx.fill(); ctx.stroke();
      ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(x + 46, top + rowHeight / 2, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#0d181c"; ctx.font = font(800, 28); ctx.textAlign = "center"; ctx.fillText("★", x + 46, top + rowHeight / 2 + 10); ctx.textAlign = "left";
      ctx.fillStyle = "#ffffff"; ctx.font = font(800, 32); ctx.fillText(item.title.slice(0, 26), x + 88, top + 48);
      ctx.fillStyle = muted; ctx.font = font(600, 24); ctx.fillText(String(item.detail).slice(0, 34), x + 88, top + 82);
    });
  }
  return { canvas, highlights: shown, hasRoute: points.length > 1 };
}

let runShareId = null;
function openRunShare(runId, showRoute = false) {
  const run = state.filteredRuns.find((candidate) => String(candidate.id) === String(runId)) || state.rawActivities.map(normalizeActivity).find((candidate) => String(candidate.id) === String(runId));
  if (!run) return;
  runShareId = String(run.id);
  const { canvas, highlights } = drawRunCard(run, { showRoute });
  document.querySelector("#recapStyles").hidden = true;
  const options = document.querySelector("#recapRunOptions");
  options.hidden = !routeOf(run.id);
  options.querySelector("input").checked = showRoute;
  const slug = String(run.name || "run").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "run";
  showRecapCanvas(canvas, `runlore-${localDateValue(parseActivityDate(run))}-${slug}.png`, `${run.name}: ${displayDistance(miles(run.distance), 2)} in ${formatDuration(run.moving_time)} at ${formatPace(paceSeconds(run))}.${highlights.length ? ` Highlights: ${highlights.map((item) => item.title).join(", ")}.` : ""}`, "Share this run");
}
document.addEventListener("click", (event) => { const button = event.target.closest?.("[data-action='share-run']"); if (button) openRunShare(button.dataset.runId); });

/* ---------- Hooks into the existing renderers ---------- */

const baseRenderThisWeek = renderThisWeek;
renderThisWeek = function (model) {
  baseRenderThisWeek(model);
  const head = document.querySelector("#thisWeek .week-head");
  if (head && !head.querySelector("[data-action='share-week']")) {
    (head.querySelector(".today-link") || head.lastElementChild).insertAdjacentHTML(head.querySelector(".today-link") ? "beforebegin" : "afterend", '<button type="button" class="ghost-action share-week" data-action="share-week"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg><span>Share week</span></button>');
  }
};
const baseGoalRaceCard = goalRaceCard;
goalRaceCard = function (goal) {
  return baseGoalRaceCard(goal).replace(/<\/article>\s*$/, `${pacingDetails(goal)}</article>`);
};
const baseRenderFitness = renderFitness;
renderFitness = function () {
  // Sync first so the chosen chart's panel is shown (and measurable) when it draws.
  syncProgressTabs();
  baseRenderFitness();
  renderEfficiency();
  renderIntensity();
  syncProgressTabs();
};
const baseShowWorkoutModal = showWorkoutModal;
showWorkoutModal = function (runId, trigger) {
  baseShowWorkoutModal(runId, trigger);
  const run = state.filteredRuns.find((candidate) => String(candidate.id) === String(runId));
  const body = els.workoutModalContent.querySelector(".workout-body");
  if (run && body && !body.querySelector(".run-feel")) body.insertAdjacentHTML("afterbegin", feelSection(run));
  if (run && body && !body.querySelector(".run-analysis")) body.querySelector(".run-feel")?.insertAdjacentHTML("afterend", runAnalysisSection(run));
};
const baseHydrateRunDetail = hydrateRunDetail;
hydrateRunDetail = async function (run, session) {
  await baseHydrateRunDetail(run, session);
  const activity = state.activityDetails?.get(String(run.id));
  const root = document.querySelector("#enrichedRun");
  if (!activity || !root || session !== state.modalSession || root.querySelector(".run-pacing")) return;
  const pacing = pacingSection(activity);
  // Our pacing view (with its own splits table in the runner's units) replaces the plain table.
  if (pacing) root.innerHTML = pacing;
};
const baseRenderTable = renderTable;
renderTable = function (...args) {
  baseRenderTable(...args);
  els.activityRows.querySelectorAll("tr[data-activity-id]").forEach((row) => {
    const note = runNote(row.dataset.activityId);
    const cell = row.children[2];
    if (!note || !cell || cell.querySelector(".feel-chip")) return;
    cell.insertAdjacentHTML("beforeend", ` <span class="feel-chip" title="${escapeHtml([note.rpe ? `Effort ${note.rpe} of 10, ${RPE_WORDS[note.rpe].toLowerCase()}` : "", note.note || ""].filter(Boolean).join(": "))}">${note.rpe ? `RPE ${note.rpe}` : "Note"}${note.note && note.rpe ? " ·✎" : ""}</span>`);
  });
};
const baseRender = render;
render = function (...args) {
  const result = baseRender.apply(this, args);
  renderRecords();
  renderYearGoal();
  renderShoes();
  return result;
};
render();
