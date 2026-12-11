const {
  DAILY_TARGET_MINUTES,
  availableDays,
  cycleFor,
  durationText,
  entryInCycle,
  localISO,
  parseISO,
  parseTime,
  targetClockOut,
  timeText,
  totalWorkedMinutes,
  weekdaysBetween,
  workMinutes,
} = globalThis.FAJTCalculations;
const ops = globalThis.FAJTOperations;
const { cycleKey, durationFromFields } = ops;
const store = globalThis.FAJTStore;

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// Read-only view of the store; every change (local or from another device)
// lands here through subscribe and re-renders.
let state = store.get();
store.subscribe((next) => { state = next; render(); });
let calendarDate = new Date();
let toastTimer = null;
let modalLocked = false;
let modalDismissCallback = null;

const $ = (id) => document.getElementById(id);
const today = () => new Date();
const todayISO = () => localISO(today());
const isFinePointer = () => Boolean(window.matchMedia?.("(pointer: fine)")?.matches);

/**
 * Apply an operation result. On error, show the message in `errorId` (if
 * given) and return null; otherwise hand the new state to the store (which
 * saves, syncs and re-renders) and return the result for the toast.
 */
function commit(result, errorId) {
  if (result.error) { if (errorId) $(errorId).textContent = result.error; return null; }
  store.update(result.state); return result;
}
function cycleEntries(cycle) { return state.entries.filter((entry) => entryInCycle(entry, cycle)); }
function currentSettings(cycle) { return state.cycleSettings[cycleKey(cycle)] || null; }
function openingBalance(cycle) { return Number(state.openingBalances[cycleKey(cycle)] || 0); }
function totalWorked(cycle) { return totalWorkedMinutes(cycleEntries(cycle), openingBalance(cycle)); }
function todayEntry() { return state.entries.find((entry) => entry.date === todayISO()); }

function formatDate(date, options = {}) { return new Intl.DateTimeFormat("en-SG", options).format(date); }
function inputDateLabel(iso) { return formatDate(parseISO(iso), { weekday: "long", day: "numeric", month: "long", year: "numeric" }); }
function isWeekend(date) { return date.getDay() === 0 || date.getDay() === 6; }

function showToast(message) {
  const el = $("toast");
  clearTimeout(toastTimer);
  el.textContent = message;
  el.classList.add("is-visible");
  toastTimer = setTimeout(() => el.classList.remove("is-visible"), 2400);
}

/* ---------------------------------------------------------------- theming */
// Colour schemes. The actual colours live in styles.css under
// :root[data-theme="id"]; "system" follows prefers-color-scheme (Seiheki light
// / Fukamidori dark). Theme choice is stored per-device in localStorage so
// phone and Mac can differ. Keep ids + status-bar colours synced with index.html.
const THEME_KEY = "fajt-theme-v1";
const DEFAULT_THEME = "system";
const THEMES = [
  { id: "seiheki",    name: "Teal & Pine",        jp: "青碧", color: "#163f3b", dark: false, dots: ["#163f3b", "#2f915f", "#237a5c", "#eef2ec"] },
  { id: "nando",      name: "Forest & Teal",      jp: "納戸", color: "#173a2b", dark: false, dots: ["#173a2b", "#1c857e", "#226652", "#eef2eb"] },
  { id: "koke",       name: "Moss & Forest",      jp: "苔",   color: "#233820", dark: false, dots: ["#233820", "#56732d", "#387049", "#f1f0e5"] },
  { id: "seiji",      name: "Celadon",            jp: "青磁", color: "#2b504b", dark: false, dots: ["#2b504b", "#33816c", "#2f7a66", "#eef4ef"] },
  { id: "fukamidori", name: "Deep Forest (dark)", jp: "深緑", color: "#101a15", dark: true,  dots: ["#101a15", "#57c08c", "#3f9e73", "#1b2c22"] },
  { id: "original",   name: "Teal & Coral",       jp: "現行", color: "#102a27", dark: false, dots: ["#102a27", "#d95731", "#23765c", "#f4f5ef"] },
];
const darkMedia = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function loadThemeId() {
  try {
    const id = localStorage.getItem(THEME_KEY);
    if (id === "system" || THEMES.some((t) => t.id === id)) return id;
  } catch {}
  return DEFAULT_THEME;
}

function applyTheme(id) {
  const resolvedId = id === "system" || THEMES.some((t) => t.id === id) ? id : DEFAULT_THEME;
  document.documentElement.setAttribute("data-theme", resolvedId);

  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  const scheme = resolvedId === "system" ? "light dark" : resolvedId === "fukamidori" ? "dark" : "light";
  if (schemeMeta) schemeMeta.setAttribute("content", scheme);

  const darkOS = Boolean(darkMedia?.matches);
  const theme = resolvedId === "system"
    ? THEMES.find((t) => t.id === (darkOS ? "fukamidori" : "seiheki"))
    : THEMES.find((t) => t.id === resolvedId);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta && theme) themeMeta.setAttribute("content", theme.color);

  const systemSub = $("systemThemeSub");
  if (systemSub) systemSub.textContent = `Currently ${darkOS ? "dark" : "light"} · 自動`;
}

function setTheme(id) {
  try {
    if (id === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, id);
  } catch {}
  applyTheme(id);
}

darkMedia?.addEventListener("change", () => {
  if (loadThemeId() === "system") applyTheme("system");
});

window.addEventListener("storage", (event) => {
  if (event.key === THEME_KEY) applyTheme(loadThemeId());
});

function appearanceHTML() {
  const current = loadThemeId();
  const darkOS = Boolean(darkMedia?.matches);
  const systemSwatch = `
    <button type="button" class="theme-swatch theme-swatch-wide${current === "system" ? " selected" : ""}" data-theme-id="system" aria-pressed="${current === "system"}">
      <span>
        <span class="theme-name">System</span>
        <span id="systemThemeSub" class="theme-jp" style="display:block;margin-top:2px;">Currently ${darkOS ? "dark" : "light"} · 自動</span>
      </span>
      <span class="theme-dots" aria-hidden="true">
        <i style="background:#eef2ec"></i><i style="background:#2f915f"></i><i style="background:#101a15"></i><i style="background:#57c08c"></i>
      </span>
    </button>`;
  const swatches = THEMES.map((t) =>
    `<button type="button" class="theme-swatch${t.id === current ? " selected" : ""}" data-theme-id="${t.id}" aria-pressed="${t.id === current}">
       <span class="theme-dots" aria-hidden="true">${t.dots.map((c) => `<i style="background:${c}"></i>`).join("")}</span>
       <span class="theme-name">${t.name}</span>
       <span class="theme-jp">${t.jp}</span>
     </button>`).join("");
  return `<div class="settings-zone"><h3 class="zone-title">Appearance</h3><p class="zone-note">Choose a colour scheme. It applies right away and is saved on this device only.</p><div class="theme-grid">${systemSwatch}${swatches}</div></div>`;
}

function wireAppearance() {
  document.querySelectorAll(".theme-swatch").forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.themeId;
      setTheme(id);
      document.querySelectorAll(".theme-swatch").forEach((b) => {
        const active = b.dataset.themeId === id;
        b.classList.toggle("selected", active);
        b.setAttribute("aria-pressed", String(active));
      });
      const label = id === "system" ? "System theme" : (THEMES.find((t) => t.id === id)?.name || "Theme");
      showToast(`${label} applied`);
    };
  });
}
applyTheme(loadThemeId());

/* ---------------------------------------------------------------- rendering */

