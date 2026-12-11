import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCES = ["./calculations.js", "./operations.js", "./store.js", "./sync.js"]
  .map((f) => readFileSync(new URL(f, import.meta.url), "utf8"));
const LOCAL_KEY = "fajt-hours-v1";

/** A fake browser: its own localStorage, its own copy of sync.js. */
function makeDevice(name, server) {
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  const sandbox = {
    localStorage,
    navigator: { onLine: true },
    document: { visibilityState: "hidden", addEventListener() {} },
    addEventListener() {},
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    TextEncoder, Date,
    crypto: globalThis.crypto,
    console,
    FAJT_CONFIG: { url: "https://example.test", anonKey: "key" },
    // Route all network through the shared in-memory "server".
    fetch: async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.endsWith("/fajt_load")) {
        const data = server.rows.get(body.room_id) ?? null;
        return { ok: true, status: 200, text: async () => JSON.stringify(data) };
      }
      if (url.endsWith("/fajt_save")) {
        server.writes.push(name);
        server.rows.set(body.room_id, body.payload);
        return { ok: true, status: 200, text: async () => "" };
      }
      throw new Error(`unexpected url ${url}`);
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  SOURCES.forEach((src) => vm.runInContext(src, sandbox));

  const sync = sandbox.FAJTSync;
  return {
    name,
    sync,
    read: () => JSON.parse(localStorage.getItem(LOCAL_KEY) || "null"),
    /** Like app.js: build a new state, hand it to the store, then sync. */
    async save(mutate) {
      const state = JSON.parse(JSON.stringify(sandbox.FAJTStore.get()));
      mutate(state);
      sandbox.FAJTStore.update(state);
      await sync.refresh();
    },
    setOnline(value) { sandbox.navigator.onLine = value; },
  };
}

const entry = (date, minutes) => ({ date, start: "09:00", end: "17:00", minutes });
const dates = (state) => (state.entries || []).map((e) => e.date).sort();

test("a second device picks up records from the first", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);
  const mac = makeDevice("mac", server);

  await phone.sync.connect("pineapple");
  await phone.save((s) => s.entries.push(entry("2026-07-20", 480)));

  await mac.sync.connect("pineapple");
  assert.deepEqual(dates(mac.read()), ["2026-07-20"]);
});

test("a different passcode gets a completely separate record", async () => {
  const server = { rows: new Map(), writes: [] };
  const mine = makeDevice("mine", server);
  const theirs = makeDevice("theirs", server);

  await mine.sync.connect("pineapple");
  await mine.save((s) => s.entries.push(entry("2026-07-20", 480)));

  await theirs.sync.connect("watermelon");
  assert.deepEqual(dates(theirs.read() || { entries: [] }), []);
});

test("edits made offline on both devices survive — no data eaten", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);
  const mac = makeDevice("mac", server);

  await phone.sync.connect("pineapple");
  await mac.sync.connect("pineapple");

  phone.setOnline(false);
  mac.setOnline(false);
  await phone.save((s) => s.entries.push(entry("2026-07-20", 480)));
  await mac.save((s) => s.entries.push(entry("2026-07-21", 300)));

  phone.setOnline(true);
  mac.setOnline(true);
  await phone.sync.refresh();
  await mac.sync.refresh();
  await phone.sync.refresh();

  assert.deepEqual(dates(phone.read()), ["2026-07-20", "2026-07-21"]);
  assert.deepEqual(dates(mac.read()), ["2026-07-20", "2026-07-21"]);
});

test("the same day edited on both devices — the later edit wins", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);
  const mac = makeDevice("mac", server);

  await phone.sync.connect("pineapple");
  await phone.save((s) => s.entries.push(entry("2026-07-20", 480)));
  await mac.sync.connect("pineapple");

  mac.setOnline(false);
  await new Promise((r) => setTimeout(r, 5));
  await mac.save((s) => { s.entries[0].minutes = 600; });
  mac.setOnline(true);
  await mac.sync.refresh();
  await phone.sync.refresh();

  assert.equal(phone.read().entries[0].minutes, 600);
});

