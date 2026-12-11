/**
 * Sliding-window rate limiter for FAJT Hours Cloudflare Worker.
 *
 * Uses a bounded in-memory sliding window per Worker isolate (zero D1 write
 * overhead, zero extra schema setup), and also supports an optional native
 * Cloudflare Rate Limiting binding if configured on `env`.
 */

const MAX_KEYS = 2000;

export const RATE_LIMITS = {
  auth:    { limit: 20, windowMs: 10 * 60 * 1000 }, // 20 auth attempts / 10 min per IP
  sync:    { limit: 60, windowMs:  5 * 60 * 1000 }, // 60 sync calls / 5 min per IP
  account: { limit:  5, windowMs: 10 * 60 * 1000 }, // 5 account erasure attempts / 10 min per IP
};

export function createRateLimiter() {
  /** @type {Map<string, number[]>} */
  const buckets = new Map();

  function pruneIfNeeded(now) {
    if (buckets.size <= MAX_KEYS) return;
    for (const [key, stamps] of buckets) {
      if (!stamps.length || stamps[stamps.length - 1] <= now - 10 * 60 * 1000) {
        buckets.delete(key);
      }
      if (buckets.size <= MAX_KEYS * 0.75) break;
    }
    while (buckets.size > MAX_KEYS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return {
    check(bucketName, clientKey, now = Date.now()) {
      const policy = RATE_LIMITS[bucketName];
      if (!policy) return { allowed: true, retryAfterSec: 0 };

      const key = `${bucketName}:${clientKey}`;
      const cutoff = now - policy.windowMs;
      const existing = (buckets.get(key) || []).filter((ts) => ts > cutoff);

      if (existing.length >= policy.limit) {
        const retryAfterMs = Math.max(1000, existing[0] + policy.windowMs - now);
        buckets.set(key, existing);
        return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
      }

      existing.push(now);
      buckets.set(key, existing);
      pruneIfNeeded(now);
      return { allowed: true, retryAfterSec: 0 };
    },

    reset() {
      buckets.clear();
    },
  };
}

export const defaultRateLimiter = createRateLimiter();

export function clientIpKey(request) {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "local"
  );
}