function render() {
  const now = today();
  const cycle = cycleFor(now);
  const settings = currentSettings(cycle);
  const entry = todayEntry();
  const weekdays = weekdaysBetween(cycle.start, cycle.end);
  const target = weekdays * DAILY_TARGET_MINUTES;
  const worked = totalWorked(cycle);
  const difference = target - worked;
  const nonWorking = settings?.nonWorkingDays || [];
  // Today stays an "available day" until it is clocked OUT. A still-open
  // clock-in means hours are yet to be logged today, so it still counts.
  const remainingDays = availableDays(cycle, now, nonWorking, Boolean(entry?.clockOut));
  const average = difference > 0 && remainingDays > 0 ? Math.ceil(difference / remainingDays) : 0;

  const partOfDay = now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening";
  $("greeting").textContent = state.name ? `${partOfDay}, ${state.name}` : partOfDay;
  $("todayLabel").textContent = formatDate(now, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  $("todaySublabel").textContent = `Today, ${formatDate(now, { weekday: "short", day: "numeric", month: "short" })}`;

  $("cycleLabel").textContent = `${formatDate(cycle.start, { day: "numeric", month: "short" })} – ${formatDate(cycle.end, { day: "numeric", month: "short", year: "numeric" })}`;
  $("cycleDaysText").textContent = `${weekdays} payable ${weekdays === 1 ? "day" : "days"}`;
  $("payableMaximum").textContent = durationText(target);
  $("workedTotal").textContent = durationText(worked);
  $("remainingTitle").textContent = difference >= 0 ? "Hours left" : "Above target";
  $("remainingTotal").textContent = durationText(Math.abs(difference));
  $("averageNeeded").textContent = durationText(average);
  $("remainingDaysText").textContent = difference <= 0 ? "Target reached" : remainingDays ? `Across ${remainingDays} available ${remainingDays === 1 ? "day" : "days"}` : "No available days remain";

  const pct = target ? Math.min(100, Math.round((worked / target) * 100)) : 0;
  const bar = $("progressBar");
  bar.value = target ? Math.min(100, (worked / target) * 100) : 0;
  bar.setAttribute("aria-valuetext", `${durationText(worked)} of ${durationText(target)} (${pct}%)`);

  const weekend = isWeekend(now);
  $("weekendMessage").classList.toggle("hidden", !weekend);
  $("clockInButton").disabled = weekend || Boolean(entry);
  $("clockOutButton").disabled = !entry || Boolean(entry.clockOut);

  const editBtn = $("editClockInButton");
  if (!entry) {
    $("todayStatus").textContent = weekend ? "Non-working day" : "Ready to start?";
    $("todayDetails").classList.add("hidden");
    editBtn.classList.add("hidden");
    editBtn.onclick = null;
  } else {
    const openToday = !entry.clockOut;
    $("todayStatus").textContent = openToday ? "Currently clocked in" : `${durationText(entry.netMinutes)} worked`;
    $("todayDetails").classList.remove("hidden");
    $("todayDetails").innerHTML =
      stripCell("Clock in", timeText(entry.clockIn)) +
      stripCell(openToday ? "Target out" : "Clock out", timeText(entry.clockOut ?? entry.targetOut)) +
      stripCell(openToday ? "Target" : "Net worked", durationText(entry.netMinutes ?? entry.targetMinutes));
    editBtn.classList.toggle("hidden", !openToday);
    editBtn.onclick = openToday ? () => openEdit(entry.id) : null;
  }
  renderCalendar();
  renderEntries(cycle);
  // When sync is configured, the passcode/connect flow decides when to show
  // setup (after a chance to pull an existing cycle from the cloud). Only the
  // local-only build auto-opens setup here, otherwise it races over — and
  // buries — the passcode prompt on a fresh device.
  if (!settings && !globalThis.FAJTSync?.configured) setTimeout(() => openSetup(cycle), 80);
}

function stripCell(label, value) {
  return `<div class="strip-cell"><small>${label}</small><strong>${value}</strong></div>`;
}

function renderCalendar() {
  const year = calendarDate.getFullYear(), month = calendarDate.getMonth();
  $("monthLabel").textContent = formatDate(calendarDate, { month: "long", year: "numeric" });
  const first = new Date(year, month, 1), days = new Date(year, month + 1, 0).getDate();
  const offset = first.getDay(); // grid starts on Sunday
  const currentCycle = cycleFor(today());
  const nonWorking = currentSettings(currentCycle)?.nonWorkingDays || [];
  let html = "";
  for (let i = 0; i < offset; i++) html += `<span class="calendar-day empty" aria-hidden="true"></span>`;
  for (let day = 1; day <= days; day++) {
    const date = new Date(year, month, day), iso = localISO(date), entry = state.entries.find((e) => e.date === iso);
    const classes = ["calendar-day"];
    const statusParts = [];
    if (isWeekend(date)) { classes.push("weekend"); statusParts.push("weekend"); }
    if (iso === todayISO()) { classes.push("today"); statusParts.push("today"); }
    if (date > today()) classes.push("future");
    if (nonWorking.includes(date.getDay())) { classes.push("day-off"); statusParts.push("regular day off"); }
    if (entry?.clockOut) { classes.push("worked"); statusParts.push(`${durationText(entry.netMinutes)} worked`); }
    const disabled = isWeekend(date) || date > today();
    const ariaDate = formatDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const ariaLabel = statusParts.length ? `${ariaDate}, ${statusParts.join(", ")}` : ariaDate;
    html += `<button type="button" class="${classes.join(" ")}" data-date="${iso}" aria-label="${ariaLabel}" ${disabled ? "disabled" : ""}>${day}${entry?.clockOut ? `<small aria-hidden="true">${durationText(entry.netMinutes)}</small>` : ""}</button>`;
  }
  $("calendarGrid").innerHTML = html;
  $("calendarGrid").querySelectorAll("button[data-date]:not(:disabled)").forEach((btn) =>
    btn.addEventListener("click", () => openEntryForDate(btn.dataset.date))
  );
}

function renderEntries(cycle) {
  const balance = openingBalance(cycle), balanceRow = $("openingBalanceRow");
  balanceRow.classList.toggle("hidden", !balance);
  if (balance) {
    balanceRow.innerHTML = `<div class="entry-date"><span class="date-tile" aria-hidden="true">OB</span><div class="entry-meta"><span class="entry-title">Opening balance</span><span class="entry-sub">Hours entered during setup</span></div></div><span class="entry-hours">${durationText(balance)}</span>`;
  }
  const entries = cycleEntries(cycle).filter((e) => e.clockOut).sort((a, b) => b.date.localeCompare(a.date));
  $("entriesList").innerHTML = entries.length
    ? entries.map((entry) => {
        const d = parseISO(entry.date);
        const dateLabel = formatDate(d, { weekday: "long", day: "numeric", month: "short" });
        const sub = `${timeText(entry.clockIn)}–${timeText(entry.clockOut)}${entry.lunchMinutes ? ", 30m lunch" : ""}`;
        return `<button type="button" class="entry-row" data-id="${entry.id}"><span class="entry-date"><span class="date-tile" aria-hidden="true">${d.getDate()}</span><span class="entry-meta"><span class="entry-title"><span class="entry-title-text">${dateLabel}</span>${entry.isTest ? `<span class="test-badge">Test</span>` : ""}</span><span class="entry-sub">${sub}</span></span></span><span class="entry-hours">${durationText(entry.netMinutes)}</span></button>`;
      }).join("")
    : `<p class="empty-state">No confirmed hours yet. Clock in or add a past entry to begin.</p>`;
  $("entriesList").querySelectorAll("button[data-id]").forEach((row) =>
    row.addEventListener("click", () => openEdit(row.dataset.id))
  );
}

/* ------------------------------------------------------------------ modal */

const modalEl = $("modal");

function openModal(title, html, { locked = false, onDismiss = null } = {}) {
  modalLocked = locked;
  modalDismissCallback = onDismiss;
  $("modalTitle").textContent = title;
  $("modalBody").innerHTML = html;
  $("closeModal").classList.toggle("hidden", locked);
  modalEl.setAttribute("closedby", locked ? "none" : "any");
  $("modalBody").scrollTop = 0;
  if (!modalEl.open) modalEl.showModal();
}

function closeModal({ invokeDismiss = false } = {}) {
  const cb = invokeDismiss ? modalDismissCallback : null;
  modalDismissCallback = null;
  modalLocked = false;
  if (modalEl.open) modalEl.close();
  if (cb) cb();
}

modalEl.addEventListener("cancel", (event) => {
  if (modalLocked) {
    event.preventDefault();
    return;
  }
  const cb = modalDismissCallback;
  modalDismissCallback = null;
  if (cb) setTimeout(cb, 0);
});

// Fallback for browsers without <dialog closedby="any"> (e.g. Safari)
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const outside = (e) => {
    const r = modalEl.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  modalEl.addEventListener("pointerdown", (e) => { pressedOutside = !modalLocked && outside(e); });
  modalEl.addEventListener("pointerup", (e) => {
    if (pressedOutside && !modalLocked && outside(e)) closeModal({ invokeDismiss: true });
    pressedOutside = false;
  });
}

function maybeFocusDesktop(el) {
  if (el && isFinePointer()) el.focus();
}

/* --------------------------------------------------------------- workflows */

function maybeOpenSetup() {
  const cyc = cycleFor(today());
  if (!currentSettings(cyc)) { openSetup(cyc); return; }
  // Already set up but no name yet (e.g. an install from before names existed):
  // ask once so the greeting is personal.
  if (!state.name) openNamePrompt();
}

function openNamePrompt() {
  openModal("What should we call you?",
    `<form id="nameForm" novalidate>
       <div class="summary-box"><p class="muted" style="margin:0;">Your name personalises the greeting. It syncs to your other devices and stays private to your password.</p></div>
       <label class="field"><span>Your name</span><input id="nameInput" name="displayName" type="text" placeholder="e.g. Darren…" value="${(state.name || "").replace(/"/g, "&quot;")}" autocomplete="given-name" maxlength="30"></label>
       <button id="saveName" type="submit" class="button button-primary full-width">Save name</button>
     </form>`);
  const input = $("nameInput");
  maybeFocusDesktop(input);
  $("nameForm").onsubmit = (e) => {
    e.preventDefault();
    commit(ops.setName(state, { name: input.value }));
    closeModal();
    if (state.name) showToast(`Hi, ${state.name}`);
  };
}

function openSetup(cycle) {
  openModal("Set up this pay cycle", `
    <form id="setupForm" novalidate>
      <p class="zone-note" style="margin-top:0;">Saved on this device first. Export or back up your hours anytime in Settings.</p>
      <label class="field"><span>Your name</span><input id="setupName" name="displayName" type="text" placeholder="e.g. Darren…" value="${(state.name || "").replace(/"/g, "&quot;")}" autocomplete="given-name" maxlength="30"></label>
      <fieldset class="fieldset-clean">
        <legend class="fieldset-legend">Regular non-working days</legend>
        <div class="check-grid">${[1, 2, 3, 4, 5].map((d) => `<label class="check-option"><input type="checkbox" name="offDay" value="${d}">${dayNames[d]}</label>`).join("")}</div>
        <p class="field-hint">Choose any weekdays you do not work. This adjusts your daily average without changing the cycle maximum.</p>
      </fieldset>
      <div class="summary-box">
        <strong>Already worked this cycle?</strong>
        <p class="muted">Enter an optional opening balance. You can add past entries afterward.</p>
        <div class="split-fields">
          <label class="field"><span>Hours</span><input id="openingHours" name="openingHours" type="number" min="0" value="0" inputmode="numeric" autocomplete="off"></label>
          <label class="field"><span>Minutes</span><input id="openingMinutes" name="openingMinutes" type="number" min="0" max="59" value="0" inputmode="numeric" autocomplete="off"></label>
        </div>
      </div>
      <p id="setupError" class="error-text" role="alert"></p>
      <button id="saveSetup" type="submit" class="button button-primary full-width">Start pay cycle</button>
    </form>`, { locked: true });
  $("setupForm").onsubmit = (e) => {
    e.preventDefault();
    const nonWorkingDays = [...document.querySelectorAll("input[name=offDay]:checked")].map((el) => Number(el.value));
    if (!commit(ops.saveCycleSettings(state, {
      cycle,
      name: $("setupName").value,
      nonWorkingDays,
      openingHours: $("openingHours").value,
      openingMinutes: $("openingMinutes").value,
    }), "setupError")) return;
    closeModal();
    showToast("Pay cycle started");
  };
}

function timeField(id, name, label, value = "", placeholder = "e.g. 0715…") {
  return `<label class="field"><span>${label}</span><input id="${id}" name="${name}" type="text" inputmode="numeric" spellcheck="false" placeholder="${placeholder}" value="${value}" autocomplete="off"></label>`;
}

function openClockIn() {
  openModal("Clock in", `
    <form id="clockInForm" novalidate>
      ${timeField("clockInTime", "clockInTime", "Clock-in time", "", "e.g. 0715…")}
      <div class="split-fields">
        <label class="field"><span>Target hours</span><input id="targetHours" name="targetHours" type="number" min="0" value="6" inputmode="numeric" autocomplete="off"></label>
        <label class="field"><span>Target minutes</span><input id="targetMinutes" name="targetMinutes" type="number" min="0" max="59" value="30" inputmode="numeric" autocomplete="off"></label>
      </div>
      <div id="clockInPreview" class="summary-box hidden"></div>
      <p id="clockInError" class="error-text" role="alert"></p>
      <button id="confirmClockIn" type="submit" class="button button-primary full-width">Clock in</button>
    </form>`);
  maybeFocusDesktop($("clockInTime"));
  const preview = () => {
    const start = parseTime($("clockInTime").value);
    const target = Number($("targetHours").value || 0) * 60 + Number($("targetMinutes").value || 0);
    const box = $("clockInPreview"), targetOut = targetClockOut(start, target);
    if (targetOut === null) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    box.innerHTML = `<div class="summary-line"><span>Target clock-out</span><strong>${timeText(targetOut)}</strong></div><div class="summary-line"><span>Net target</span><strong>${durationText(target)}</strong></div>`;
  };
  ["clockInTime", "targetHours", "targetMinutes"].forEach((id) => $(id).addEventListener("input", preview));
  $("clockInForm").onsubmit = (e) => {
    e.preventDefault();
    const done = commit(ops.clockIn(state, {
      date: todayISO(),
      clockIn: $("clockInTime").value,
      targetMinutes: durationFromFields($("targetHours").value, $("targetMinutes").value),
    }), "clockInError");
    if (done) { closeModal(); showToast(`Clocked in. Target out ${timeText(done.entry.targetOut)}`); }
  };
}

function openClockOut() {
  const entry = todayEntry(); if (!entry) return;
  openModal("Clock out", `
    <form id="clockOutForm" novalidate>
      ${timeField("clockOutTime", "clockOutTime", "Clock-out time", "", "e.g. 1530…")}
      <div id="clockOutPreview" class="summary-box highlight hidden"></div>
      <p id="clockOutError" class="error-text" role="alert"></p>
      <button id="confirmClockOut" type="submit" class="button button-primary full-width" disabled>Review hours</button>
    </form>`);
  maybeFocusDesktop($("clockOutTime"));
  let result = null;
  $("clockOutTime").addEventListener("input", () => {
    const end = parseTime($("clockOutTime").value);
    result = workMinutes(entry.clockIn, end);
    const box = $("clockOutPreview");
    if (!result) {
      box.classList.add("hidden");
      $("confirmClockOut").disabled = true;
      return;
    }
    box.classList.remove("hidden");
    $("confirmClockOut").disabled = false;
    box.innerHTML = `<div class="summary-line"><span>Total elapsed</span><strong>${durationText(result.elapsed)}</strong></div><div class="summary-line"><span>Lunch deduction</span><strong>${result.lunch ? "− 0h 30m" : "None"}</strong></div><div class="summary-line"><span>Net hours worked</span><strong>${durationText(result.net)}</strong></div>`;
  });
  $("clockOutForm").onsubmit = (e) => {
    e.preventDefault();
    if (!result) return;
    const end = parseTime($("clockOutTime").value);
    openConfirmClockOut(entry, end, result);
  };
}

function openConfirmClockOut(entry, end, result) {
  openModal("Confirm hours", `
    <p class="muted" style="margin-top:0;">Check these details before saving. You can edit this entry later if needed.</p>
    <div class="summary-box highlight">
      <div class="summary-line"><span>Clock in</span><strong>${timeText(entry.clockIn)}</strong></div>
      <div class="summary-line"><span>Clock out</span><strong>${timeText(end)}</strong></div>
      <div class="summary-line"><span>Lunch</span><strong>${result.lunch ? "30 minutes" : "No deduction"}</strong></div>
      <div class="summary-line"><span>Net worked</span><strong>${durationText(result.net)}</strong></div>
    </div>
    <div class="modal-actions">
      <button id="backToClockOut" type="button" class="button button-secondary">Go back</button>
      <button id="lockClockOut" type="button" class="button button-primary">Save hours</button>
    </div>`);
  $("backToClockOut").onclick = openClockOut;
  $("lockClockOut").onclick = () => {
    const done = commit(ops.clockOut(state, { id: entry.id, clockOut: end }));
    if (done) { closeModal(); showToast(`${durationText(done.entry.netMinutes)} saved`); }
  };
}

function openEntryForDate(date) {
  const found = state.entries.find((e) => e.date === date);
  if (found) return openEdit(found.id);
  if (date === todayISO()) return openClockIn();
  openManualEntry(date);
}

function openManualEntry(date) {
  openModal(inputDateLabel(date), `
    <form id="manualForm" novalidate>
      ${timeField("manualIn", "manualIn", "Clock-in time", "", "e.g. 0730…")}
      ${timeField("manualOut", "manualOut", "Clock-out time", "", "e.g. 1500…")}
      <div id="manualPreview" class="summary-box hidden"></div>
      <p id="manualError" class="error-text" role="alert"></p>
      <button id="saveManual" type="submit" class="button button-primary full-width">Save entry</button>
    </form>`);
  maybeFocusDesktop($("manualIn"));
  const preview = () => {
    const result = workMinutes($("manualIn").value, $("manualOut").value), box = $("manualPreview");
    if (!result) { box.classList.add("hidden"); return null; }
    box.classList.remove("hidden");
    box.innerHTML = `<div class="summary-line"><span>Lunch deduction</span><strong>${result.lunch ? "30 minutes" : "None"}</strong></div><div class="summary-line"><span>Net worked</span><strong>${durationText(result.net)}</strong></div>`;
    return result;
  };
  ["manualIn", "manualOut"].forEach((id) => $(id).addEventListener("input", preview));
  $("manualForm").onsubmit = (e) => {
    e.preventDefault();
    if (commit(ops.addEntry(state, { date, clockIn: $("manualIn").value, clockOut: $("manualOut").value, today: today() }), "manualError")) {
      closeModal();
      showToast("Entry saved");
    }
  };
}

function openDeleteConfirmation(entry) {
  openModal("Delete this entry?", `
    <div class="reset-warning">
      <strong>${inputDateLabel(entry.date)}</strong>
      <p>${entry.clockOut != null ? `${timeText(entry.clockIn)}–${timeText(entry.clockOut)} (${durationText(entry.netMinutes)})` : `Clocked in at ${timeText(entry.clockIn)}`} will be removed from this pay cycle.</p>
    </div>
    <div class="modal-actions">
      <button id="cancelDeleteEntry" type="button" class="button button-secondary" autofocus>Cancel</button>
      <button id="confirmDeleteEntry" type="button" class="button button-danger">Delete entry</button>
    </div>`);
  $("cancelDeleteEntry").onclick = () => openEdit(entry.id);
  $("confirmDeleteEntry").onclick = () => {
    commit(ops.deleteEntry(state, { id: entry.id }));
    closeModal();
    showToast("Entry deleted");
  };
}

function openEdit(id) {
  const entry = state.entries.find((e) => e.id === id); if (!entry) return;
  if (entry.clockOut == null) return openEditOpen(entry);
  openModal(inputDateLabel(entry.date), `
    <form id="editForm" novalidate>
      ${timeField("editIn", "editIn", "Clock-in time", timeText(entry.clockIn))}
      ${timeField("editOut", "editOut", "Clock-out time", timeText(entry.clockOut))}
      <div id="editPreview" class="summary-box"></div>
      <p id="editError" class="error-text" role="alert"></p>
      <div class="modal-actions">
        <button id="deleteEntry" type="button" class="button button-danger">Delete</button>
        <button id="saveEdit" type="submit" class="button button-primary">Save changes</button>
      </div>
    </form>`);
  const preview = () => {
    const result = workMinutes($("editIn").value, $("editOut").value), box = $("editPreview");
    box.innerHTML = result
      ? `<div class="summary-line"><span>Lunch deduction</span><strong>${result.lunch ? "30 minutes" : "None"}</strong></div><div class="summary-line"><span>Net worked</span><strong>${durationText(result.net)}</strong></div>`
      : `<span>Enter a valid clock-in and clock-out time.</span>`;
    return result;
  };
  preview();
  ["editIn", "editOut"].forEach((x) => $(x).addEventListener("input", preview));
  $("editForm").onsubmit = (e) => {
    e.preventDefault();
    if (commit(ops.editEntry(state, { id, clockIn: $("editIn").value, clockOut: $("editOut").value }), "editError")) {
      closeModal();
      showToast("Changes saved");
    }
  };
  $("deleteEntry").onclick = () => openDeleteConfirmation(entry);
}

function openEditOpen(entry) {
  openModal(inputDateLabel(entry.date), `
    <form id="editOpenForm" novalidate>
      ${timeField("editInOpen", "editInOpen", "Clock-in time", timeText(entry.clockIn))}
      <div class="split-fields">
        <label class="field"><span>Target hours</span><input id="editTargetHours" name="editTargetHours" type="number" min="0" value="${Math.floor((entry.targetMinutes || 0) / 60)}" inputmode="numeric" autocomplete="off"></label>
        <label class="field"><span>Target minutes</span><input id="editTargetMinutes" name="editTargetMinutes" type="number" min="0" max="59" value="${(entry.targetMinutes || 0) % 60}" inputmode="numeric" autocomplete="off"></label>
      </div>
      <div id="editOpenPreview" class="summary-box hidden"></div>
      <p id="editOpenError" class="error-text" role="alert"></p>
      <div class="modal-actions">
        <button id="deleteEntryOpen" type="button" class="button button-danger">Delete</button>
        <button id="saveEditOpen" type="submit" class="button button-primary">Save changes</button>
      </div>
    </form>`);
  const preview = () => {
    const start = parseTime($("editInOpen").value);
    const target = Number($("editTargetHours").value || 0) * 60 + Number($("editTargetMinutes").value || 0);
    const box = $("editOpenPreview"), targetOut = targetClockOut(start, target);
    if (targetOut === null) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    box.innerHTML = `<div class="summary-line"><span>Target clock-out</span><strong>${timeText(targetOut)}</strong></div><div class="summary-line"><span>Net target</span><strong>${durationText(target)}</strong></div>`;
  };
  ["editInOpen", "editTargetHours", "editTargetMinutes"].forEach((id) => $(id).addEventListener("input", preview));
  preview();
  $("editOpenForm").onsubmit = (e) => {
    e.preventDefault();
    if (commit(ops.editOpenEntry(state, {
      id: entry.id,
      clockIn: $("editInOpen").value,
      targetMinutes: durationFromFields($("editTargetHours").value, $("editTargetMinutes").value),
    }), "editOpenError")) {
      closeModal();
      showToast("Clock-in updated");
    }
  };
  $("deleteEntryOpen").onclick = () => openDeleteConfirmation(entry);
}

function openSettings() {
  const cycle = cycleFor(today()), settings = currentSettings(cycle) || { nonWorkingDays: [] }, balance = openingBalance(cycle);
  const sync = globalThis.FAJTSync;
  const cloudSignedIn = sync?.mode === "cloudflare" && Boolean(sync.user);
  const cycleSpan = `${formatDate(cycle.start, { day: "numeric", month: "short" })} – ${formatDate(cycle.end, { day: "numeric", month: "short" })}`;
  const clearAllDesc = cloudSignedIn || sync?.connected
    ? "Delete every saved pay cycle on this device and in cloud sync"
    : "Delete every saved pay cycle on this device";
  const deleteCloudRow = cloudSignedIn
    ? `<button id="deleteCloudAccount" type="button" class="settings-row settings-row-danger"><span class="settings-row-text"><strong>Delete cloud account</strong><small>Erase your Google sync account and cloud copy (keeps hours on this device)</small></span><span class="row-chevron" aria-hidden="true">›</span></button>`
    : "";

  openModal("Settings", `
    ${syncSettingsHTML()}
    <div class="settings-zone">
      <h3 class="zone-title">Pay cycle and name</h3>
      <form id="settingsForm" novalidate>
        <label class="field"><span>Your name</span><input id="settingsName" name="displayName" type="text" placeholder="e.g. Darren…" value="${(state.name || "").replace(/"/g, "&quot;")}" autocomplete="given-name" maxlength="30"></label>
        <fieldset class="fieldset-clean">
          <legend class="fieldset-legend">Regular non-working days</legend>
          <div class="check-grid">${[1, 2, 3, 4, 5].map((d) => `<label class="check-option"><input type="checkbox" name="settingsOff" value="${d}" ${settings.nonWorkingDays.includes(d) ? "checked" : ""}>${dayNames[d]}</label>`).join("")}</div>
        </fieldset>
        <div class="split-fields">
          <label class="field"><span>Opening hours</span><input id="settingsHours" name="openingHours" type="number" min="0" value="${Math.floor(balance / 60)}" inputmode="numeric" autocomplete="off"></label>
          <label class="field"><span>Opening minutes</span><input id="settingsMinutes" name="openingMinutes" type="number" min="0" max="59" value="${balance % 60}" inputmode="numeric" autocomplete="off"></label>
        </div>
        <p id="settingsError" class="error-text" role="alert"></p>
        <button id="saveSettings" type="submit" class="button button-primary full-width">Save settings</button>
      </form>
    </div>
    ${appearanceHTML()}
    ${dataBackupHTML()}
    <div class="settings-zone">
      <h3 class="zone-title">Clear or delete data</h3>
      <div class="settings-group settings-group-danger">
        <button id="resetCycle" type="button" class="settings-row settings-row-danger"><span class="settings-row-text"><strong>Clear current pay cycle</strong><small>Remove hours and setup for ${cycleSpan} only</small></span><span class="row-chevron" aria-hidden="true">›</span></button>
        <button id="resetAll" type="button" class="settings-row settings-row-danger"><span class="settings-row-text"><strong>Clear all saved hours</strong><small>${clearAllDesc}</small></span><span class="row-chevron" aria-hidden="true">›</span></button>
        ${deleteCloudRow}
      </div>
    </div>
    <details class="settings-disclosure">
      <summary class="settings-disclosure-summary">Sample test data</summary>
      <div class="settings-disclosure-body">
        <div class="settings-group">
          <button id="loadSampleData" type="button" class="settings-row settings-row-accent"><span class="settings-row-text"><strong>Load sample test data</strong><small>Add example workdays across this cycle</small></span><span class="row-chevron" aria-hidden="true">›</span></button>
        </div>
        <p class="zone-note zone-note-below">Sample entries are marked “Test” and may include future dates. Clear the current cycle when finished.</p>
      </div>
    </details>`);
  $("settingsForm").onsubmit = (e) => {
    e.preventDefault();
    const nonWorkingDays = [...document.querySelectorAll("input[name=settingsOff]:checked")].map((el) => Number(el.value));
    if (commit(ops.saveCycleSettings(state, {
      cycle,
      name: $("settingsName").value,
      nonWorkingDays,
      openingHours: $("settingsHours").value,
      openingMinutes: $("settingsMinutes").value,
    }), "settingsError")) {
      closeModal();
      showToast("Settings saved");
    }
  };
  $("resetCycle").onclick = () => openResetConfirmation("cycle", cycle);
  $("resetAll").onclick = () => openResetConfirmation("all", cycle);
  $("loadSampleData").onclick = () => openSampleDataConfirmation(cycle);
  $("openPrivacyInfo").onclick = openPrivacyModal;
  wireAppearance();
  wireDataBackup(cycle);
  wireSyncSettings();
}

/* -------------------------------------------------------- export & backup */

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dataBackupHTML() {
  return `
    <div class="settings-zone">
      <h3 class="zone-title">Data, backup and privacy</h3>
      <div class="settings-group">
        <button id="exportCycleCsv" type="button" class="settings-row"><span class="settings-row-text"><strong>Export this cycle (CSV)</strong><small>Spreadsheet summary for the current pay cycle</small></span><span class="row-action-icon" aria-hidden="true">↓</span></button>
        <button id="exportAllCsv" type="button" class="settings-row"><span class="settings-row-text"><strong>Export all hours (CSV)</strong><small>Every saved pay cycle in one spreadsheet</small></span><span class="row-action-icon" aria-hidden="true">↓</span></button>
        <button id="downloadBackup" type="button" class="settings-row"><span class="settings-row-text"><strong>Download backup (JSON)</strong><small>Full copy you can restore on any device</small></span><span class="row-action-icon" aria-hidden="true">↓</span></button>
        <button id="restoreBackupBtn" type="button" class="settings-row"><span class="settings-row-text"><strong>Restore from backup</strong><small>Import hours from a saved FAJT backup file</small></span><span class="row-chevron" aria-hidden="true">›</span></button>
        <button id="openPrivacyInfo" type="button" class="settings-row"><span class="settings-row-text"><strong>How your data is stored</strong><small>Local storage, backups, and cloud sync</small></span><span class="row-chevron" aria-hidden="true">›</span></button>
      </div>
    </div>`;
}

function wireDataBackup(cycle) {
  $("exportCycleCsv").onclick = () => {
    const result = ops.exportCSV(state, { cycle });
    if (result.rowCount === 0) { showToast("No hours recorded in this cycle yet"); return; }
    downloadTextFile(`fajt-hours-${cycleKey(cycle)}.csv`, result.csv, "text/csv;charset=utf-8");
    showToast("Cycle CSV downloaded");
  };
  $("exportAllCsv").onclick = () => {
    const result = ops.exportCSV(state);
    if (result.rowCount === 0) { showToast("No hours recorded yet"); return; }
    downloadTextFile(`fajt-hours-all-${todayISO()}.csv`, result.csv, "text/csv;charset=utf-8");
    showToast("All hours CSV downloaded");
  };
  $("downloadBackup").onclick = () => {
    const backup = ops.exportBackup(state);
    downloadTextFile(`fajt-hours-backup-${todayISO()}.json`, JSON.stringify(backup, null, 2), "application/json;charset=utf-8");
    showToast("Backup downloaded");
  };
  $("restoreBackupBtn").onclick = openRestoreModal;
}

function openRestoreModal() {
  let parsedData = null;
  openModal("Restore from backup", `
    <form id="restoreForm" novalidate>
      <label class="field">
        <span>Backup file (JSON)</span>
        <input id="backupFileInput" name="backupFile" type="file" accept="application/json,.json">
      </label>
      <div id="restorePreview" class="summary-box hidden"></div>
      <fieldset class="fieldset-clean">
        <legend class="fieldset-legend">How should records be restored?</legend>
        <div class="radio-stack">
          <label class="radio-option">
            <input type="radio" name="restoreMode" value="merge" checked>
            <span><strong>Merge with current data</strong><small>Keep existing days on this device and add missing dates from the backup.</small></span>
          </label>
          <label class="radio-option">
            <input type="radio" name="restoreMode" value="replace">
            <span><strong>Replace current data</strong><small>Overwrite all hours and cycle settings on this device with the backup file.</small></span>
          </label>
        </div>
      </fieldset>
      <p id="restoreError" class="error-text" role="alert"></p>
      <div class="modal-actions">
        <button id="cancelRestore" type="button" class="button button-secondary">Cancel</button>
        <button id="confirmRestore" type="submit" class="button button-primary" disabled>Restore backup</button>
      </div>
    </form>`);

  const fileInput = $("backupFileInput");
  const previewBox = $("restorePreview");
  const errorEl = $("restoreError");
  const submitBtn = $("confirmRestore");

  const updateSubmitTone = () => {
    const mode = document.querySelector("input[name=restoreMode]:checked")?.value || "merge";
    submitBtn.classList.toggle("button-danger", mode === "replace");
    submitBtn.classList.toggle("button-primary", mode !== "replace");
    submitBtn.textContent = mode === "replace" ? "Replace and restore" : "Restore backup";
  };
  document.querySelectorAll("input[name=restoreMode]").forEach((radio) =>
    radio.addEventListener("change", updateSubmitTone)
  );

  fileInput.addEventListener("change", async () => {
    parsedData = null;
    errorEl.textContent = "";
    previewBox.classList.add("hidden");
    submitBtn.disabled = true;

    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = ops.parseBackup(text);
      if (parsed.error) {
        errorEl.textContent = parsed.error;
        return;
      }
      parsedData = parsed.data;
      const s = parsed.summary;
      const exported = s.exportedAt && !Number.isNaN(Date.parse(s.exportedAt))
        ? formatDate(new Date(s.exportedAt), { day: "numeric", month: "short", year: "numeric" })
        : null;
      previewBox.innerHTML =
        `<div class="summary-line"><span>Work entries</span><strong>${s.entryCount}</strong></div>` +
        `<div class="summary-line"><span>Pay cycles</span><strong>${s.cycleCount}</strong></div>` +
        (s.name ? `<div class="summary-line"><span>Name</span><strong>${s.name.replace(/</g, "&lt;")}</strong></div>` : "") +
        (exported ? `<div class="summary-line"><span>Saved on</span><strong>${exported}</strong></div>` : "");
      previewBox.classList.remove("hidden");
      submitBtn.disabled = false;
    } catch {
      errorEl.textContent = "Could not read that file. Choose a saved FAJT JSON backup.";
    }
  });

  $("cancelRestore").onclick = openSettings;
  $("restoreForm").onsubmit = (e) => {
    e.preventDefault();
    if (!parsedData) return;
    const mode = document.querySelector("input[name=restoreMode]:checked")?.value || "merge";
    const result = ops.restoreBackup(state, parsedData, { mode });
    store.update(result.state);
    closeModal();
    if (mode === "replace") {
      showToast(`Backup restored (${result.added} ${result.added === 1 ? "entry" : "entries"})`);
    } else {
      showToast(result.added ? `Backup restored: ${result.added} ${result.added === 1 ? "entry" : "entries"} added` : "Backup restored: all dates already up to date");
    }
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function openPrivacyModal() {
  const sync = globalThis.FAJTSync;
  let syncLine;
  if (sync?.mode === "cloudflare" && sync.user) {
    syncLine = `Signed in with Google (${escapeHtml(sync.user.email)}). Your records sync to a private, per-user Cloudflare D1 database with automatic 7-day backups. Only your account can access your records.`;
  } else if (sync?.mode === "cloudflare") {
    syncLine = "Cloud sync is off. Nothing leaves this device unless you sign in with Google in Settings.";
  } else if (sync?.connected) {
    syncLine = "Cloud sync is currently on using legacy shared-passcode sync. Private per-user Google Sign-In on Cloudflare is available on the Cloudflare deployment.";
  } else {
    syncLine = "Cloud sync is off. Nothing leaves this device unless you turn sync on in Settings.";
  }
  const deleteLine = sync?.mode === "cloudflare" && sync.user
    ? "Under Clear or delete data in Settings, you can clear a single cycle, clear all saved hours, or delete your cloud account while keeping your local copy on this device."
    : "Under Clear or delete data in Settings, you can clear the current pay cycle or clear all saved hours on this device at any time.";

  openModal("How your data is stored", `
    <div class="info-list">
      <div class="info-item">
        <strong>Stored on this device first</strong>
        <p>Your work entries, pay-cycle settings, and name are saved in this browser’s local storage so the app works offline and opens instantly.</p>
      </div>
      <div class="info-item">
        <strong>You own your records</strong>
        <p>Download a CSV spreadsheet for claims or a full JSON backup anytime in Settings. Backup files never include device sync credentials.</p>
      </div>
      <div class="info-item">
        <strong>Cloud sync status</strong>
        <p>${syncLine}</p>
      </div>
      <div class="info-item">
        <strong>Deleting your data</strong>
        <p>${deleteLine}</p>
      </div>
    </div>
    <div class="modal-actions">
      <button id="backFromPrivacy" type="button" class="button button-primary full-width">Back to Settings</button>
    </div>`);
  $("backFromPrivacy").onclick = openSettings;
}

/* ------------------------------------------------------------------ sync UI */

const SYNC_LABELS = {
  local:   { text: "Not syncing",         tone: "idle"  },
  offline: { text: "Offline, will sync",  tone: "warn"  },
  syncing: { text: "Syncing…",            tone: "busy"  },
  synced:  { text: "Synced",              tone: "ok"    },
  error:   { text: "Sync problem",        tone: "error" },
};

const GOOGLE_G_SVG = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.96 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A8.99 8.99 0 0 0 9 0 9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z"/></svg>`;

function syncSettingsHTML() {
  const sync = globalThis.FAJTSync;
  if (!sync?.configured) {
    return `
      <div class="settings-zone">
        <h3 class="zone-title">Account and cloud sync</h3>
        <div class="settings-group settings-group-padded">
          <p class="zone-note">Cloud sync is off on this copy. Export or restore JSON backups below to move hours between devices.</p>
        </div>
      </div>`;
  }

  if (sync.mode === "cloudflare") {
    if (!sync.user) {
      return `
        <div class="settings-zone">
          <h3 class="zone-title">Account and cloud sync</h3>
          <div class="settings-group settings-group-padded">
            <p class="zone-note">Sign in with Google to sync your hours privately between phone and Mac. Only your account can access your records.</p>
            <button id="googleSignIn" type="button" class="google-button">${GOOGLE_G_SVG}<span>Sign in with Google</span></button>
          </div>
        </div>`;
    }
    const label = SYNC_LABELS[sync.status] || SYNC_LABELS.local;
    const statusText = `${label.text}${sync.statusDetail ? ` (${escapeHtml(sync.statusDetail)})` : ""}`;
    const legacyRow = sync.legacyConfigured
      ? `<button id="importLegacyBtn" type="button" class="settings-row"><span class="settings-row-text"><strong>Import from old passcode sync</strong><small>Copy hours from a previous passcode room into your Google account</small></span><span class="row-chevron" aria-hidden="true">›</span></button>`
      : "";
    return `
      <div class="settings-zone">
        <h3 class="zone-title">Account and cloud sync</h3>
        <div class="settings-group">
          <div class="account-header">
            <div class="account-meta">
              <strong>${escapeHtml(sync.user.email)}</strong>
              <small>Status: ${statusText}</small>
            </div>
            <button id="cloudSignOut" type="button" class="button-chip">Sign out</button>
          </div>
          <button id="syncNow" type="button" class="settings-row"><span class="settings-row-text"><strong>Sync now</strong><small>Pull the latest records from your other devices</small></span><span class="row-action-icon" aria-hidden="true">↻</span></button>
          ${legacyRow}
        </div>
      </div>`;
  }

  // Legacy Supabase passcode fallback (static hosts without Cloudflare Worker)
  if (!sync.connected) {
    return `
      <div class="settings-zone">
        <h3 class="zone-title">Account and cloud sync</h3>
        <div class="settings-group">
          <button id="syncConnect" type="button" class="settings-row"><span class="settings-row-text"><strong>Turn on device sync</strong><small>Share your hours between phone and Mac</small></span><span class="row-chevron" aria-hidden="true">›</span></button>
        </div>
      </div>`;
  }
  const label = SYNC_LABELS[sync.status] || SYNC_LABELS.local;
  const statusText = `${label.text}${sync.statusDetail ? ` (${escapeHtml(sync.statusDetail)})` : ""}`;
  return `
    <div class="settings-zone">
      <h3 class="zone-title">Account and cloud sync</h3>
      <div class="settings-group">
        <div class="account-header">
          <div class="account-meta">
            <strong>Legacy passcode sync</strong>
            <small>Status: ${statusText}</small>
          </div>
          <button id="syncForget" type="button" class="button-chip">Turn off</button>
        </div>
        <button id="syncNow" type="button" class="settings-row"><span class="settings-row-text"><strong>Sync now</strong><small>Pull the latest records from your other devices</small></span><span class="row-action-icon" aria-hidden="true">↻</span></button>
      </div>
    </div>`;
}

function wireSyncSettings() {
  const sync = globalThis.FAJTSync;
  if (!sync?.configured) return;

  const googleBtn = $("googleSignIn");
  if (googleBtn) googleBtn.onclick = () => sync.startGoogleSignIn();

  const signOutBtn = $("cloudSignOut");
  if (signOutBtn) signOutBtn.onclick = async () => {
    if (signOutBtn.disabled) return;
    signOutBtn.disabled = true;
    try {
      await sync.signOut();
      closeModal();
      showToast("Signed out on this device");
    } finally {
      signOutBtn.disabled = false;
    }
  };

  const deleteCloudBtn = $("deleteCloudAccount");
  if (deleteCloudBtn) deleteCloudBtn.onclick = openDeleteCloudModal;

  const importLegacyBtn = $("importLegacyBtn");
  if (importLegacyBtn) importLegacyBtn.onclick = openLegacyImportModal;

  const connect = $("syncConnect");
  if (connect) connect.onclick = () => openPasscodePrompt({ fromSettings: true });

  const now = $("syncNow");
  if (now) now.onclick = async () => {
    if (now.disabled) return;
    now.disabled = true;
    showToast("Syncing…");
    try {
      await sync.refresh();
      showToast(sync.status === "synced" ? "Up to date" : "Could not sync. Check your connection and try again.");
    } finally {
      now.disabled = false;
    }
  };

  const forget = $("syncForget");
  if (forget) forget.onclick = () => { sync.disconnect(); closeModal(); showToast("Sync turned off on this device"); };
}

function openLegacyImportModal() {
  openModal("Import from old passcode sync", `
    <form id="legacyImportForm" novalidate>
      <div class="summary-box">
        <strong>One-time migration</strong>
        <p class="muted">Enter your old sync passcode to copy your previous hours into your private Google account. Existing dates on this device are preserved.</p>
      </div>
      <label class="field"><span>Old sync passcode</span><input id="legacyPasscodeInput" name="legacyPasscode" type="password" autocomplete="current-password" placeholder="Your old passcode…"></label>
      <p id="legacyImportError" class="error-text" role="alert"></p>
      <div class="modal-actions">
        <button id="cancelLegacyImport" type="button" class="button button-secondary">Cancel</button>
        <button id="confirmLegacyImport" type="submit" class="button button-primary">Import hours</button>
      </div>
    </form>`);
  const input = $("legacyPasscodeInput");
  const submit = $("confirmLegacyImport");
  maybeFocusDesktop(input);
  $("cancelLegacyImport").onclick = openSettings;
  $("legacyImportForm").onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = "Importing…";
    $("legacyImportError").textContent = "";
    try {
      const { importedEntries } = await globalThis.FAJTSync.importLegacyPasscode(input.value);
      closeModal();
      showToast(importedEntries ? `Imported ${importedEntries} ${importedEntries === 1 ? "entry" : "entries"}` : "Records already up to date");
    } catch (error) {
      $("legacyImportError").textContent = error.message;
      submit.disabled = false;
      submit.textContent = "Import hours";
    }
  };
}

function openDeleteCloudModal() {
  const email = globalThis.FAJTSync?.user?.email || "";
  openModal("Delete cloud account?", `
    <form id="deleteCloudForm" novalidate>
      <div class="reset-warning">
        <strong>Your cloud account (${escapeHtml(email)}) and all synced hours will be permanently erased.</strong>
        <p>Records saved locally on this device are kept unless you also reset local data. This action cannot be undone.</p>
      </div>
      <label class="field"><span>Type <b>DELETE</b> to confirm</span><input id="deleteCloudInput" name="deleteCloudConfirm" type="text" autocomplete="off" spellcheck="false" placeholder="DELETE"></label>
      <p id="deleteCloudError" class="error-text" role="alert"></p>
      <div class="modal-actions">
        <button id="cancelDeleteCloud" type="button" class="button button-secondary" autofocus>Cancel</button>
        <button id="confirmDeleteCloud" type="submit" class="button button-danger" disabled>Delete cloud data</button>
      </div>
    </form>`);
  $("cancelDeleteCloud").onclick = openSettings;
  $("deleteCloudInput").addEventListener("input", () => {
    $("confirmDeleteCloud").disabled = $("deleteCloudInput").value.trim().toUpperCase() !== "DELETE";
  });
  $("deleteCloudForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("confirmDeleteCloud");
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "Deleting…";
    $("deleteCloudError").textContent = "";
    try {
      await globalThis.FAJTSync.deleteCloudAccount();
      closeModal();
      showToast("Cloud account deleted");
    } catch (error) {
      $("deleteCloudError").textContent = error.message;
      btn.disabled = false;
      btn.textContent = "Delete cloud data";
    }
  };
}

function openPasscodePrompt({ fromSettings = false } = {}) {
  openModal("Enter your sync password", `
    <form id="passcodeForm" novalidate>
      <div class="summary-box">
        <strong>Sync across your devices</strong>
        <p class="muted">Your password <i>is</i> your account: all your hours live under it, and the same password opens them on any device. <b>Anyone who enters the same password sees the same hours, so choose something unique to you.</b> Your password stays on your device and is used only to unlock your hours.</p>
      </div>
      <label class="field"><span>Password</span><input id="passcodeInput" name="syncPassword" type="password" autocomplete="current-password" placeholder="At least 4 characters…"></label>
      <p id="passcodeError" class="error-text" role="alert"></p>
      <button id="passcodeSubmit" type="submit" class="button button-primary full-width">Connect this device</button>
      ${fromSettings ? `<div class="modal-actions"><button id="passcodeCancel" type="button" class="button button-secondary">Cancel</button></div>` : ""}
    </form>`, { onDismiss: fromSettings ? null : maybeOpenSetup });
  const input = $("passcodeInput");
  const submit = $("passcodeSubmit");
  const cancel = $("passcodeCancel");
  if (cancel) cancel.onclick = openSettings;
  maybeFocusDesktop(input);

  $("passcodeForm").onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = "Connecting…";
    try {
      await globalThis.FAJTSync.connect(input.value);
      closeModal();
      showToast("Sync is on");
      maybeOpenSetup();
    } catch (error) {
      $("passcodeError").textContent = error.message;
      submit.disabled = false;
      submit.textContent = "Connect this device";
    }
  };
}

