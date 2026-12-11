import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleRequest } from "./worker/index.js";
import { cleanupExpiredRecords } from "./worker/auth.js";
import { createRateLimiter, RATE_LIMITS } from "./worker/rate-limit.js";

const SCHEMA_SQL = readFileSync(new URL("./worker/schema.sql", import.meta.url), "utf8");
const ORIGIN = "https://fajt.example";

/**
 * Real SQLite adapter implementing the Cloudflare D1 prepared-statement API
 * (prepare/bind/first/all/run/batch) so tests exercise real SQL & foreign keys.
 */
function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA_SQL);

  const wrap = (sql, params = []) => ({
    bind: (...next) => wrap(sql, next),
    first: async () => db.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...params) }),
    run: async () => { db.prepare(sql).run(...params); return { success: true }; },
    _exec: () => db.prepare(sql).run(...params),
  });

  return {
    raw: db,
    prepare: (sql) => wrap(sql),
    batch: async (stmts) => {
      db.exec("BEGIN");
      try {
        for (const s of stmts) s._exec();
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return [];
    },
  };
}

function makeEnv(db) {
  return {
    DB: db,
    GOOGLE_CLIENT_ID: "test-google-client-id",
    GOOGLE_CLIENT_SECRET: "test-google-client-secret",
    ASSETS: {
      fetch: async () => new Response("<!doctype html><html></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }),
    },
  };
}

function extractCookies(response) {
  const raw = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const map = {};
  for (const line of raw) {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq !== -1) map[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return { raw, map };
}

/** Complete the full OAuth PKCE flow for a simulated Google user and return their session cookie. */
async function signInUser(env, { sub, email, givenName }) {
  const startRes = await handleRequest(new Request(`${ORIGIN}/auth/google`), env);
  assert.equal(startRes.status, 302);
  const startUrl = new URL(startRes.headers.get("Location"));
  const state = startUrl.searchParams.get("state");
  const challenge = startUrl.searchParams.get("code_challenge");
  assert.ok(state && challenge);
  assert.equal(startUrl.searchParams.get("code_challenge_method"), "S256");

  const { map: startCookies, raw: startRaw } = extractCookies(startRes);
  assert.ok(startCookies["__Host-fajt_oauth"], "HTTPS sets __Host- OAuth state cookie");
  assert.match(startRaw[0], /HttpOnly/);
  assert.match(startRaw[0], /Secure/);
  assert.match(startRaw[0], /SameSite=Lax/);

  const fakeFetch = async (url, init) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      const params = new URLSearchParams(init.body);
      assert.equal(params.get("client_secret"), "test-google-client-secret");
      assert.ok(params.get("code_verifier"), "PKCE code_verifier is sent on token exchange");
      return new Response(JSON.stringify({ access_token: `tok-${sub}` }), { status: 200 });
    }
    if (String(url).includes("openidconnect.googleapis.com/v1/userinfo")) {
      return new Response(JSON.stringify({
        sub,
        email,
        email_verified: true,
        given_name: givenName,
      }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const cbReq = new Request(`${ORIGIN}/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(state)}`, {
    headers: {
      Cookie: `__Host-fajt_oauth=${startCookies["__Host-fajt_oauth"]}`,
      "Sec-Fetch-Site": "cross-site",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
    },
  });
  const cbRes = await handleRequest(cbReq, env, { fetchImpl: fakeFetch });
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get("Location"), `${ORIGIN}/?signed_in=1`);

  const { map: cbCookies, raw: cbRaw } = extractCookies(cbRes);
  const sessionVal = cbCookies["__Host-fajt_session"];
  assert.ok(sessionVal, "HTTPS sets __Host- session cookie");
  assert.ok(cbRaw.some((c) => c.startsWith("__Host-fajt_session=") && c.includes("HttpOnly") && c.includes("Secure")));

  return { cookie: `__Host-fajt_session=${sessionVal}`, state, oauthCookie: `__Host-fajt_oauth=${startCookies["__Host-fajt_oauth"]}` };
}

test("unauthenticated requests to protected API routes return 401 and /api/me reports false", async () => {
  const env = makeEnv(makeD1());

  const meRes = await handleRequest(new Request(`${ORIGIN}/api/me`), env);
  assert.equal(meRes.status, 200);
  assert.deepEqual(await meRes.json(), { authenticated: false, provider: "cloudflare" });

  const stateRes = await handleRequest(new Request(`${ORIGIN}/api/state`), env);
  assert.equal(stateRes.status, 401);

  const syncRes = await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ state: { entries: [] } }),
  }), env);
  assert.equal(syncRes.status, 401);

  const delRes = await handleRequest(new Request(`${ORIGIN}/api/account`, {
    method: "DELETE",
    headers: { Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: "DELETE" }),
  }), env);
  assert.equal(delRes.status, 401);
});

