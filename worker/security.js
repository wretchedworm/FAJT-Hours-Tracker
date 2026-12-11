/**
 * Security helpers for the FAJT Hours Cloudflare Worker:
 *   - Cryptographic random tokens & SHA-256 hashing (Web Crypto)
 *   - Cookie parsing and __Host- hardened Set-Cookie formatting
 *   - Fetch Metadata (Sec-Fetch-Site) & Origin + custom-header CSRF guards
 *   - Strict HTTP security headers on every response
 */

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days
export const OAUTH_TTL_SECONDS = 60 * 10;             // 10 minutes

export function isSecureRequest(request) {
  const url = new URL(request.url);
  return url.protocol === "https:";
}

export function cookieNames(request) {
  const prefix = isSecureRequest(request) ? "__Host-" : "";
  return {
    session: `${prefix}fajt_session`,
    oauth: `${prefix}fajt_oauth`,
  };
}

export function randomToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export function base64UrlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return base64UrlEncode(new Uint8Array(digest));
}

export function parseCookies(request) {
  const header = request.headers.get("Cookie") || "";
  const map = Object.create(null);
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

export function serializeCookie(name, value, { maxAge, secure }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (secure) parts.push("Secure");
  if (typeof maxAge === "number") parts.push(`Max-Age=${maxAge}`);
  return parts.join("; ");
}

export function clearCookie(name, { secure }) {
  return serializeCookie(name, "", { maxAge: 0, secure });
}

/**
 * Fetch Metadata resource isolation (Modern Web Guidance §3.7).
 * Runs BEFORE auth so disallowed cross-site requests never touch D1.
 */
export function checkFetchMetadata(request) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (!site) return true; // Older clients or non-browser callers

  if (site === "same-origin" || site === "none") return true;

  const mode = request.headers.get("Sec-Fetch-Mode");
  const dest = request.headers.get("Sec-Fetch-Dest");
  // Allow top-level GET navigations (e.g. Google OAuth callback redirect, opening the app link)
  if (
    site === "cross-site" &&
    mode === "navigate" &&
    request.method === "GET" &&
    dest !== "object" &&
    dest !== "embed"
  ) {
    return true;
  }
  return false;
}

/**
 * Strict CSRF check for mutating API / auth endpoints (POST, DELETE).
 * Requires same-origin Origin (when present), non-cross-site Sec-Fetch-Site,
 * and our custom X-FAJT-Client: 1 header (blocks simple cross-origin forms).
 */
export function checkMutationCsrf(request) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return false;

  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return false;

  if (request.headers.get("X-FAJT-Client") !== "1") return false;
  return true;
}

const BASE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' https://*.supabase.co",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

export function applySecurityHeaders(response, { isApi = false, isHttps = false } = {}) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), geolocation=(), microphone=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Content-Security-Policy", BASE_CSP);
  headers.append("Vary", "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site");

  if (isHttps) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (isApi) {
    headers.set("Cache-Control", "no-store");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(body, { status = 200, headers = {}, isHttps = false } = {}) {
  const h = new Headers({ "Content-Type": "application/json; charset=utf-8", ...headers });
  return applySecurityHeaders(new Response(JSON.stringify(body), { status, headers: h }), {
    isApi: true,
    isHttps,
  });
}
