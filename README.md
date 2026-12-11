# FAJT Hours Tracking

A mobile-first, local-first work-hours tracker for MOE FAJT teachers, covering two monthly pay cycles: the 1st–15th and the 16th–last day.

## Features

- **Set your own target hours per day.** When you clock in, choose how many hours you're aiming to work and the app works out your target clock-out time right away (with Singapore noon lunch deduction built in).
- **See exactly how much of the cycle is left.** The pay-cycle card shows what you've clocked so far against the cycle's maximum, how many hours remain (or how far above target you are), and the daily average needed across your remaining available days.
- **Mark regular days off.** Exclude the weekdays you never work so they don't count against your daily average.
- **Local-first with full data ownership.** Works offline out of the box with zero account required. Export any cycle (or all history) to CSV for claims, or download and restore a portable JSON backup anytime.
- **Six Japanese colour palettes + System dark mode.** Follows your device light/dark preference by default, with six hand-tuned palettes in Settings.

## Live app

https://wretchedworm.github.io/FAJT-Hours-Tracker/

Open that on any device. On iPhone, tap Share → **Add to Home Screen** to install it like an app (it works offline once installed).

The app starts **local-first**: your hours stay strictly on your device unless you choose to turn on cloud sync in Settings.

---

## Security & Trust Roadmap

This app began as a personal single-user tool and is being upgraded in phases so any teacher can safely trust it with their work-hours records. Here is the honest current state and what is coming next:

### Current security posture (transparent status)
- **Local-only mode (default — safe to use today):** Nothing leaves your device. Your hours are stored in your browser's local storage, and you can export CSV spreadsheets or download/restore JSON backups anytime.
- **Optional cloud sync (legacy beta — not yet recommended for general public use):** The optional **Device sync** toggle in Settings still runs on the original shared-passcode Supabase backend built for personal 1-user use. Its known limitations are:
  - Short or common passcodes can collide or be guessed (no per-user accounts or rate limiting yet).
  - Synced rows are stored as plaintext JSON in the project's Supabase table.
  - There is no password reset — forgetting the passcode makes cloud records unreachable.
  - The Supabase free tier can auto-pause after 7 idle days (mitigated by a keepalive workflow) and has no automated DB backups.
  - **Recommendation:** Use the app **locally with JSON backups** until Phase 2 ships if you want full multi-user account isolation.

### Phase 1 — Trust & Data Ownership ✅ Complete
- **Local-first by default:** Removed the forced sync-password prompt on first launch so nothing leaves your device without explicit opt-in.
- **CSV export & portable JSON backup/restore:** Formula-injection-safe CSV exports (`Export this cycle` / `Export all hours`), portable JSON backups that strip internal sync metadata and credentials, strict schema/math validation on import, and non-destructive **Merge** by default (or explicit **Replace**).
- **In-app privacy transparency:** Added **Settings → Privacy and data → How your data is stored** explaining local storage, backups, live sync status, and deletion in plain English.
- **Sync & storage integrity:** Fixed overlapping sync write races with a serialized reconcile mutex, upgraded offline conflict merging to per-cycle timestamps for `cycleSettings` and `openingBalances`, and added best-effort `navigator.storage.persist()`.

### Phase 2 — Private Multi-User Cloud Sync (Cloudflare + Google Sign-In) 🚧 Next
- **Real user accounts via Sign in with Google:** Replace the legacy shared-passcode room model with standard OAuth 2.0 (Authorization Code + PKCE) — zero stored passwords, built-in account recovery, and zero accidental user collisions.
- **Cloudflare Workers + D1 backend (same-origin):**
  - `HttpOnly; Secure; SameSite=Lax` session cookies so iPhone PWAs stay silently signed in for months without third-party cookie issues.
  - Normalized per-day and per-cycle tables with strict `WHERE user_id = ?` isolation on every endpoint.
  - **Automatic 7-day Time Travel database backups** and **zero 7-day idle auto-pausing** (even over school holidays).
- **Smooth migration & full deletion:** One-time import tool for existing legacy passcode users, plus a 1-click **Delete my cloud account & data** control.

### Phase 3 — Hardening & Long-Term Reliability 📋 Planned
- **Automated security & isolation tests:** CI tests verifying cross-user isolation, session revocation, and rate-limiting on every change.
- **Strict browser security headers:** `Content-Security-Policy`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Clear-Site-Data` on sign-out.
- **Optional zero-knowledge encryption:** Evaluate opt-in client-side `AES-GCM` encryption with a user-held recovery key for teachers who want end-to-end encrypted cloud storage.
- **Reliability monitoring:** Privacy-respecting health checks (never logging work hours or personal data).

---

## Where your data lives

Your device is always the source of truth. Records are written to `localStorage` first so the app works fully offline and opens immediately.

- **If Device sync is off (default):** All data stays strictly in your browser. Use **Settings → Data and backup** to export CSVs or download/restore JSON backups.
- **If legacy Device sync is on:** Changes mirror to Supabase in the background and merge per day and per pay cycle so offline edits on separate days or cycles both survive. Only if you edit *the same day* on two devices does the later edit win.

## Self-hosting the legacy Supabase sync (for your own fork)

If you fork this project and want your own separate Supabase database while Phase 2 is in progress, replace `url` and `anonKey` in `config.js` with your own Supabase project:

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

Then open `http://localhost:4173`.

## Tests

```sh
npm test
```

Covers hours maths (`calculations.test.js`), pure state rules plus CSV/JSON export & backup validation (`operations.test.js`), local persistence and per-cycle change stamping (`store.test.js`), and multi-device sync merge & concurrency (`sync.test.js`).

## Deployment

GitHub Pages serves the `main` branch from the repository root. Pushing to `main` publishes the app within a minute or two.

When editing `app.js`, `calculations.js`, `operations.js`, `store.js`, `sync.js`, `config.js`, or `styles.css`, bump the `?v=` number in `index.html`, the matching entries in `sw.js`, and the `CACHE` name in `sw.js` so installed PWAs pick up the update.