test("OAuth callback blocks Login CSRF (mismatched state) and state replay attacks", async () => {
  const env = makeEnv(makeD1());
  const session = await signInUser(env, { sub: "g-alice", email: "alice@example.com", givenName: "Alice" });

  // Replaying the exact same state + cookie must fail because oauth_states is single-use.
  const replayRes = await handleRequest(new Request(
    `${ORIGIN}/auth/google/callback?code=code-2&state=${encodeURIComponent(session.state)}`,
    { headers: { Cookie: session.oauthCookie } }
  ), env);
  assert.equal(replayRes.status, 302);
  assert.match(replayRes.headers.get("Location"), /auth_error=expired_state/);

  // Mismatched cookie vs query state fails immediately.
  const csrfRes = await handleRequest(new Request(
    `${ORIGIN}/auth/google/callback?code=code-3&state=attacker-state`,
    { headers: { Cookie: "__Host-fajt_oauth=victim-state" } }
  ), env);
  assert.equal(csrfRes.status, 302);
  assert.match(csrfRes.headers.get("Location"), /auth_error=invalid_state/);
});

test("cross-user isolation: User A and User B can never read, overwrite, or delete each other's hours", async () => {
  const env = makeEnv(makeD1());
  const alice = await signInUser(env, { sub: "g-alice", email: "alice@example.com", givenName: "Alice" });
  const bob = await signInUser(env, { sub: "g-bob", email: "bob@example.com", givenName: "Bob" });

  // Alice saves her work entry and cycle settings.
  const aliceSync = await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Cookie: alice.cookie, Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({
      state: {
        name: "Alice",
        nameUpdatedAt: 1000,
        entries: [{ id: "e1", date: "2026-12-10", clockIn: 480, clockOut: 1020 }],
        entryStamps: { "2026-12-10": 1000 },
        openingBalances: { "2026-12-01_2026-12-15": 120 },
        openingBalanceStamps: { "2026-12-01_2026-12-15": 1000 },
        cycleSettings: { "2026-12-01_2026-12-15": { nonWorkingDays: [3] } },
        cycleSettingsStamps: { "2026-12-01_2026-12-15": 1000 },
      },
    }),
  }), env);
  assert.equal(aliceSync.status, 200);
  const aliceData = (await aliceSync.json()).state;
  assert.equal(aliceData.entries.length, 1);
  assert.equal(aliceData.entries[0].netMinutes, 510);

  // Bob fetches his state -> completely isolated (0 entries, no Alice data).
  const bobStateRes = await handleRequest(new Request(`${ORIGIN}/api/state`, {
    headers: { Cookie: bob.cookie },
  }), env);
  assert.equal(bobStateRes.status, 200);
  const bobState = (await bobStateRes.json()).state;
  assert.deepEqual(bobState.entries, []);
  assert.deepEqual(bobState.openingBalances, {});
  assert.equal(bobState.name, "Bob");

  // Bob sends a tombstone for Alice's date and deletes his own account -> Alice's records remain untouched!
  await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Cookie: bob.cookie, Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({
      state: { entries: [], deletedEntries: { "2026-12-10": 999999999 } },
    }),
  }), env);

  const bobDel = await handleRequest(new Request(`${ORIGIN}/api/account`, {
    method: "DELETE",
    headers: { Cookie: bob.cookie, Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: "DELETE" }),
  }), env);
  assert.equal(bobDel.status, 200);

  // Verify Alice still has 100% of her records intact.
  const aliceAfter = await (await handleRequest(new Request(`${ORIGIN}/api/state`, {
    headers: { Cookie: alice.cookie },
  }), env)).json();
  assert.equal(aliceAfter.state.entries.length, 1);
  assert.equal(aliceAfter.state.entries[0].date, "2026-12-10");
  assert.equal(aliceAfter.state.openingBalances["2026-12-01_2026-12-15"], 120);
});

