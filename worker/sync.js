/**
 * Per-user authenticated sync & account erasure endpoints for Cloudflare D1.
 *
 * Every query is strictly scoped to `WHERE user_id = ?` using the verified
 * session user from `worker/auth.js`. Client payloads are validated and merged
 * per-day and per-pay-cycle on the server to prevent blind overwrites.
 */

import { getSessionUser } from "./auth.js";
import {
  SESSION_TTL_SECONDS,
  checkMutationCsrf,
  clearCookie,
  cookieNames,
  isSecureRequest,
  jsonResponse,
} from "./security.js";

const MAX_BODY_BYTES = 512 * 1024; // 512 KB sanity limit
const MAX_ENTRIES_PER_USER = 2000; // ~8 years of weekdays
const MAX_CYCLES_PER_USER = 240;   // ~10 years of pay cycles
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CYCLE_KEY_RE = /^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}$/;

function parseNonWorkingDays(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 5))].toSorted((a, b) => a - b);
}

function safeTimestamp(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** Validate and normalize incoming client state. Returns `{ state }` or `{ error }`. */
export function validateClientState(raw) {
  if (!raw || typeof raw !== "object") return { error: "Invalid sync payload." };

  const entries = [];
  const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
  if (rawEntries.length > MAX_ENTRIES_PER_USER) {
    return { error: `Too many entries (maximum ${MAX_ENTRIES_PER_USER}).` };
  }

  const seenDates = new Set();
  for (const item of rawEntries) {
    if (!item || typeof item !== "object" || typeof item.date !== "string" || !ISO_DATE_RE.test(item.date)) {
      return { error: "Invalid entry date." };
    }
    if (seenDates.has(item.date)) continue;
    seenDates.add(item.date);

    const clockIn = Number(item.clockIn);
    if (!Number.isInteger(clockIn) || clockIn < 0 || clockIn > 1439) {
      return { error: `Invalid clock-in time for ${item.date}.` };
    }

    const closed = item.clockOut != null;
    if (closed) {
      const clockOut = Number(item.clockOut);
      if (!Number.isInteger(clockOut) || clockOut <= clockIn || clockOut > 1439) {
        return { error: `Invalid clock-out time for ${item.date}.` };
      }
      const elapsed = clockOut - clockIn;
      const lunch = clockOut > 12 * 60 ? 30 : 0;
      const net = Math.max(0, elapsed - lunch);
      entries.push({
        id: typeof item.id === "string" && item.id ? item.id.slice(0, 80) : crypto.randomUUID(),
        date: item.date,
        clockIn,
        clockOut,
        elapsedMinutes: elapsed,
        lunchMinutes: lunch,
        netMinutes: net,
        isTest: Boolean(item.isTest),
        createdAt: typeof item.createdAt === "string" ? item.createdAt.slice(0, 40) : null,
        confirmedAt: typeof item.confirmedAt === "string" ? item.confirmedAt.slice(0, 40) : null,
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt.slice(0, 40) : null,
      });
    } else {
      const targetMinutes = Number(item.targetMinutes || 390);
      if (!Number.isFinite(targetMinutes) || targetMinutes <= 0 || targetMinutes > 1439) {
        return { error: `Invalid target duration for ${item.date}.` };
      }
      const lunch = clockIn + targetMinutes > 12 * 60 ? 30 : 0;
      const targetOut = clockIn + targetMinutes + lunch;
      if (targetOut >= 1440) {
        return { error: `Target finishes past midnight for ${item.date}.` };
      }
      entries.push({
        id: typeof item.id === "string" && item.id ? item.id.slice(0, 80) : crypto.randomUUID(),
        date: item.date,
        clockIn,
        targetMinutes: Math.round(targetMinutes),
        targetOut: Math.round(targetOut),
        createdAt: typeof item.createdAt === "string" ? item.createdAt.slice(0, 40) : null,
      });
    }
  }

  const entryStamps = {};
  if (raw.entryStamps && typeof raw.entryStamps === "object") {
    for (const [k, v] of Object.entries(raw.entryStamps)) {
      if (ISO_DATE_RE.test(k)) entryStamps[k] = safeTimestamp(v);
    }
  }
  const deletedEntries = {};
  if (raw.deletedEntries && typeof raw.deletedEntries === "object") {
    for (const [k, v] of Object.entries(raw.deletedEntries)) {
      if (ISO_DATE_RE.test(k) && safeTimestamp(v) > 0) deletedEntries[k] = safeTimestamp(v);
    }
  }

  const openingBalances = {};
  if (raw.openingBalances && typeof raw.openingBalances === "object") {
    const keys = Object.keys(raw.openingBalances);
    if (keys.length > MAX_CYCLES_PER_USER) return { error: "Too many pay cycles." };
    for (const k of keys) {
      const mins = Number(raw.openingBalances[k]);
      if (CYCLE_KEY_RE.test(k) && Number.isFinite(mins) && mins >= 0 && mins <= 60 * 500) {
        openingBalances[k] = Math.round(mins);
      }
    }
  }

  const cycleSettings = {};
  if (raw.cycleSettings && typeof raw.cycleSettings === "object") {
    const keys = Object.keys(raw.cycleSettings);
    if (keys.length > MAX_CYCLES_PER_USER) return { error: "Too many pay cycles." };
    for (const k of keys) {
      const v = raw.cycleSettings[k];
      if (CYCLE_KEY_RE.test(k) && v && typeof v === "object") {
        cycleSettings[k] = {
          nonWorkingDays: parseNonWorkingDays(v.nonWorkingDays),
          ...(typeof v.createdAt === "string" ? { createdAt: v.createdAt.slice(0, 40) } : {}),
        };
      }
    }
  }

  const readCycleStamps = (obj) => {
    const out = {};
    if (obj && typeof obj === "object") {
      for (const [k, v] of Object.entries(obj)) {
        if (CYCLE_KEY_RE.test(k) && safeTimestamp(v) > 0) out[k] = safeTimestamp(v);
      }
    }
    return out;
  };

  return {
    state: {
      version: Number(raw.version || 1),
      name: typeof raw.name === "string" ? raw.name.trim().slice(0, 30) : "",
      nameUpdatedAt: safeTimestamp(raw.nameUpdatedAt || raw.settingsUpdatedAt),
      settingsUpdatedAt: safeTimestamp(raw.settingsUpdatedAt),
      entries,
      entryStamps,
      deletedEntries,
      openingBalances,
      openingBalanceStamps: readCycleStamps(raw.openingBalanceStamps),
      deletedOpeningBalances: readCycleStamps(raw.deletedOpeningBalances),
      cycleSettings,
      cycleSettingsStamps: readCycleStamps(raw.cycleSettingsStamps),
      deletedCycleSettings: readCycleStamps(raw.deletedCycleSettings),
    },
  };
}

/** Load the authenticated user's full state strictly scoped to `user.id`. */
export async function loadUserState(env, user) {
  const [entryRows, cycleRows] = await Promise.all([
    env.DB.prepare(
      `SELECT entry_date, entry_id, clock_in, clock_out, target_minutes, target_out,
              elapsed_minutes, lunch_minutes, net_minutes, is_test,
              created_at, confirmed_at, updated_at, client_stamp, deleted_at
         FROM work_entries
        WHERE user_id = ?
        ORDER BY entry_date ASC`
    ).bind(user.id).all(),
    env.DB.prepare(
      `SELECT cycle_key, non_working_days, settings_created_at, settings_stamp, settings_deleted_at,
              opening_balance, balance_stamp, balance_deleted_at
         FROM cycle_configs
        WHERE user_id = ?
        ORDER BY cycle_key ASC`
    ).bind(user.id).all(),
  ]);

  const entries = [];
  const entryStamps = {};
  const deletedEntries = {};

  for (const row of entryRows.results || []) {
    if (row.deleted_at != null) {
      deletedEntries[row.entry_date] = Number(row.deleted_at);
      continue;
    }
    const entry = {
      id: row.entry_id,
      date: row.entry_date,
      clockIn: Number(row.clock_in),
      ...(row.clock_out != null
        ? {
            clockOut: Number(row.clock_out),
            elapsedMinutes: Number(row.elapsed_minutes || 0),
            lunchMinutes: Number(row.lunch_minutes || 0),
            netMinutes: Number(row.net_minutes || 0),
          }
        : {
            targetMinutes: Number(row.target_minutes || 390),
            targetOut: Number(row.target_out || 0),
          }),
      ...(row.is_test ? { isTest: true } : {}),
      ...(row.created_at ? { createdAt: row.created_at } : {}),
      ...(row.confirmed_at ? { confirmedAt: row.confirmed_at } : {}),
      ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
    };
    entries.push(entry);
    entryStamps[row.entry_date] = Number(row.client_stamp || 0);
  }

  const cycleSettings = {};
  const cycleSettingsStamps = {};
  const deletedCycleSettings = {};
  const openingBalances = {};
  const openingBalanceStamps = {};
  const deletedOpeningBalances = {};

  let maxSettingsTs = user.nameUpdatedAt || 0;

  for (const row of cycleRows.results || []) {
    if (row.settings_deleted_at != null) {
      deletedCycleSettings[row.cycle_key] = Number(row.settings_deleted_at);
      maxSettingsTs = Math.max(maxSettingsTs, Number(row.settings_deleted_at));
    } else if (row.non_working_days != null) {
      let days = [];
      try { days = parseNonWorkingDays(JSON.parse(row.non_working_days)); } catch {}
      cycleSettings[row.cycle_key] = {
        nonWorkingDays: days,
        ...(row.settings_created_at ? { createdAt: row.settings_created_at } : {}),
      };
      cycleSettingsStamps[row.cycle_key] = Number(row.settings_stamp || 0);
      maxSettingsTs = Math.max(maxSettingsTs, Number(row.settings_stamp || 0));
    }

    if (row.balance_deleted_at != null) {
      deletedOpeningBalances[row.cycle_key] = Number(row.balance_deleted_at);
      maxSettingsTs = Math.max(maxSettingsTs, Number(row.balance_deleted_at));
    } else if (row.opening_balance != null) {
      openingBalances[row.cycle_key] = Number(row.opening_balance);
      openingBalanceStamps[row.cycle_key] = Number(row.balance_stamp || 0);
      maxSettingsTs = Math.max(maxSettingsTs, Number(row.balance_stamp || 0));
    }
  }

  return {
    version: 1,
    name: user.displayName || "",
    nameUpdatedAt: user.nameUpdatedAt || 0,
    settingsUpdatedAt: maxSettingsTs,
    entries,
    entryStamps,
    deletedEntries,
    openingBalances,
    openingBalanceStamps,
    deletedOpeningBalances,
    cycleSettings,
    cycleSettingsStamps,
    deletedCycleSettings,
  };
}

/** Merge two states (server-side) per day and per pay cycle. */
function mergeStatesServer(incoming, existing) {
  const inByDate = Object.fromEntries(incoming.entries.map((e) => [e.date, e]));
  const exByDate = Object.fromEntries(existing.entries.map((e) => [e.date, e]));

  const allDates = new Set([
    ...Object.keys(inByDate), ...Object.keys(exByDate),
    ...Object.keys(incoming.deletedEntries), ...Object.keys(existing.deletedEntries),
  ]);

  const entries = [];
  const entryStamps = {};
  const deletedEntries = {};

  for (const date of allDates) {
    const candidates = [
      { ts: incoming.entryStamps[date] || 0, kind: "keep", entry: inByDate[date] },
      { ts: existing.entryStamps[date] || 0, kind: "keep", entry: exByDate[date] },
      { ts: incoming.deletedEntries[date] || 0, kind: "delete" },
      { ts: existing.deletedEntries[date] || 0, kind: "delete" },
    ].filter((c) => c.ts > 0 && (c.kind === "delete" || c.entry));

    if (!candidates.length) {
      const entry = inByDate[date] || exByDate[date];
      if (entry) { entries.push(entry); entryStamps[date] = 1; }
      continue;
    }
    const winner = candidates.reduce((a, b) => (b.ts > a.ts ? b : a));
    if (winner.kind === "delete") {
      deletedEntries[date] = winner.ts;
    } else {
      entries.push(winner.entry);
      entryStamps[date] = winner.ts;
    }
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));

  const mergeCycleField = (inMap, exMap, inStamps, exStamps, inDel, exDel, inFallback, exFallback) => {
    const keys = new Set([
      ...Object.keys(inMap), ...Object.keys(exMap),
      ...Object.keys(inDel), ...Object.keys(exDel),
    ]);
    const merged = {};
    const stamps = {};
    const deleted = {};
    for (const key of keys) {
      const hasIn = key in inMap;
      const hasEx = key in exMap;
      const candidates = [
        { ts: inStamps[key] || (hasIn ? inFallback : 0), kind: "keep", value: inMap[key], present: hasIn },
        { ts: exStamps[key] || (hasEx ? exFallback : 0), kind: "keep", value: exMap[key], present: hasEx },
        { ts: inDel[key] || 0, kind: "delete", present: Boolean(inDel[key]) },
        { ts: exDel[key] || 0, kind: "delete", present: Boolean(exDel[key]) },
      ].filter((c) => c.ts > 0 && c.present);

      if (!candidates.length) {
        if (hasIn) { merged[key] = inMap[key]; stamps[key] = 1; }
        else if (hasEx) { merged[key] = exMap[key]; stamps[key] = 1; }
        continue;
      }
      const winner = candidates.reduce((a, b) => (b.ts > a.ts ? b : a));
      if (winner.kind === "delete") deleted[key] = winner.ts;
      else { merged[key] = winner.value; stamps[key] = winner.ts; }
    }
    return { merged, stamps, deleted };
  };

  const cycles = mergeCycleField(
    incoming.cycleSettings, existing.cycleSettings,
    incoming.cycleSettingsStamps, existing.cycleSettingsStamps,
    incoming.deletedCycleSettings, existing.deletedCycleSettings,
    incoming.settingsUpdatedAt, existing.settingsUpdatedAt
  );
  const balances = mergeCycleField(
    incoming.openingBalances, existing.openingBalances,
    incoming.openingBalanceStamps, existing.openingBalanceStamps,
    incoming.deletedOpeningBalances, existing.deletedOpeningBalances,
    incoming.settingsUpdatedAt, existing.settingsUpdatedAt
  );

  const inNameTs = incoming.nameUpdatedAt || incoming.settingsUpdatedAt;
  const exNameTs = existing.nameUpdatedAt || existing.settingsUpdatedAt;
  const primaryName = inNameTs >= exNameTs ? incoming.name : existing.name;

  return {
    version: Math.max(incoming.version || 1, existing.version || 1),
    name: primaryName || incoming.name || existing.name || "",
    nameUpdatedAt: Math.max(inNameTs, exNameTs),
    settingsUpdatedAt: Math.max(incoming.settingsUpdatedAt, existing.settingsUpdatedAt),
    entries,
    entryStamps,
    deletedEntries,
    openingBalances: balances.merged,
    openingBalanceStamps: balances.stamps,
    deletedOpeningBalances: balances.deleted,
    cycleSettings: cycles.merged,
    cycleSettingsStamps: cycles.stamps,
    deletedCycleSettings: cycles.deleted,
  };
}

