/**
 * FAJT Hours — cross-device sync (Cloudflare D1 + Google Sign-In primary,
 * legacy Supabase passcode room fallback + 1-click legacy migration).
 *
 * Offline-first: this device (store.js) is always the source of truth.
 *   - On Cloudflare Workers (same-origin /api/me detected): uses HttpOnly
 *     session cookies from Google Sign-In and server-side per-day/per-cycle
 *     merge via POST /api/sync.
 *   - On static hosts without /api/me (e.g. GitHub Pages): stays local-first,
 *     with optional legacy Supabase passcode sync when config.js is set.
 *
 * Reconciles are strictly serialized so overlapping triggers never race.
 */
(() => {
  const META_KEY = "fajt-sync-meta-v1";
  const LEGACY_POLL_MS = 20000;
  const CLOUDFLARE_POLL_MS = 60000;

  const cfg = globalThis.FAJT_CONFIG || {};
  const legacyConfigured = Boolean(cfg.url && cfg.anonKey);

  let mode = legacyConfigured ? "supabase" : "none"; // "cloudflare" | "supabase" | "none"
  let cloudUser = null;      // { email, displayName } when signed in via Cloudflare
  let roomId = null;         // legacy Supabase room ID
  let status = "local";      // local | offline | syncing | synced | error
  let statusDetail = "";
  let pollTimer = null;
  let pushTimer = null;
  let activeReconcile = null;
  let queuedReconcile = false;
  let queuedSilent = true;
  let listeners = [];

  /* ---------------------------------------------------------------- utils */

  const readJSON = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  };
  const writeJSON = (key, value) => localStorage.setItem(key, JSON.stringify(value));

  function setStatus(next, detail = "") {
    status = next;
    statusDetail = detail;
    listeners.forEach((fn) => { try { fn(next, detail); } catch { /* ignore */ } });
  }

  /** Legacy passcode -> room ID. SHA-256 where available, weaker fallback otherwise. */
  async function deriveRoomId(passcode) {
    const input = `fajt-hours::${passcode.trim().toLowerCase()}`;
    if (globalThis.crypto?.subtle) {
      const bytes = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < input.length; i++) {
      h1 = Math.imul(h1 ^ input.charCodeAt(i), 16777619) >>> 0;
      h2 = Math.imul(h2 + input.charCodeAt(i) * (i + 1), 2246822519) >>> 0;
    }
    return `fallback${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
  }

  /* ------------------------------------------------------------ merge them */

  const byDate = (entries) => {
    const map = {};
    (entries || []).forEach((entry) => { if (entry?.date) map[entry.date] = entry; });
    return map;
  };

  function mergeKeyedMap(localMap, remoteMap, localStamps, remoteStamps, localDeleted, remoteDeleted, localFallbackTs, remoteFallbackTs) {
    const lMap = localMap || {};
    const rMap = remoteMap || {};
    const lStamps = localStamps || {};
    const rStamps = remoteStamps || {};
    const lDel = localDeleted || {};
    const rDel = remoteDeleted || {};

    const keys = new Set([
      ...Object.keys(lMap), ...Object.keys(rMap),
      ...Object.keys(lDel), ...Object.keys(rDel),
    ]);

    const merged = {};
    const stamps = {};
    const deleted = {};

    for (const key of keys) {
      const hasLocal = key in lMap;
      const hasRemote = key in rMap;
      const candidates = [
        { ts: lStamps[key] || (hasLocal ? localFallbackTs : 0), kind: "keep", value: lMap[key], present: hasLocal },
        { ts: rStamps[key] || (hasRemote ? remoteFallbackTs : 0), kind: "keep", value: rMap[key], present: hasRemote },
        { ts: lDel[key] || 0, kind: "delete", present: Boolean(lDel[key]) },
        { ts: rDel[key] || 0, kind: "delete", present: Boolean(rDel[key]) },
      ].filter((c) => c.ts > 0 && c.present);

      if (!candidates.length) {
        if (hasLocal) { merged[key] = lMap[key]; stamps[key] = 0; }
        else if (hasRemote) { merged[key] = rMap[key]; stamps[key] = 0; }
        continue;
      }

      const winner = candidates.reduce((a, b) => (b.ts > a.ts ? b : a));
      if (winner.kind === "delete") deleted[key] = winner.ts;
      else { merged[key] = winner.value; stamps[key] = winner.ts; }
    }

    return { merged, stamps, deleted };
  }

  function mergeStates(local, remote) {
    if (!remote || typeof remote !== "object") return local;
    if (!local || typeof local !== "object") return remote;

    const localEntries = byDate(local.entries);
    const remoteEntries = byDate(remote.entries);
    const localStamps = local.entryStamps || {};
    const remoteStamps = remote.entryStamps || {};
    const localDeleted = local.deletedEntries || {};
    const remoteDeleted = remote.deletedEntries || {};

    const dates = new Set([
      ...Object.keys(localEntries), ...Object.keys(remoteEntries),
      ...Object.keys(localDeleted), ...Object.keys(remoteDeleted),
    ]);

    const entries = [];
    const entryStamps = {};
    const deletedEntries = {};

    for (const date of dates) {
      const candidates = [
        { ts: localStamps[date] || 0, kind: "keep", entry: localEntries[date] },
        { ts: remoteStamps[date] || 0, kind: "keep", entry: remoteEntries[date] },
        { ts: localDeleted[date] || 0, kind: "delete" },
        { ts: remoteDeleted[date] || 0, kind: "delete" },
      ].filter((c) => c.ts > 0 && (c.kind === "delete" || c.entry));

      if (!candidates.length) {
        const entry = localEntries[date] || remoteEntries[date];
        if (entry) { entries.push(entry); entryStamps[date] = 0; }
        continue;
      }
      const winner = candidates.reduce((a, b) => (b.ts > a.ts ? b : a));
      if (winner.kind === "delete") deletedEntries[date] = winner.ts;
      else { entries.push(winner.entry); entryStamps[date] = winner.ts; }
    }

    entries.sort((a, b) => String(a.date).localeCompare(String(b.date)));

    const localSettingsTs = local.settingsUpdatedAt || 0;
    const remoteSettingsTs = remote.settingsUpdatedAt || 0;

    const mergedCycles = mergeKeyedMap(
      local.cycleSettings, remote.cycleSettings,
      local.cycleSettingsStamps, remote.cycleSettingsStamps,
      local.deletedCycleSettings, remote.deletedCycleSettings,
      localSettingsTs, remoteSettingsTs
    );
    const mergedBalances = mergeKeyedMap(
      local.openingBalances, remote.openingBalances,
      local.openingBalanceStamps, remote.openingBalanceStamps,
      local.deletedOpeningBalances, remote.deletedOpeningBalances,
      localSettingsTs, remoteSettingsTs
    );

    const localNameTs = local.nameUpdatedAt || localSettingsTs;
    const remoteNameTs = remote.nameUpdatedAt || remoteSettingsTs;
    const primaryName = remoteNameTs > localNameTs ? remote.name : local.name;

    return {
      ...local,
      version: Math.max(local.version || 1, remote.version || 1),
      entries,
      entryStamps,
      deletedEntries,
      openingBalances: mergedBalances.merged,
      openingBalanceStamps: mergedBalances.stamps,
      deletedOpeningBalances: mergedBalances.deleted,
      cycleSettings: mergedCycles.merged,
      cycleSettingsStamps: mergedCycles.stamps,
      deletedCycleSettings: mergedCycles.deleted,
      name: primaryName || local.name || remote.name || "",
      nameUpdatedAt: Math.max(localNameTs, remoteNameTs),
      settingsUpdatedAt: Math.max(localSettingsTs, remoteSettingsTs),
    };
  }

  /* --------------------------------------------------- legacy transport */

  const legacyHeaders = () => ({
    apikey: cfg.anonKey,
    Authorization: `Bearer ${cfg.anonKey}`,
    "Content-Type": "application/json",
  });

  async function legacyRpc(fn, body) {
    const response = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: legacyHeaders(),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      if (response.status === 404) {
        throw new Error("Database not set up — run supabase-setup.sql");
      }
      throw new Error(`${fn} failed (${response.status}) ${text}`.trim());
    }
    const raw = await response.text();
    return raw ? JSON.parse(raw) : null;
  }

  /* ------------------------------------------------ cloudflare transport */

  async function probeCloudflare() {
    if (globalThis.location?.protocol === "file:") return null;
    if (!navigator.onLine) return null;
    try {
      const response = await fetch("/api/me", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) return null;
      const contentType = response.headers?.get?.("content-type") || "";
      if (contentType && !contentType.includes("application/json")) return null;
      const data = await response.json();
      if (data?.provider !== "cloudflare") return null;
      return data;
    } catch {
      return null;
    }
  }

  async function syncCloudflare(localState) {
    const response = await fetch("/api/sync", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-FAJT-Client": "1",
      },
      body: JSON.stringify({ state: localState }),
    });
    if (response.status === 401) {
      cloudUser = null;
      clearInterval(pollTimer);
      throw new Error("Session expired. Sign in again in Settings.");
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || `Sync failed (${response.status})`);
    }
    const data = await response.json();
    return data.state;
  }

  /* -------------------------------------------------------------- the loop */

  const store = () => globalThis.FAJTStore;
  const isConnected = () =>
    mode === "cloudflare" ? Boolean(cloudUser) : Boolean(mode === "supabase" && roomId && legacyConfigured);

  async function runReconcileOnce({ silent = false } = {}) {
    if (!isConnected()) return;
    if (!navigator.onLine) { setStatus("offline"); return; }
    if (!silent) setStatus("syncing");
    try {
      const local = store().get();
      if (mode === "cloudflare") {
        const merged = await syncCloudflare(local);
        if (JSON.stringify(merged) !== JSON.stringify(local)) {
          store().replace(merged);
        }
        setStatus("synced");
        return;
      }

      const remote = await legacyRpc("fajt_load", { room_id: roomId });
      const merged = mergeStates(local, remote);
      const changedLocally = JSON.stringify(merged) !== JSON.stringify(local);
      const changedRemotely = JSON.stringify(merged) !== JSON.stringify(remote);

      if (changedLocally) store().replace(merged);
      if (changedRemotely) await legacyRpc("fajt_save", { room_id: roomId, payload: merged });
      setStatus("synced");
    } catch (error) {
      setStatus("error", error.message);
    }
  }

  function reconcile({ silent = false } = {}) {
    if (!isConnected()) return Promise.resolve();
    if (activeReconcile) {
      queuedReconcile = true;
      queuedSilent = queuedSilent && silent;
      return activeReconcile;
    }

    activeReconcile = (async () => {
      try {
        await runReconcileOnce({ silent });
        while (queuedReconcile && isConnected()) {
          const nextSilent = queuedSilent;
          queuedReconcile = false;
          queuedSilent = true;
          await runReconcileOnce({ silent: nextSilent });
        }
      } finally {
        activeReconcile = null;
        queuedReconcile = false;
        queuedSilent = true;
      }
    })();

    return activeReconcile;
  }

  function pushSoon() {
    if (!isConnected()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => reconcile({ silent: true }), 600);
  }

  function startPolling(ms) {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") reconcile({ silent: true });
    }, ms);
  }

  /* ----------------------------------------------------------------- public */

  const api = {
    get mode() { return mode; },
    get user() { return cloudUser; },
    get legacyConfigured() { return legacyConfigured; },
    get configured() { return mode === "cloudflare" || legacyConfigured; },
    get status() { return status; },
    get statusDetail() { return statusDetail; },
    get connected() { return isConnected(); },

    onStatus(fn) { listeners.push(fn); fn(status, statusDetail); },

    notifyLocalChange() { pushSoon(); },

    /** Detect Cloudflare backend or restore legacy passcode session. */
    async restore() {
      const cf = await probeCloudflare();
      if (cf) {
        mode = "cloudflare";
        if (cf.authenticated && cf.user) {
          cloudUser = cf.user;
          startPolling(CLOUDFLARE_POLL_MS);
          await reconcile();
          return true;
        }
        cloudUser = null;
        setStatus("local");
        return false;
      }

      if (!legacyConfigured) { mode = "none"; setStatus("local"); return false; }
      mode = "supabase";
      const meta = readJSON(META_KEY, null);
      if (!meta?.roomId) { setStatus("local"); return false; }
      roomId = meta.roomId;
      startPolling(LEGACY_POLL_MS);
      await reconcile();
      return true;
    },

    /** Redirect to Cloudflare Worker Google OAuth start. */
    startGoogleSignIn() {
      if (globalThis.location) globalThis.location.assign("/auth/google");
    },

    /** Sign out of Cloudflare session (local hours stay on this device). */
    async signOut() {
      if (mode !== "cloudflare") { api.disconnect(); return; }
      try {
        await fetch("/auth/logout", {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-FAJT-Client": "1" },
        });
      } catch { /* clear client state even if offline */ }
      cloudUser = null;
      clearInterval(pollTimer);
      clearTimeout(pushTimer);
      setStatus("local");
    },

    /** Permanently erase Cloudflare account & cloud records (local hours stay on this device). */
    async deleteCloudAccount() {
      if (mode !== "cloudflare" || !cloudUser) throw new Error("Not signed in.");
      const response = await fetch("/api/account", {
        method: "DELETE",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-FAJT-Client": "1",
        },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Could not delete cloud account.");
      }
      cloudUser = null;
      clearInterval(pollTimer);
      clearTimeout(pushTimer);
      setStatus("local");
    },

    /** One-time import from a legacy Supabase passcode room into this device & Cloudflare account. */
    async importLegacyPasscode(passcode) {
      if (!legacyConfigured) throw new Error("Legacy sync is not configured.");
      if (!passcode || passcode.trim().length < 4) throw new Error("Use at least 4 characters.");
      const legacyId = await deriveRoomId(passcode);
      const remote = await legacyRpc("fajt_load", { room_id: legacyId });
      if (!remote || typeof remote !== "object") {
        throw new Error("No records found for that passcode.");
      }
      const local = store().get();
      const beforeDates = new Set((local.entries || []).map((e) => e.date));
      const merged = mergeStates(local, remote);
      const importedEntries = (merged.entries || []).filter((e) => !beforeDates.has(e.date)).length;
      store().update(merged);
      if (mode === "cloudflare" && cloudUser) {
        await reconcile();
      }
      return { importedEntries, totalEntries: (merged.entries || []).length };
    },

    /** Legacy passcode connect (used only when Cloudflare backend is not active). */
    async connect(passcode) {
      if (!legacyConfigured) throw new Error("Supabase is not configured yet — see config.js");
      if (!passcode || passcode.trim().length < 4) throw new Error("Use at least 4 characters.");
      mode = "supabase";
      roomId = await deriveRoomId(passcode);
      writeJSON(META_KEY, { roomId, joinedAt: Date.now() });
      startPolling(LEGACY_POLL_MS);
      await reconcile();
      if (status === "error") throw new Error(statusDetail || "Could not reach the server.");
      return true;
    },

    /** Forget legacy passcode on this device. Cloud data is untouched. */
    disconnect() {
      roomId = null;
      localStorage.removeItem(META_KEY);
      clearInterval(pollTimer);
      clearTimeout(pushTimer);
      setStatus("local");
    },

    refresh() { return reconcile(); },
  };

  globalThis.FAJTSync = api;

  addEventListener("online", () => reconcile({ silent: true }));
  addEventListener("offline", () => setStatus("offline"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reconcile({ silent: true });
  });
})();
