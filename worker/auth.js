/**
 * Google OAuth 2.0 (Authorization Code + PKCE S256 + state cookie) and
 * D1-backed session management for FAJT Hours Tracking.
 *
 * Zero passwords are stored. Google verifies user identity and account
 * recovery; we map verified Google `sub` -> internal UUID `users.id`.
 */

import {
  OAUTH_TTL_SECONDS,
  SESSION_TTL_SECONDS,
  applySecurityHeaders,
  checkMutationCsrf,
  clearCookie,
  cookieNames,
  isSecureRequest,
  jsonResponse,
  parseCookies,
  randomToken,
  serializeCookie,
  sha256Base64Url,
  sha256Hex,
} from "./security.js";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

function redirectUrl(request, path) {
  const url = new URL(request.url);
  return `${url.origin}${path}`;
}

export function authConfigured(env) {
  return Boolean(env?.DB && env?.GOOGLE_CLIENT_ID && env?.GOOGLE_CLIENT_SECRET);
}

/**
 * Look up the currently authenticated user from the HttpOnly session cookie.
 * Returns `{ id, email, displayName, nameUpdatedAt, tokenHash }` or null.
 */
export async function getSessionUser(request, env, now = Date.now()) {
  if (!env?.DB) return null;
  const names = cookieNames(request);
  const cookies = parseCookies(request);
  const rawToken = cookies[names.session];
  if (!rawToken || rawToken.length < 24) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.expires_at, u.id, u.email, u.display_name, u.name_updated_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`
  ).bind(tokenHash).first();

  if (!row) return null;
  if (Number(row.expires_at) <= now) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || "",
    nameUpdatedAt: Number(row.name_updated_at || 0),
    tokenHash: row.token_hash,
  };
}

/** GET /auth/google — start Google OAuth 2.0 + PKCE flow. */
export async function handleGoogleStart(request, env, now = Date.now()) {
  const isHttps = isSecureRequest(request);
  if (!authConfigured(env)) {
    return jsonResponse({ error: "Google Sign-In is not configured on this server." }, { status: 503, isHttps });
  }

  const state = randomToken(32);
  const codeVerifier = randomToken(32);
  const stateHash = await sha256Hex(state);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const expiresAt = now + OAUTH_TTL_SECONDS * 1000;

  // Opportunistically clean expired OAuth states and sessions.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare(
      "INSERT INTO oauth_states (state_hash, code_verifier, expires_at) VALUES (?, ?, ?)"
    ).bind(stateHash, codeVerifier, expiresAt),
  ]);

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUrl(request, "/auth/google/callback"),
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });

  const names = cookieNames(request);
  const headers = new Headers({
    Location: `${GOOGLE_AUTH_URL}?${params.toString()}`,
    "Set-Cookie": serializeCookie(names.oauth, state, { maxAge: OAUTH_TTL_SECONDS, secure: isHttps }),
  });

  return applySecurityHeaders(new Response(null, { status: 302, headers }), { isApi: true, isHttps });
}

/** GET /auth/google/callback — verify state, exchange code, create D1 session. */
export async function handleGoogleCallback(request, env, { fetchImpl = fetch, now = Date.now() } = {}) {
  const isHttps = isSecureRequest(request);
  const names = cookieNames(request);
  const clearOAuth = clearCookie(names.oauth, { secure: isHttps });

  const failRedirect = (reason) => {
    const headers = new Headers({
      Location: redirectUrl(request, `/?auth_error=${encodeURIComponent(reason)}`),
      "Set-Cookie": clearOAuth,
    });
    return applySecurityHeaders(new Response(null, { status: 302, headers }), { isApi: true, isHttps });
  };

  if (!authConfigured(env)) return failRedirect("not_configured");

  const url = new URL(request.url);
  if (url.searchParams.get("error")) return failRedirect("cancelled");

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = parseCookies(request);
  const cookieState = cookies[names.oauth];

  // Bind OAuth callback to the browser that started the login (prevents Login CSRF).
  if (!code || !state || !cookieState || state !== cookieState) {
    return failRedirect("invalid_state");
  }

  const stateHash = await sha256Hex(state);
  const stored = await env.DB.prepare(
    "SELECT code_verifier, expires_at FROM oauth_states WHERE state_hash = ?"
  ).bind(stateHash).first();

  // Single-use state: delete immediately before any network exchange.
  await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ?").bind(stateHash).run();

  if (!stored || Number(stored.expires_at) <= now) {
    return failRedirect("expired_state");
  }

  // Exchange authorization code + PKCE verifier with Google.
  const tokenRes = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUrl(request, "/auth/google/callback"),
      grant_type: "authorization_code",
      code_verifier: stored.code_verifier,
    }).toString(),
  });

  if (!tokenRes.ok) return failRedirect("token_exchange_failed");
  const tokenData = await tokenRes.json().catch(() => null);
  const accessToken = tokenData?.access_token;
  if (!accessToken) return failRedirect("token_missing");

  // Fetch verified identity from Google's OIDC userinfo endpoint.
  const userRes = await fetchImpl(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!userRes.ok) return failRedirect("userinfo_failed");
  const profile = await userRes.json().catch(() => null);

  if (!profile?.sub || !profile?.email || profile.email_verified === false) {
    return failRedirect("unverified_account");
  }

  const googleSub = String(profile.sub);
  const email = String(profile.email).trim().toLowerCase();
  const givenName = String(profile.given_name || profile.name || "").trim().slice(0, 30);

  let user = await env.DB.prepare(
    "SELECT id, display_name FROM users WHERE google_sub = ?"
  ).bind(googleSub).first();

  if (!user) {
    const userId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO users (id, google_sub, email, display_name, name_updated_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(userId, googleSub, email, givenName, givenName ? now : 0, now, now).run();
    user = { id: userId, display_name: givenName };
  } else {
    await env.DB.prepare(
      "UPDATE users SET email = ?, updated_at = ? WHERE id = ?"
    ).bind(email, now, user.id).run();
  }

  const sessionToken = randomToken(32);
  const sessionHash = await sha256Hex(sessionToken);
  const sessionExpires = now + SESSION_TTL_SECONDS * 1000;

  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(sessionHash, user.id, now, sessionExpires, now).run();

  const headers = new Headers({
    Location: redirectUrl(request, "/?signed_in=1"),
  });
  headers.append("Set-Cookie", clearOAuth);
  headers.append(
    "Set-Cookie",
    serializeCookie(names.session, sessionToken, { maxAge: SESSION_TTL_SECONDS, secure: isHttps })
  );

  return applySecurityHeaders(new Response(null, { status: 302, headers }), { isApi: true, isHttps });
}

/** Remove expired OAuth states and sessions so D1 stays lean. */
export async function cleanupExpiredRecords(env, now = Date.now()) {
  if (!env?.DB) return;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
  ]);
}

/** POST /auth/logout — revoke the current session row and clear cookie. */
export async function handleLogout(request, env, now = Date.now()) {
  const isHttps = isSecureRequest(request);
  if (!checkMutationCsrf(request)) {
    return jsonResponse({ error: "Forbidden" }, { status: 403, isHttps });
  }

  const user = await getSessionUser(request, env, now);
  if (user) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.tokenHash),
      env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
      env.DB.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(now),
    ]);
  }

  const names = cookieNames(request);
  return jsonResponse(
    { ok: true },
    {
      isHttps,
      headers: {
        "Set-Cookie": clearCookie(names.session, { secure: isHttps }),
        // Clear cookies only; keep localStorage intact so offline local hours stay on the device.
        "Clear-Site-Data": '"cookies"',
      },
    }
  );
}