function renderSyncPill(status, detail) {
  const pill = $("syncPill");
  if (!pill) return;
  const sync = globalThis.FAJTSync;
  if (!sync?.configured || (!sync.connected && status === "local")) { pill.classList.add("hidden"); return; }
  const label = SYNC_LABELS[status] || SYNC_LABELS.local;
  pill.classList.remove("hidden");
  pill.dataset.tone = label.tone;
  pill.textContent = label.text;
  pill.title = detail || label.text;
}

function openSampleDataConfirmation(cycle) {
  openModal("Load sample workdays?", `
    <div class="summary-box"><strong>What this adds</strong><p class="muted">Five example weekday entries across the current pay cycle, each with different hours. Existing dates will not be overwritten.</p></div>
    <p class="notice">Some examples may be future dates. They are test records only and will be labelled in the breakdown.</p>
    <div class="modal-actions">
      <button id="cancelSample" type="button" class="button button-secondary">Cancel</button>
      <button id="confirmSample" type="button" class="button button-primary">Load samples</button>
    </div>`);
  $("cancelSample").onclick = openSettings;
  $("confirmSample").onclick = () => {
    const { added } = commit(ops.loadSampleData(state, { cycle }));
    closeModal();
    showToast(added ? `${added} sample workdays loaded` : "Sample dates already have entries");
  };
}