test("a deleted day stays deleted instead of coming back from the cloud", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);
  const mac = makeDevice("mac", server);

  await phone.sync.connect("pineapple");
  await phone.save((s) => s.entries.push(entry("2026-07-20", 480)));
  await mac.sync.connect("pineapple");
  assert.deepEqual(dates(mac.read()), ["2026-07-20"]);

  await new Promise((r) => setTimeout(r, 5));
  await phone.save((s) => { s.entries = s.entries.filter((e) => e.date !== "2026-07-20"); });
  await mac.sync.refresh();

  assert.deepEqual(dates(mac.read()), []);
});

test("settings and opening balances sync too", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);
  const mac = makeDevice("mac", server);

  await phone.sync.connect("pineapple");
  await phone.save((s) => {
    s.openingBalances["2026-07-16_2026-07-31"] = 125;
    s.cycleSettings["2026-07-16_2026-07-31"] = { nonWorkingDays: [1, 5] };
  });

  await mac.sync.connect("pineapple");
  assert.equal(mac.read().openingBalances["2026-07-16_2026-07-31"], 125);
  assert.deepEqual(mac.read().cycleSettings["2026-07-16_2026-07-31"].nonWorkingDays, [1, 5]);
});

test("the user's name syncs to a device that never set one", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);
  const mac = makeDevice("mac", server);

  await phone.sync.connect("pineapple");
  await phone.save((s) => { s.name = "Darren"; });

  await mac.sync.connect("pineapple");
  assert.equal(mac.read().name, "Darren");
});

test("offline saves keep working with no server at all", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);

  await phone.sync.connect("pineapple");
  phone.setOnline(false);
  await phone.save((s) => s.entries.push(entry("2026-07-20", 480)));

  assert.deepEqual(dates(phone.read()), ["2026-07-20"]);
  assert.equal(phone.sync.status, "offline");
});

test("offline edits to different pay cycles' settings and opening balances both survive", async () => {
  const server = { rows: new Map(), writes: [] };
  const phone = makeDevice("phone", server);
  const mac = makeDevice("mac", server);

  await phone.sync.connect("pineapple");
  await mac.sync.connect("pineapple");

  phone.setOnline(false);
  mac.setOnline(false);
  await phone.save((s) => {
    s.openingBalances["2026-07-01_2026-07-15"] = 90;
    s.cycleSettings["2026-07-01_2026-07-15"] = { nonWorkingDays: [3] };
  });
  await new Promise((r) => setTimeout(r, 5));
  await mac.save((s) => {
    s.openingBalances["2026-07-16_2026-07-31"] = 180;
    s.cycleSettings["2026-07-16_2026-07-31"] = { nonWorkingDays: [5] };
  });

  phone.setOnline(true);
  mac.setOnline(true);
  await phone.sync.refresh();
  await mac.sync.refresh();
  await phone.sync.refresh();

  assert.equal(phone.read().openingBalances["2026-07-01_2026-07-15"], 90);
  assert.equal(phone.read().openingBalances["2026-07-16_2026-07-31"], 180);
  assert.deepEqual(mac.read().cycleSettings["2026-07-01_2026-07-15"].nonWorkingDays, [3]);
  assert.deepEqual(mac.read().cycleSettings["2026-07-16_2026-07-31"].nonWorkingDays, [5]);
});