/** Persist the merged state into D1 strictly scoped to `user.id`. */
async function persistUserState(env, user, merged, now) {
  const statements = [
    env.DB.prepare(
      "UPDATE users SET display_name = ?, name_updated_at = ?, updated_at = ? WHERE id = ?"
    ).bind(merged.name, merged.nameUpdatedAt, now, user.id),
    // Sliding session renewal on active sync.
    env.DB.prepare(
      "UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?"
    ).bind(now, now + SESSION_TTL_SECONDS * 1000, user.tokenHash),
  ];

  for (const entry of merged.entries) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO work_entries (
           user_id, entry_date, entry_id, clock_in, clock_out, target_minutes, target_out,
           elapsed_minutes, lunch_minutes, net_minutes, is_test,
           created_at, confirmed_at, updated_at, client_stamp, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, entry_date) DO UPDATE SET
           entry_id = excluded.entry_id,
           clock_in = excluded.clock_in,
           clock_out = excluded.clock_out,
           target_minutes = excluded.target_minutes,
           target_out = excluded.target_out,
           elapsed_minutes = excluded.elapsed_minutes,
           lunch_minutes = excluded.lunch_minutes,
           net_minutes = excluded.net_minutes,
           is_test = excluded.is_test,
           created_at = excluded.created_at,
           confirmed_at = excluded.confirmed_at,
           updated_at = excluded.updated_at,
           client_stamp = excluded.client_stamp,
           deleted_at = NULL`
      ).bind(
        user.id,
        entry.date,
        entry.id,
        entry.clockIn,
        entry.clockOut ?? null,
        entry.targetMinutes ?? null,
        entry.targetOut ?? null,
        entry.elapsedMinutes ?? null,
        entry.lunchMinutes ?? null,
        entry.netMinutes ?? null,
        entry.isTest ? 1 : 0,
        entry.createdAt ?? null,
        entry.confirmedAt ?? null,
        entry.updatedAt ?? null,
        merged.entryStamps[entry.date] || now
      )
    );
  }

  for (const [date, deletedAt] of Object.entries(merged.deletedEntries)) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO work_entries (
           user_id, entry_date, entry_id, clock_in, client_stamp, deleted_at
         ) VALUES (?, ?, '', 0, ?, ?)
         ON CONFLICT(user_id, entry_date) DO UPDATE SET
           client_stamp = excluded.client_stamp,
           deleted_at = excluded.deleted_at`
      ).bind(user.id, date, deletedAt, deletedAt)
    );
  }

  const allCycleKeys = new Set([
    ...Object.keys(merged.cycleSettings),
    ...Object.keys(merged.deletedCycleSettings),
    ...Object.keys(merged.openingBalances),
    ...Object.keys(merged.deletedOpeningBalances),
  ]);

  for (const key of allCycleKeys) {
    const settings = merged.cycleSettings[key];
    const settingsDeleted = merged.deletedCycleSettings[key] ?? null;
    const balance = key in merged.openingBalances ? merged.openingBalances[key] : null;
    const balanceDeleted = merged.deletedOpeningBalances[key] ?? null;

    statements.push(
      env.DB.prepare(
        `INSERT INTO cycle_configs (
           user_id, cycle_key, non_working_days, settings_created_at, settings_stamp, settings_deleted_at,
           opening_balance, balance_stamp, balance_deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, cycle_key) DO UPDATE SET
           non_working_days = excluded.non_working_days,
           settings_created_at = excluded.settings_created_at,
           settings_stamp = excluded.settings_stamp,
           settings_deleted_at = excluded.settings_deleted_at,
           opening_balance = excluded.opening_balance,
           balance_stamp = excluded.balance_stamp,
           balance_deleted_at = excluded.balance_deleted_at`
      ).bind(
        user.id,
        key,
        settings ? JSON.stringify(settings.nonWorkingDays || []) : null,
        settings?.createdAt ?? null,
        merged.cycleSettingsStamps[key] || 0,
        settingsDeleted,
        balance,
        merged.openingBalanceStamps[key] || 0,
        balanceDeleted
      )
    );
  }

  await env.DB.batch(statements);
}