function openResetConfirmation(scope, cycle) {
  const isAll = scope === "all";
  const synced = Boolean(globalThis.FAJTSync?.connected);
  const title = isAll ? "Clear all saved hours?" : "Clear this pay cycle?";
  const headline = isAll
    ? (synced ? "Every saved pay cycle on this device and in cloud sync will be cleared." : "Everything saved in this browser will be cleared.")
    : (synced ? "All entries and settings for the current pay cycle will be cleared across your synced devices." : "All entries and settings for the current pay cycle will be cleared.");
  const detail = isAll
    ? "This includes every pay cycle, opening balance, regular days off, and work entry. Your Google account stays signed in."
    : "Older pay cycles will remain untouched.";
  openModal(title, `
    <form id="resetForm" novalidate>
      <div class="reset-warning">
        <strong>${headline}</strong>
        <p>${detail}</p>
        <p>This action cannot be undone.</p>
      </div>
      <label class="field"><span>Type <b>CLEAR</b> to confirm</span><input id="resetConfirmation" name="resetConfirm" type="text" autocomplete="off" spellcheck="false" placeholder="CLEAR"></label>
      <div class="modal-actions">
        <button id="cancelReset" type="button" class="button button-secondary" autofocus>Cancel</button>
        <button id="confirmReset" type="submit" class="button button-danger" disabled>${isAll ? "Clear all hours" : "Clear this cycle"}</button>
      </div>
    </form>`);
  $("cancelReset").onclick = openSettings;
  $("resetConfirmation").addEventListener("input", () => {
    $("confirmReset").disabled = $("resetConfirmation").value.trim().toUpperCase() !== "CLEAR";
  });
  $("resetForm").onsubmit = (e) => {
    e.preventDefault();
    if ($("confirmReset").disabled) return;
    commit(isAll ? ops.resetAll() : ops.resetCycle(state, { cycle }));
    closeModal();
    showToast(isAll ? "All saved hours cleared" : "Pay cycle cleared");
  };
}

