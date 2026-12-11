/**
 * FAJT Hours — the rules for changing your records.
 *
 * Every operation is pure: it takes the current state plus an input and
 * returns either `{ state, ... }` with a NEW state object, or `{ error }`
 * with a message ready to show. The input state is never mutated. app.js
 * only draws the screen and hands these the values from the form fields.
 */
(() => {
  const {
    localISO, parseISO, parseTime, workMinutes, targetClockOut,
    entryInCycle, durationText, timeText, cycleFor,
  } = globalThis.FAJTCalculations;

  const ERR = {
    clockIn: "Enter a valid clock-in time.",
    target: "Enter a valid target duration.",
    sameDay: "The target must finish on the same day.",
    order: "Clock-out must be later than clock-in on the same day.",
    duplicate: "An entry already exists for this date.",
    weekday: "Choose a past or current weekday.",
    notFound: "Entry not found.",
    balance: "Enter a valid opening balance.",
  };
  const fail = (error) => ({ error });
  const toMinutes = (value) => (typeof value === "number" ? value : parseTime(value));

  /* ------------------------------------------------------------- state */

  const emptyState = () => ({ version: 1, name: "", entries: [], openingBalances: {}, cycleSettings: {} });
  const withDefaults = (raw) => ({ ...emptyState(), ...(raw || {}) });
  const cycleKey = (cycle) => `${localISO(cycle.start)}_${localISO(cycle.end)}`;

  /** Hours + minutes form fields -> total minutes, or null if nonsense. */
  function durationFromFields(hours, minutes) {
    const h = Number(hours || 0), m = Number(minutes || 0);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }

  const isWeekend = (date) => date.getDay() === 0 || date.getDay() === 6;
  const stamp = (now) => (now || new Date()).toISOString();
  const findEntry = (state, id) => state.entries.find((e) => e.id === id);
  const hasDate = (state, date) => state.entries.some((e) => e.date === date);
  const replaceEntry = (state, entry) =>
    ({ ...state, entries: state.entries.map((e) => (e.id === entry.id ? entry : e)) });

  /** Shared checks for anything that sets a clock-in + target. */
  function openFields({ clockIn, targetMinutes }) {
    const start = toMinutes(clockIn);
    if (start === null) return fail(ERR.clockIn);
    if (!(targetMinutes > 0)) return fail(ERR.target);
    const targetOut = targetClockOut(start, targetMinutes);
    if (targetOut === null) return fail(ERR.sameDay);
    return { clockIn: start, targetMinutes, targetOut };
  }

  /** Shared checks for anything that sets a clock-in + clock-out. */
  function closedFields({ clockIn, clockOut }) {
    const start = toMinutes(clockIn), end = toMinutes(clockOut);
    const result = workMinutes(start, end);
    if (!result) return fail(ERR.order);
    return { clockIn: start, clockOut: end, elapsedMinutes: result.elapsed, lunchMinutes: result.lunch, netMinutes: result.net };
  }

  /* ----------------------------------------------------------- entries */

  function clockIn(state, { date, clockIn, targetMinutes, now }) {
    if (hasDate(state, date)) return fail(ERR.duplicate);
    const fields = openFields({ clockIn, targetMinutes });
    if (fields.error) return fields;
    const entry = { id: crypto.randomUUID(), date, ...fields, createdAt: stamp(now) };
    return { state: { ...state, entries: [...state.entries, entry] }, entry };
  }

  function clockOut(state, { id, clockOut, now }) {
    const current = findEntry(state, id);
    if (!current) return fail(ERR.notFound);
    const end = toMinutes(clockOut);
    const result = workMinutes(current.clockIn, end);
    if (!result) return fail(ERR.order);
    const entry = { ...current, clockOut: end, elapsedMinutes: result.elapsed, lunchMinutes: result.lunch, netMinutes: result.net, confirmedAt: stamp(now) };
    return { state: replaceEntry(state, entry), entry, result };
  }

  function addEntry(state, { date, clockIn, clockOut, today = new Date(), now }) {
    const day = date && parseISO(date);
    if (!day || Number.isNaN(day.getTime()) || day > today || isWeekend(day)) return fail(ERR.weekday);
    if (hasDate(state, date)) return fail(ERR.duplicate);
    const fields = closedFields({ clockIn, clockOut });
    if (fields.error) return fields;
    const entry = { id: crypto.randomUUID(), date, ...fields, confirmedAt: stamp(now) };
    return { state: { ...state, entries: [...state.entries, entry] }, entry };
  }

  function editEntry(state, { id, clockIn, clockOut, now }) {
    const current = findEntry(state, id);
    if (!current) return fail(ERR.notFound);
    const fields = closedFields({ clockIn, clockOut });
    if (fields.error) return fields;
    const entry = { ...current, ...fields, updatedAt: stamp(now) };
    return { state: replaceEntry(state, entry), entry };
  }

  function editOpenEntry(state, { id, clockIn, targetMinutes, now }) {
    const current = findEntry(state, id);
    if (!current) return fail(ERR.notFound);
    const fields = openFields({ clockIn, targetMinutes });
    if (fields.error) return fields;
    const entry = { ...current, ...fields, updatedAt: stamp(now) };
    return { state: replaceEntry(state, entry), entry };
  }

  function deleteEntry(state, { id }) {
    if (!findEntry(state, id)) return fail(ERR.notFound);
    return { state: { ...state, entries: state.entries.filter((e) => e.id !== id) } };
  }

  /* ---------------------------------------------------------- settings */

  function setName(state, { name }) {
    return { state: { ...state, name: String(name || "").trim() } };
  }

  function saveCycleSettings(state, { cycle, name, nonWorkingDays, openingHours, openingMinutes, now }) {
    const balance = durationFromFields(openingHours, openingMinutes);
    if (balance === null) return fail(ERR.balance);
    const key = cycleKey(cycle);
    const existing = state.cycleSettings[key] || {};
    return { state: {
      ...state,
      name: String(name || "").trim(),
      cycleSettings: { ...state.cycleSettings, [key]: { ...existing, nonWorkingDays: [...nonWorkingDays], createdAt: existing.createdAt || stamp(now) } },
      openingBalances: { ...state.openingBalances, [key]: balance },
    } };
  }

  /* ------------------------------------------------------------ resets */

  function resetCycle(state, { cycle }) {
    const key = cycleKey(cycle);
    const { [key]: _balance, ...openingBalances } = state.openingBalances;
    const { [key]: _settings, ...cycleSettings } = state.cycleSettings;
    return { state: {
      ...state,
      entries: state.entries.filter((entry) => !entryInCycle(entry, cycle)),
      openingBalances,
      cycleSettings,
    } };
  }

  const resetAll = () => ({ state: emptyState() });

  /* ------------------------------------------------------- sample data */

  const SAMPLE_PATTERNS = [
    { clockIn: 8 * 60,      clockOut: 17 * 60 + 30 },
    { clockIn: 7 * 60 + 15, clockOut: 17 * 60 + 30 },
    { clockIn: 8 * 60 + 30, clockOut: 18 * 60 },
    { clockIn: 9 * 60,      clockOut: 17 * 60 },
    { clockIn: 7 * 60 + 45, clockOut: 18 * 60 + 15 },
  ];

  /** Five example weekdays spread across the cycle; dates already filled are skipped. */
  function loadSampleData(state, { cycle, now }) {
    const weekdays = [];
    const cursor = new Date(cycle.start);
    while (cursor <= cycle.end) {
      if (!isWeekend(cursor)) weekdays.push(localISO(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    const slots = [0, 2, 5, 8, weekdays.length - 1].map((i) => weekdays[i]).filter(Boolean);
    const fresh = [];
    slots.forEach((date, index) => {
      if (hasDate(state, date) || fresh.some((e) => e.date === date)) return;
      const pattern = SAMPLE_PATTERNS[index % SAMPLE_PATTERNS.length];
      const fields = closedFields(pattern);
      fresh.push({ id: crypto.randomUUID(), date, ...fields, isTest: true, confirmedAt: stamp(now) });
    });
    return { state: { ...state, entries: [...state.entries, ...fresh] }, added: fresh.length };
  }

  /* --------------------------------------------------- export & backup */

  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const CYCLE_KEY_RE = /^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}$/;
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  function csvCell(value) {
    let text = String(value ?? "");
    // Guard against spreadsheet formula injection (=, +, -, @, tab, CR)
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  function formatCycleRange(key) {
    const [start, end] = key.split("_");
    return `${start} to ${end}`;
  }

  function exportCSV(state, { cycle = null } = {}) {
    const clean = withDefaults(state);
    const rows = [[
      "Pay cycle", "Date", "Day", "Clock in", "Clock out",
      "Elapsed", "Lunch", "Net worked", "Net hours", "Notes",
    ]];
    let totalMinutes = 0;

    const balanceKeys = cycle
      ? [cycleKey(cycle)]
      : Object.keys(clean.openingBalances || {}).sort();

    for (const key of balanceKeys) {
      const balance = Number(clean.openingBalances?.[key] || 0);
      if (balance > 0) {
        totalMinutes += balance;
        rows.push([
          formatCycleRange(key), "", "", "", "", "", "",
          durationText(balance), (balance / 60).toFixed(2), "Opening balance",
        ]);
      }
    }

    const entries = (clean.entries || [])
      .filter((entry) => (!cycle || entryInCycle(entry, cycle)))
      .toSorted((a, b) => String(a.date).localeCompare(String(b.date)));

    for (const entry of entries) {
      const date = parseISO(entry.date);
      const key = cycleKey(cycleFor(date));
      const closed = entry.clockOut != null;
      const net = closed ? Number(entry.netMinutes || 0) : 0;
      if (closed) totalMinutes += net;
      const notes = [];
      if (!closed) notes.push("In progress");
      if (entry.isTest) notes.push("Test");
      rows.push([
        formatCycleRange(key),
        entry.date,
        WEEKDAYS[date.getDay()] || "",
        timeText(entry.clockIn),
        closed ? timeText(entry.clockOut) : "",
        closed ? durationText(entry.elapsedMinutes || 0) : "",
        closed ? (entry.lunchMinutes ? durationText(entry.lunchMinutes) : "0h 00m") : "",
        closed ? durationText(net) : "",
        closed ? (net / 60).toFixed(2) : "",
        notes.join("; "),
      ]);
    }

    const dataRowCount = rows.length - 1;
    rows.push([
      "Total", "", "", "", "", "", "",
      durationText(totalMinutes), (totalMinutes / 60).toFixed(2), "",
    ]);

    return {
      csv: rows.map((r) => r.map(csvCell).join(",")).join("\r\n"),
      rowCount: dataRowCount,
      totalMinutes,
    };
  }

  function exportBackup(state, { now } = {}) {
    const clean = withDefaults(state);
    return {
      app: "fajt-hours",
      backupVersion: 1,
      exportedAt: stamp(now),
      data: {
        version: Number(clean.version || 1),
        name: String(clean.name || "").trim(),
        entries: (clean.entries || []).map((entry) => ({ ...entry })),
        openingBalances: { ...(clean.openingBalances || {}) },
        cycleSettings: Object.fromEntries(
          Object.entries(clean.cycleSettings || {}).map(([k, v]) => [
            k,
            { nonWorkingDays: [...(v?.nonWorkingDays || [])], ...(v?.createdAt ? { createdAt: v.createdAt } : {}) },
          ])
        ),
      },
    };
  }

  function parseBackup(rawText) {
    let parsed;
    try {
      parsed = typeof rawText === "string" ? JSON.parse(rawText) : rawText;
    } catch {
      return fail("This file is not valid JSON. Choose a FAJT backup file.");
    }
    if (!parsed || typeof parsed !== "object") {
      return fail("This file does not contain a FAJT backup.");
    }
    if (parsed.app && parsed.app !== "fajt-hours") {
      return fail("This backup belongs to a different app.");
    }
    const source = parsed.data && typeof parsed.data === "object" ? parsed.data : parsed;
    if (!Array.isArray(source.entries)) {
      return fail("Backup file is missing work entries. Choose a valid FAJT backup file.");
    }

    const seenDates = new Set();
    const entries = [];
    for (const raw of source.entries) {
      if (!raw || typeof raw !== "object" || typeof raw.date !== "string" || !ISO_DATE_RE.test(raw.date)) {
        return fail("Backup contains an invalid date entry.");
      }
      if (seenDates.has(raw.date)) continue;
      seenDates.add(raw.date);

      const start = toMinutes(raw.clockIn);
      if (start === null) return fail(`Backup entry for ${raw.date} has an invalid clock-in time.`);

      if (raw.clockOut != null) {
        const fields = closedFields({ clockIn: start, clockOut: raw.clockOut });
        if (fields.error) return fail(`Backup entry for ${raw.date} has invalid times.`);
        entries.push({
          id: typeof raw.id === "string" && raw.id ? raw.id : crypto.randomUUID(),
          date: raw.date,
          ...fields,
          ...(raw.isTest ? { isTest: true } : {}),
          ...(typeof raw.createdAt === "string" ? { createdAt: raw.createdAt } : {}),
          ...(typeof raw.confirmedAt === "string" ? { confirmedAt: raw.confirmedAt } : {}),
          ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
        });
      } else {
        const targetMinutes = Number(raw.targetMinutes || 390);
        const fields = openFields({ clockIn: start, targetMinutes });
        if (fields.error) return fail(`Backup entry for ${raw.date} has an invalid target duration.`);
        entries.push({
          id: typeof raw.id === "string" && raw.id ? raw.id : crypto.randomUUID(),
          date: raw.date,
          ...fields,
          ...(typeof raw.createdAt === "string" ? { createdAt: raw.createdAt } : {}),
        });
      }
    }

    const openingBalances = {};
    if (source.openingBalances && typeof source.openingBalances === "object") {
      for (const [k, v] of Object.entries(source.openingBalances)) {
        const mins = Number(v);
        if (CYCLE_KEY_RE.test(k) && Number.isFinite(mins) && mins >= 0) {
          openingBalances[k] = Math.round(mins);
        }
      }
    }

    const cycleSettings = {};
    if (source.cycleSettings && typeof source.cycleSettings === "object") {
      for (const [k, v] of Object.entries(source.cycleSettings)) {
        if (!CYCLE_KEY_RE.test(k) || !v || typeof v !== "object") continue;
        const days = Array.isArray(v.nonWorkingDays)
          ? [...new Set(v.nonWorkingDays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 5))].sort()
          : [];
        cycleSettings[k] = {
          nonWorkingDays: days,
          ...(typeof v.createdAt === "string" ? { createdAt: v.createdAt } : {}),
        };
      }
    }

    const name = typeof source.name === "string" ? source.name.trim().slice(0, 30) : "";
    const data = {
      version: Number(source.version || 1),
      name,
      entries: entries.sort((a, b) => a.date.localeCompare(b.date)),
      openingBalances,
      cycleSettings,
    };

    const cycles = new Set([
      ...Object.keys(openingBalances),
      ...Object.keys(cycleSettings),
      ...entries.map((e) => cycleKey(cycleFor(parseISO(e.date)))),
    ]);

    return {
      data,
      summary: {
        entryCount: entries.length,
        cycleCount: cycles.size,
        name,
        exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : null,
      },
    };
  }

  function restoreBackup(currentState, backupData, { mode = "merge" } = {}) {
    const cleanBackup = withDefaults(backupData);
    if (mode === "replace") {
      return {
        state: cleanBackup,
        added: cleanBackup.entries.length,
        kept: 0,
      };
    }

    const current = withDefaults(currentState);
    const existingDates = new Set(current.entries.map((e) => e.date));
    const addedEntries = cleanBackup.entries.filter((e) => !existingDates.has(e.date));
    const entries = [...current.entries, ...addedEntries].sort((a, b) => a.date.localeCompare(b.date));

    const openingBalances = { ...cleanBackup.openingBalances, ...current.openingBalances };
    const cycleSettings = { ...cleanBackup.cycleSettings, ...current.cycleSettings };
    const name = current.name || cleanBackup.name || "";

    return {
      state: { ...current, name, entries, openingBalances, cycleSettings },
      added: addedEntries.length,
      kept: current.entries.length,
    };
  }

  globalThis.FAJTOperations = {
    emptyState, withDefaults, cycleKey, durationFromFields,
    clockIn, clockOut, addEntry, editEntry, editOpenEntry, deleteEntry,
    setName, saveCycleSettings, resetCycle, resetAll, loadSampleData,
    exportCSV, exportBackup, parseBackup, restoreBackup,
  };
})();