/** GET /api/me */
export async function handleMe(request, env, now = Date.now()) {
  const isHttps = isSecureRequest(request);
  const user = await getSessionUser(request, env, now);
  if (!user) {
    return jsonResponse({ authenticated: false, provider: "cloudflare" }, { isHttps });
  }
  return jsonResponse({
    authenticated: true,
    provider: "cloudflare",
    user: { email: user.email, displayName: user.displayName },
  }, { isHttps });
}

/** GET /api/state */
export async function handleGetState(request, env, now = Date.now()) {
  const isHttps = isSecureRequest(request);
  const user = await getSessionUser(request, env, now);
  if (!user) return jsonResponse({ error: "Sign in required." }, { status: 401, isHttps });

  const state = await loadUserState(env, user);
  return jsonResponse({ state }, { isHttps });
}

/** POST /api/sync */
export async function handleSync(request, env, now = Date.now()) {
  const isHttps = isSecureRequest(request);
  if (!checkMutationCsrf(request)) {
    return jsonResponse({ error: "Forbidden" }, { status: 403, isHttps });
  }

  const user = await getSessionUser(request, env, now);
  if (!user) return jsonResponse({ error: "Sign in required." }, { status: 401, isHttps });

  const rawText = await request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: "Payload too large." }, { status: 413, isHttps });
  }

  let body;
  try { body = JSON.parse(rawText); }
  catch { return jsonResponse({ error: "Invalid JSON body." }, { status: 400, isHttps }); }

  const validated = validateClientState(body?.state);
  if (validated.error) {
    return jsonResponse({ error: validated.error }, { status: 400, isHttps });
  }

  const existing = await loadUserState(env, user);
  const merged = mergeStatesServer(validated.state, existing);
  if (merged.entries.length > MAX_ENTRIES_PER_USER) {
    return jsonResponse({ error: `Too many entries (maximum ${MAX_ENTRIES_PER_USER}).` }, { status: 400, isHttps });
  }

  await persistUserState(env, user, merged, now);
  return jsonResponse({ state: merged }, { isHttps });
}

/** DELETE /api/account — permanently delete the authenticated user and all cloud rows. */
export async function handleDeleteAccount(request, env, now = Date.now()) {
  const isHttps = isSecureRequest(request);
  if (!checkMutationCsrf(request)) {
    return jsonResponse({ error: "Forbidden" }, { status: 403, isHttps });
  }

  const user = await getSessionUser(request, env, now);
  if (!user) return jsonResponse({ error: "Sign in required." }, { status: 401, isHttps });

  const body = await request.json().catch(() => null);
  if (body?.confirm !== "DELETE") {
    return jsonResponse({ error: 'Type "DELETE" to confirm account deletion.' }, { status: 400, isHttps });
  }

  // Delete child rows explicitly in addition to ON DELETE CASCADE for D1 safety.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM work_entries WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM cycle_configs WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
  ]);

  const names = cookieNames(request);
  return jsonResponse(
    { deleted: true },
    {
      isHttps,
      headers: {
        "Set-Cookie": clearCookie(names.session, { secure: isHttps }),
        "Clear-Site-Data": '"cookies"',
      },
    }
  );
}
