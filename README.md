# FAJT Hours Tracking

A mobile-first, local-first work-hours tracker for MOE FAJT teachers, covering two monthly pay cycles: the 1st–15th and the 16th–last day.

## Features

- **Set your own target hours per day.** When you clock in, choose how many hours you're aiming to work and the app works out your target clock-out time right away (with Singapore noon lunch deduction built in).
- **See exactly how much of the cycle is left.** The pay-cycle card shows what you've clocked so far against the cycle's maximum, how many hours remain (or how far above target you are), and the daily average needed across your remaining available days.
- **Mark regular days off.** Exclude the weekdays you never work so they don't count against your daily average.
- **Local-first with full data ownership.** Works offline out of the box with zero account required. Export any cycle (or all history) to CSV for claims, or download and restore a portable JSON backup anytime.
- **Six Japanese colour palettes + System dark mode.** Follows your device light/dark preference by default, with six hand-tuned palettes in Settings.

## Live app

https://fajt-hours-tracker.wretchedworm.workers.dev  or  
https://tinyurl.com/fajt-hours

Open that on any device. On iPhone, tap Share → **Add to Home Screen** to install it like an app (it works offline once installed).

The app starts **local-first**: your hours stay strictly on your device unless you choose **Sign in with Google** in Settings.

---

## Security & Trust Roadmap

This app began as a personal single-user tool and is being upgraded in phases so any teacher can safely trust it with their work-hours records. Here is the honest current state and what is coming next:

### Current security posture (transparent status)
- **Local-only mode (default — safe to use today):** Nothing leaves your device. Your hours are stored in your browser's local storage, and you can export CSV spreadsheets or download/restore JSON backups anytime.
- **Cloudflare Workers + D1 + Sign in with Google (Phase 2 — recommended for multi-user cloud sync):** When deployed on Cloudflare (see [`CLOUDFLARE_SETUP.md`](CLOUDFLARE_SETUP.md)), each teacher signs in with their own Google account (OAuth 2.0 Authorization Code + PKCE). Sessions use `__Host-` `HttpOnly; Secure; SameSite=Lax` cookies, every query is isolated per user (`WHERE user_id = ?`), strict browser security headers (`CSP`, `HSTS`, `Sec-Fetch-Site`, `Origin` + `X-FAJT-Client` CSRF) protect all API routes, and users can erase their cloud account anytime.
- **Legacy GitHub Pages / Supabase passcode sync (deprecated fallback):** When opened on a static-only host like GitHub Pages (without the Cloudflare Worker), Settings falls back to the original shared-passcode Supabase sync built for single-user use. Its known limitations remain (passcode collisions/guessing, no password reset, 7-day free-tier auto-pausing). Use **local mode with JSON backups** on GitHub Pages, or deploy on Cloudflare for multi-user Sign in with Google.

### Phase 1 — Trust & Data Ownership ✅ Complete
- **Local-first by default:** Removed the forced sync-password prompt on first launch so nothing leaves your device without explicit opt-in.
- **CSV export & portable JSON backup/restore:** Formula-injection-safe CSV exports (`Export this cycle` / `Export all hours`), portable JSON backups that strip internal sync metadata and credentials, strict schema/math validation on import, and non-destructive **Merge** by default (or explicit **Replace**).
- **In-app privacy transparency:** Added **Settings → Data, backup and privacy → How your data is stored** and a public [`/privacy.html`](privacy.html) policy explaining local storage, backups, live sync status, and deletion in plain English.
- **Sync & storage integrity:** Fixed overlapping sync write races with a serialized reconcile mutex, upgraded offline conflict merging to per-cycle timestamps for `cycleSettings` and `openingBalances`, and added best-effort `navigator.storage.persist()`.

### Phase 2 — Private Multi-User Cloud Sync (Cloudflare + Google Sign-In) ✅ Complete & Live
- **Real user accounts via Sign in with Google:** Standard OAuth 2.0 Authorization Code + PKCE (`S256`) + single-use D1 `state` tokens (blocks Login CSRF and replay attacks) — zero stored passwords, built-in Google account recovery, and zero user collisions.
- **Cloudflare Workers Static Assets + D1 backend (same-origin):**
  - `__Host-` `HttpOnly; Secure; SameSite=Lax` 90-day sliding session cookies stored as SHA-256 hashes in D1 so iPhone Safari PWAs stay signed in without third-party cookie issues.
  - Normalized SQLite schema (`users`, `sessions`, `oauth_states`, `work_entries`, `cycle_configs`) with `ON DELETE CASCADE` and strict `WHERE user_id = ?` isolation on every endpoint.
  - Pre-auth `Sec-Fetch-Site` Fetch Metadata check, `Origin` + `X-FAJT-Client: 1` CSRF guard, payload size & entry-count caps, strict field validation, and full security headers (`CSP`, `HSTS`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, `CORP`, `Clear-Site-Data: "cookies"` on sign-out).
  - **Automatic 7-day Time Travel database backups** and **zero 7-day idle auto-pausing**.