test("server-side sync merges offline edits across different days and different pay cycles", async () => {
  const env = makeEnv(makeD1());
  const alice = await signInUser(env, { sub: "g-alice", email: "alice@example.com", givenName: "Alice" });

  // Device 1 pushes Dec 10 + Cycle 1 opening balance.
  await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Cookie: alice.cookie, Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({
      state: {
        name: "Alice",
        entries: [{ id: "e1", date: "2026-12-10", clockIn: 480, clockOut: 1020 }],
        entryStamps: { "2026-12-10": 1000 },
        openingBalances: { "2026-12-01_2026-12-15": 60 },
        openingBalanceStamps: { "2026-12-01_2026-12-15": 1000 },
      },
    }),
  }), env);

  // Device 2 (offline) pushes Dec 11 + Cycle 2 settings without knowing about Device 1 yet.
  const mergedRes = await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Cookie: alice.cookie, Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({
      state: {
        name: "Alice",
        entries: [{ id: "e2", date: "2026-12-11", clockIn: 510, clockOut: 1050 }],
        entryStamps: { "2026-12-11": 2000 },
        cycleSettings: { "2026-12-16_2026-12-31": { nonWorkingDays: [5] } },
        cycleSettingsStamps: { "2026-12-16_2026-12-31": 2000 },
      },
    }),
  }), env);

  assert.equal(mergedRes.status, 200);
  const merged = (await mergedRes.json()).state;
  assert.deepEqual(merged.entries.map((e) => e.date), ["2026-12-10", "2026-12-11"]);
  assert.equal(merged.openingBalances["2026-12-01_2026-12-15"], 60);
  assert.deepEqual(merged.cycleSettings["2026-12-16_2026-12-31"].nonWorkingDays, [5]);
});

test("CSRF, Fetch Metadata, and input validation reject malicious requests", async () => {
  const env = makeEnv(makeD1());
  const alice = await signInUser(env, { sub: "g-alice", email: "alice@example.com", givenName: "Alice" });

  // Cross-site Fetch Metadata blocked before auth.
  const crossSite = await handleRequest(new Request(`${ORIGIN}/api/state`, {
    headers: { Cookie: alice.cookie, "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors" },
  }), env);
  assert.equal(crossSite.status, 403);

  // Missing X-FAJT-Client custom header blocked.
  const noHeader = await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Cookie: alice.cookie, Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ state: { entries: [] } }),
  }), env);
  assert.equal(noHeader.status, 403);

  // Wrong Origin blocked.
  const badOrigin = await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Cookie: alice.cookie, Origin: "https://evil.example", "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ state: { entries: [] } }),
  }), env);
  assert.equal(badOrigin.status, 403);

  // Invalid entry times rejected with 400.
  const badTimes = await handleRequest(new Request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Cookie: alice.cookie, Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ state: { entries: [{ date: "2026-12-10", clockIn: 600, clockOut: 500 }] } }),
  }), env);
  assert.equal(badTimes.status, 400);

  // Account deletion without exact confirmation string rejected with 400.
  const badDel = await handleRequest(new Request(`${ORIGIN}/api/account`, {
    method: "DELETE",
    headers: { Cookie: alice.cookie, Origin: ORIGIN, "X-FAJT-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: "nope" }),
  }), env);
  assert.equal(badDel.status, 400);
});