test("concurrent reconcile calls serialize instead of overlapping network requests", async () => {
  let activeCalls = 0;
  let maxConcurrent = 0;
  const rows = new Map();
  const storeMap = new Map();
  const localStorage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k),
  };
  const sandbox = {
    localStorage,
    navigator: { onLine: true },
    document: { visibilityState: "hidden", addEventListener() {} },
    addEventListener() {},
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    TextEncoder, Date, crypto: globalThis.crypto, console,
    FAJT_CONFIG: { url: "https://example.test", anonKey: "key" },
    fetch: async (url, options) => {
      activeCalls++;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      await new Promise((r) => setTimeout(r, 15));
      const body = JSON.parse(options.body);
      try {
        if (url.endsWith("/fajt_load")) {
          return { ok: true, status: 200, text: async () => JSON.stringify(rows.get(body.room_id) ?? null) };
        }
        rows.set(body.room_id, body.payload);
        return { ok: true, status: 200, text: async () => "" };
      } finally {
        activeCalls--;
      }
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  SOURCES.forEach((src) => vm.runInContext(src, sandbox));

  await sandbox.FAJTSync.connect("pineapple");
  await Promise.all([
    sandbox.FAJTSync.refresh(),
    sandbox.FAJTSync.refresh(),
    sandbox.FAJTSync.refresh(),
  ]);
  assert.equal(maxConcurrent, 1);
});

test("sync.js auto-detects Cloudflare backend via /api/me, syncs with X-FAJT-Client, imports legacy room, and deletes cloud account", async () => {
  const storeMap = new Map();
  const localStorage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k),
  };
  let cloudState = {
    version: 1,
    name: "Alex",
    entries: [{ id: "e1", date: "2026-12-10", clockIn: 480, clockOut: 1020, netMinutes: 510 }],
    entryStamps: { "2026-12-10": 1000 },
    deletedEntries: {},
    openingBalances: {},
    cycleSettings: {},
  };
  let deleted = false;
  let sawClientHeader = false;

  const sandbox = {
    localStorage,
    location: { protocol: "https:" },
    navigator: { onLine: true },
    document: { visibilityState: "hidden", addEventListener() {} },
    addEventListener() {},
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    TextEncoder, Date, crypto: globalThis.crypto, console,
    FAJT_CONFIG: { url: "https://legacy.supabase.test", anonKey: "anon" },
    fetch: async (url, options = {}) => {
      if (url === "/api/me") {
        return {
          ok: true, status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({ provider: "cloudflare", authenticated: true, user: { email: "alex@example.com", displayName: "Alex" } }),
        };
      }
      if (url === "/api/sync") {
        sawClientHeader = options.headers?.["X-FAJT-Client"] === "1";
        const body = JSON.parse(options.body);
        const mergedDates = new Map(cloudState.entries.map((e) => [e.date, e]));
        for (const e of body.state.entries || []) mergedDates.set(e.date, e);
        cloudState = { ...cloudState, entries: [...mergedDates.values()] };
        return { ok: true, status: 200, json: async () => ({ state: cloudState }) };
      }
      if (url === "/api/account" && options.method === "DELETE") {
        assert.equal(options.headers?.["X-FAJT-Client"], "1");
        assert.equal(JSON.parse(options.body).confirm, "DELETE");
        deleted = true;
        return { ok: true, status: 200, json: async () => ({ deleted: true }) };
      }
      if (String(url).endsWith("/fajt_load")) {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({
            entries: [{ id: "old1", date: "2026-12-08", clockIn: 480, clockOut: 1020, netMinutes: 510 }],
            entryStamps: { "2026-12-08": 500 },
          }),
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  SOURCES.forEach((src) => vm.runInContext(src, sandbox));

  const restored = await sandbox.FAJTSync.restore();
  assert.equal(restored, true);
  assert.equal(sandbox.FAJTSync.mode, "cloudflare");
  assert.equal(sandbox.FAJTSync.user.email, "alex@example.com");
  assert.equal(sawClientHeader, true);
  assert.deepEqual(dates(JSON.parse(localStorage.getItem(LOCAL_KEY))), ["2026-12-10"]);

  const imported = await sandbox.FAJTSync.importLegacyPasscode("oldpass");
  assert.equal(imported.importedEntries, 1);
  assert.deepEqual(dates(JSON.parse(localStorage.getItem(LOCAL_KEY))), ["2026-12-08", "2026-12-10"]);

  await sandbox.FAJTSync.deleteCloudAccount();
  assert.equal(deleted, true);
  assert.equal(sandbox.FAJTSync.connected, false);
});