- **Self-service account erasure:** Typed-confirmation **Delete cloud account** control under **Settings → Clear or delete data** erases all D1 rows immediately while keeping local hours on device.
- **Real-SQLite security test suite:** `worker.test.js` runs against real SQLite (`node:sqlite` + `worker/schema.sql`) verifying 401 gating, Login CSRF/replay rejection, cross-user isolation, server-side multi-device merge, CSRF/Fetch Metadata/validation, and logout session revocation.

### Phase 3 — Hardening & Long-Term Reliability ✅ Complete
- **Automated CI security & quality gate:** `.github/workflows/ci.yml` runs syntax checks, the full `npm test` suite (hours math + sync merge + real-SQLite Worker security & isolation tests), and `modern-web-guidance legacy-scan` on every push and pull request to `main`.
- **Per-IP sliding-window rate limiting (`worker/rate-limit.js`):** Protects `/auth/*` (20 req / 10 min), `/api/sync` & `/api/state` (60 req / 5 min), and `/api/account` (5 req / 10 min) with `429 Too Many Requests` + `Retry-After`, verified in `worker.test.js`.
- **Automatic session & OAuth state cleanup:** Prunes expired `sessions` and `oauth_states` rows on auth/logout and via the Worker `scheduled()` handler so D1 stays lean.
- **Privacy-safe health endpoint (`GET /api/health`):** Checks D1 reachability and auth configuration without touching user tables or logging PII.
- **Note on zero-knowledge encryption (intentionally deferred):** Synced rows are encrypted in transit (HTTPS) and at rest by Cloudflare and strictly isolated per user (`WHERE user_id = ?`), without requiring teachers to manage separate unrecoverable encryption keys.

---

## Where your data lives

Your device is always the source of truth. Records are written to `localStorage` first so the app works fully offline and opens immediately.

- **If you haven't signed in (default):** All data stays strictly in your browser. Use **Settings → Data, backup and privacy** to export CSVs or download/restore JSON backups.
- **If signed in with Google (Cloudflare deployment):** Changes sync automatically to your private rows in Cloudflare D1 and merge per day and per pay cycle so offline edits on separate days or cycles both survive. Only if you edit *the same day* on two devices does the later edit win.

## Self-hosting on Cloudflare (recommended, $0/month)

Follow [`CLOUDFLARE_SETUP.md`](CLOUDFLARE_SETUP.md) for the 5-minute setup guide (Cloudflare D1 + free Google OAuth 2.0 Web Client + `npx wrangler deploy`).

## Legacy Supabase sync (for static forks only)

If you fork this project on a static-only host without Cloudflare Workers, replace `url` and `anonKey` in `config.js` with your own Supabase project:

1. Create a Supabase project in a region near Singapore.
2. In Supabase **SQL Editor → New query**, paste and run `supabase-setup.sql`.
3. In **Project Settings → Data API**, copy **Project URL** (`url`) and **anon public key** (`anonKey`) into `config.js`, then commit and push.

### Keeping the legacy Supabase free tier awake

Supabase pauses a free project after a week without enough database activity. The `Keep Supabase awake` GitHub Actions workflow runs `scripts/supabase-keepalive.sh` twice a day, calling `fajt_load` with a fixed nonexistent room ID so it reads no one's data, and re-enables itself so GitHub's 60-day schedule pause does not trigger. If the project is paused anyway, restore it from the Supabase dashboard and run the workflow manually from the Actions tab.

## Open locally

Double-click `index.html`, or for installable/offline PWA behaviour run:

```sh
npm start
```

Then open `http://localhost:4173`. To run the full Cloudflare Worker + local D1 backend locally, see [`CLOUDFLARE_SETUP.md`](CLOUDFLARE_SETUP.md).

## Tests

```sh
npm test
```

Covers hours maths (`calculations.test.js`), pure state rules plus CSV/JSON export & backup validation (`operations.test.js`), local persistence and per-cycle change stamping (`store.test.js`), multi-device sync merge, concurrency, and Cloudflare auto-detection (`sync.test.js`), and real-SQLite Cloudflare Worker auth/isolation/CSRF tests (`worker.test.js`).

## Deployment

- **Cloudflare Workers + D1 (recommended):** Run `npx wrangler deploy` (see [`CLOUDFLARE_SETUP.md`](CLOUDFLARE_SETUP.md)). Serves both the static PWA and `/auth/*` + `/api/*` from the same origin.
- **GitHub Pages (static fallback):** Serves the `main` branch from the repository root automatically on push.

When editing `app.js`, `calculations.js`, `operations.js`, `store.js`, `sync.js`, `config.js`, or `styles.css`, bump the `?v=` number in `index.html`, the matching entries in `sw.js`, and the `CACHE` name in `sw.js` so installed PWAs pick up the update.
