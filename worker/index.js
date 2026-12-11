/**
 * FAJT Hours Tracking — Cloudflare Worker entry point.
 *
 * Routes:
 *   GET    /auth/google           Start Google OAuth 2.0 + PKCE login
 *   GET    /auth/google/callback  Complete OAuth, create D1 session cookie
 *   POST   /auth/logout           Revoke session and clear cookie
 *   GET    /api/health            Privacy-safe health check (no PII)
 *   GET    /api/me                Current authentication status
 *   GET    /api/state             Fetch authenticated user's records
 *   POST   /api/sync              Validate & merge authenticated user's records
 *   DELETE /api/account           Delete authenticated user & all cloud records
 *   *                             Static PWA assets with security headers
 */

import { authConfigured, cleanupExpiredRecords, handleGoogleCallback, handleGoogleStart, handleLogout } from "./auth.js";
import { clientIpKey, defaultRateLimiter } from "./rate-limit.js";
import { applySecurityHeaders, checkFetchMetadata, isSecureRequest, jsonResponse } from "./security.js";
import { handleDeleteAccount, handleGetState, handleMe, handleSync } from "./sync.js";

function rateLimitBucket(path, method) {
  if (path === "/auth/google" || path === "/auth/google/callback" || path === "/auth/logout") {
    return "auth";
  }
  if ((path === "/api/sync" && method === "POST") || (path === "/api/state" && method === "GET")) {
    return "sync";
  }
  if (path === "/api/account" && method === "DELETE") {
    return "account";
  }
  return null;
}

async function handleHealth(env, isHttps) {
  if (!env?.DB) {
    return jsonResponse({ ok: false, database: "unconfigured" }, { status: 503, isHttps });
  }
  try {
    await env.DB.prepare("SELECT 1 AS ok").first();
    return jsonResponse(
      { ok: true, database: "ok", authConfigured: authConfigured(env) },
      { status: 200, isHttps }
    );
  } catch {
    return jsonResponse({ ok: false, database: "error" }, { status: 503, isHttps });
  }
}

export async function handleRequest(request, env, options = {}) {
  const url = new URL(request.url);
  const isHttps = isSecureRequest(request);
  const path = url.pathname;
  const now = options.now ?? Date.now();
  const limiter = options.rateLimiter === undefined ? defaultRateLimiter : options.rateLimiter;

  // Enforce Fetch Metadata resource isolation BEFORE auth or DB access.
  if (!checkFetchMetadata(request)) {
    return jsonResponse({ error: "Forbidden" }, { status: 403, isHttps });
  }

  // Enforce per-IP sliding-window rate limits on auth and mutating/sync endpoints.
  const bucket = rateLimitBucket(path, request.method);
  if (bucket && limiter) {
    const verdict = limiter.check(bucket, clientIpKey(request), now);
    if (!verdict.allowed) {
      return jsonResponse(
        { error: "Too many requests. Please wait a moment and try again." },
        {
          status: 429,
          isHttps,
          headers: { "Retry-After": String(verdict.retryAfterSec) },
        }
      );
    }
  }

  // Auth routes
  if (path === "/auth/google" && request.method === "GET") {
    return handleGoogleStart(request, env, now);
  }
  if (path === "/auth/google/callback" && request.method === "GET") {
    return handleGoogleCallback(request, env, { ...options, now });
  }
  if (path === "/auth/logout" && request.method === "POST") {
    return handleLogout(request, env, now);
  }

  // API routes
  if (path === "/api/health" && request.method === "GET") {
    return handleHealth(env, isHttps);
  }
  if (path === "/api/me" && request.method === "GET") {
    return handleMe(request, env, now);
  }
  if (path === "/api/state" && request.method === "GET") {
    return handleGetState(request, env, now);
  }
  if (path === "/api/sync" && request.method === "POST") {
    return handleSync(request, env, now);
  }
  if (path === "/api/account" && request.method === "DELETE") {
    return handleDeleteAccount(request, env, now);
  }
  if (path.startsWith("/api/") || path.startsWith("/auth/")) {
    return jsonResponse({ error: "Not found" }, { status: 404, isHttps });
  }

  // Static PWA assets (served via Workers Static Assets binding)
  if (env?.ASSETS?.fetch) {
    const assetResponse = await env.ASSETS.fetch(request);
    return applySecurityHeaders(assetResponse, { isApi: false, isHttps });
  }

  return jsonResponse({ error: "Not found" }, { status: 404, isHttps });
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
  async scheduled(_event, env) {
    await cleanupExpiredRecords(env, Date.now());
  },
};
