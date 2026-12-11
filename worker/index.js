/**
 * FAJT Hours Tracking — Cloudflare Worker entry point.
 *
 * Routes:
 *   GET    /auth/google           Start Google OAuth 2.0 + PKCE login
 *   GET    /auth/google/callback  Complete OAuth, create D1 session cookie
 *   POST   /auth/logout           Revoke session and clear cookie
 *   GET    /api/me                Current authentication status
 *   GET    /api/state             Fetch authenticated user's records
 *   POST   /api/sync              Validate & merge authenticated user's records
 *   DELETE /api/account           Delete authenticated user & all cloud records
 *   *                             Static PWA assets with security headers
 */

import { handleGoogleCallback, handleGoogleStart, handleLogout } from "./auth.js";
import { applySecurityHeaders, checkFetchMetadata, isSecureRequest, jsonResponse } from "./security.js";
import { handleDeleteAccount, handleGetState, handleMe, handleSync } from "./sync.js";

export async function handleRequest(request, env, options = {}) {
  const url = new URL(request.url);
  const isHttps = isSecureRequest(request);
  const path = url.pathname;

  // Enforce Fetch Metadata resource isolation BEFORE auth or DB access.
  if (!checkFetchMetadata(request)) {
    return jsonResponse({ error: "Forbidden" }, { status: 403, isHttps });
  }

  // Auth routes
  if (path === "/auth/google" && request.method === "GET") {
    return handleGoogleStart(request, env, options.now);
  }
  if (path === "/auth/google/callback" && request.method === "GET") {
    return handleGoogleCallback(request, env, options);
  }
  if (path === "/auth/logout" && request.method === "POST") {
    return handleLogout(request, env, options.now);
  }

  // API routes
  if (path === "/api/me" && request.method === "GET") {
    return handleMe(request, env, options.now);
  }
  if (path === "/api/state" && request.method === "GET") {
    return handleGetState(request, env, options.now);
  }
  if (path === "/api/sync" && request.method === "POST") {
    return handleSync(request, env, options.now);
  }
  if (path === "/api/account" && request.method === "DELETE") {
    return handleDeleteAccount(request, env, options.now);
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
};