test("logout revokes D1 session immediately and responses include strict security headers", async () => {
  const db = makeD1();
  const env = makeEnv(db);
  const alice = await signInUser(env, { sub: "g-alice", email: "alice@example.com", givenName: "Alice" });

  // Static page gets security headers.
  const htmlRes = await handleRequest(new Request(`${ORIGIN}/`), env);
  assert.equal(htmlRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(htmlRes.headers.get("X-Frame-Options"), "DENY");
  assert.equal(htmlRes.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(htmlRes.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  assert.match(htmlRes.headers.get("Strict-Transport-Security"), /max-age=31536000/);

  // Logout deletes session row and sends Clear-Site-Data for cookies.
  const logoutRes = await handleRequest(new Request(`${ORIGIN}/auth/logout`, {
    method: "POST",
    headers: { Cookie: alice.cookie, Origin: ORIGIN, "X-FAJT-Client": "1" },
  }), env);
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutRes.headers.get("Clear-Site-Data"), '"cookies"');
  assert.equal(logoutRes.headers.get("Cache-Control"), "no-store");

  // Reusing the logged-out cookie is rejected with 401.
  const afterRes = await handleRequest(new Request(`${ORIGIN}/api/state`, {
    headers: { Cookie: alice.cookie },
  }), env);
  assert.equal(afterRes.status, 401);
});

test("rate limiter blocks abusive bursts with 429 + Retry-After, isolates IPs, and resets after window", async () => {
  const db = makeD1();
  const env = makeEnv(db);
  const limiter = createRateLimiter();
  const baseNow = 1_765_000_000_000;

  // Exhaust auth bucket for IP 203.0.113.10
  for (let i = 0; i < RATE_LIMITS.auth.limit; i++) {
    const res = await handleRequest(
      new Request(`${ORIGIN}/auth/google`, { headers: { "CF-Connecting-IP": "203.0.113.10" } }),
      env,
      { now: baseNow + i * 100, rateLimiter: limiter }
    );
    assert.equal(res.status, 302);
  }

  // Next request from same IP is rate-limited with 429 + Retry-After
  const blocked = await handleRequest(
    new Request(`${ORIGIN}/auth/google`, { headers: { "CF-Connecting-IP": "203.0.113.10" } }),
    env,
    { now: baseNow + 5000, rateLimiter: limiter }
  );
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("Retry-After")) >= 1);
  assert.equal(blocked.headers.get("Cache-Control"), "no-store");

  // A different IP is unaffected
  const otherIp = await handleRequest(
    new Request(`${ORIGIN}/auth/google`, { headers: { "CF-Connecting-IP": "198.51.100.42" } }),
    env,
    { now: baseNow + 5000, rateLimiter: limiter }
  );
  assert.equal(otherIp.status, 302);

  // Original IP succeeds again once the sliding window passes
  const recovered = await handleRequest(
    new Request(`${ORIGIN}/auth/google`, { headers: { "CF-Connecting-IP": "203.0.113.10" } }),
    env,
    { now: baseNow + RATE_LIMITS.auth.windowMs + 5000, rateLimiter: limiter }
  );
  assert.equal(recovered.status, 302);
});

test("GET /api/health returns 200 with zero PII when D1 is reachable and 503 when DB is unavailable", async () => {
  const db = makeD1();
  const env = makeEnv(db);

  const okRes = await handleRequest(new Request(`${ORIGIN}/api/health`), env);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("Cache-Control"), "no-store");
  assert.equal(okRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.deepEqual(await okRes.json(), { ok: true, database: "ok", authConfigured: true });

  const brokenRes = await handleRequest(new Request(`${ORIGIN}/api/health`), { ...env, DB: null });
  assert.equal(brokenRes.status, 503);
  assert.deepEqual(await brokenRes.json(), { ok: false, database: "unconfigured" });
});

test("cleanupExpiredRecords prunes expired sessions and oauth_states while preserving active sessions", async () => {
  const db = makeD1();
  const env = makeEnv(db);
  const now = 1_765_000_000_000;

  db.raw.prepare(
    "INSERT INTO users (id, google_sub, email, display_name, name_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)"
  ).run("u1", "sub-1", "alice@example.com", "Alice", now, now);

  db.raw.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)"
  ).run("expired-sess", "u1", now - 20_000, now - 1000, now - 5000);

  db.raw.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)"
  ).run("active-sess", "u1", now, now + 60_000, now);

  db.raw.prepare(
    "INSERT INTO oauth_states (state_hash, code_verifier, expires_at) VALUES (?, ?, ?)"
  ).run("expired-state", "v1", now - 500);

  db.raw.prepare(
    "INSERT INTO oauth_states (state_hash, code_verifier, expires_at) VALUES (?, ?, ?)"
  ).run("active-state", "v2", now + 60_000);

  await cleanupExpiredRecords(env, now);

  const sessions = db.raw.prepare("SELECT token_hash FROM sessions").all();
  const states = db.raw.prepare("SELECT state_hash FROM oauth_states").all();
  assert.deepEqual(sessions.map((r) => r.token_hash), ["active-sess"]);
  assert.deepEqual(states.map((r) => r.state_hash), ["active-state"]);
});