function openAddPastEntry() {
  openModal("Choose a weekday", `
    <form id="pastDateForm" novalidate>
      <label class="field"><span>Date</span><input id="pastDate" name="pastDate" type="date" max="${todayISO()}"></label>
      <p id="pastDateError" class="error-text" role="alert"></p>
      <button id="continuePast" type="submit" class="button button-primary full-width">Enter times</button>
    </form>`);
  $("pastDateForm").onsubmit = (e) => {
    e.preventDefault();
    const value = $("pastDate").value, date = value && parseISO(value);
    if (!date || date > today() || isWeekend(date)) {
      $("pastDateError").textContent = "Choose a past or current weekday.";
      return;
    }
    if (state.entries.some((entry) => entry.date === value)) {
      $("pastDateError").textContent = "An entry already exists for this date. Tap it in the calendar or breakdown to edit.";
      return;
    }
    openManualEntry(value);
  };
}

$("clockInButton").onclick = openClockIn;
$("clockOutButton").onclick = openClockOut;
$("settingsButton").onclick = openSettings;
$("closeModal").onclick = () => closeModal({ invokeDismiss: true });
$("prevMonth").onclick = () => { calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() - 1, 1); renderCalendar(); };
$("nextMonth").onclick = () => { calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 1); renderCalendar(); };
$("addPastEntry").onclick = openAddPastEntry;

if (location.protocol !== "file:" && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

render();

/* ---------------------------------------------------------------- boot sync */

(async () => {
  const params = new URLSearchParams(location.search);
  const signedInFlag = params.get("signed_in");
  const authError = params.get("auth_error");
  if (signedInFlag || authError) {
    history.replaceState({}, "", location.pathname);
  }

  const sync = globalThis.FAJTSync;
  if (!sync) return;

  sync.onStatus(renderSyncPill);
  await sync.restore();

  if (signedInFlag && sync.user) {
    showToast("Signed in with Google");
  } else if (authError) {
    showToast(authError === "cancelled" ? "Sign-in cancelled" : "Could not sign in with Google. Try again in Settings.");
  }

  // Local-first by default: never force a sign-in or sync prompt on first launch.
  maybeOpenSetup();
})();
