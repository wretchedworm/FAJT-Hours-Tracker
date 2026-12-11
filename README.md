# FAJT Hours Tracking

A mobile-first work-hours tracker for MOE FAJT teachers, covering two monthly pay cycles: the 1st–15th and the 16th–last day.

## Features

- **Set your own target hours per day.** When you clock in, choose how many hours you're aiming to work and the app works out your target clock-out time right away.
- **See exactly how much of the cycle is left.** The pay-cycle card shows what you've clocked so far against the cycle's target, how many hours remain (or how far above target you are), and the average you'd need per remaining available day to hit it — so you can plan the rest of the cycle instead of guessing.
- **Mark regular days off.** Exclude the weekdays you never work so they don't count against your cycle target or daily average.

## Live app

https://wretchedworm.github.io/FAJT-Hours-Tracker/

Open that on any device. On iPhone, tap Share → "Add to Home Screen" to install it
like an app (it works offline once installed).

Cross-device sync is already turned on for this live app (`config.js` in this
repo ships with a Supabase project connected) — just open the app on each device
and set the same sync password. See below for what that means and how it works.

## Turning on cross-device sync for your own copy

If you fork this project and want your own separate, private database instead
of sharing the one already wired up above, clear the `url`/`anonKey` in
`config.js` and point them at a Supabase project of your own. Three steps,
about five minutes.

### 1. Make a Supabase project

Go to https://supabase.com and sign up (the GitHub button is fastest). Create a
new project — any name, a region near Singapore. Wait for it to finish setting up.

### 2. Create the tables

In the Supabase sidebar: **SQL Editor** → **New query**. Open `supabase-setup.sql`
from this repository, paste the whole thing in, press **Run**.

### 3. Paste two values into `config.js`

In the Supabase sidebar: **Project Settings** → **Data API**. Copy:

| Supabase calls it   | Goes into `config.js` as |
| ------------------- | ------------------------ |
| Project URL         | `url`                    |
| `anon` `public` key | `anonKey`                |

Save, commit, push. Wait a minute for GitHub Pages, then open the app — it will
ask for a sync password. **Type the same password on your phone and your Mac** and both
show the same records from then on.

The `anon` key is safe to publish. It cannot read the database on its own: the
setup script blocks direct table access and exposes only two functions, both of
which demand your room ID. Knowing the password is the only way in.

## Where your data lives

Your device is always the source of truth. Records are written to `localStorage`
first and mirrored to Supabase in the background, so the app works fully offline
and catches up when you have signal.

If two devices are edited while offline, the merge is per-day rather than
whole-file — separate days both survive. Only if you edit *the same day* on two
devices does one win, and it is the later edit.

Your password never leaves your device; it is hashed into a long ID and only that
ID is sent. This also means **there is no password reset**. Forget the password
and the records under it are unreachable.

## Keeping the database awake

Supabase pauses a free project after about a week without enough database
activity. The `Keep Supabase awake` GitHub Actions workflow runs
`scripts/supabase-keepalive.sh` twice a day, which calls `fajt_load` a few
times with a room ID that never exists, so it reads no one's data. The same
workflow re-enables itself on every run, so GitHub's rule that switches off
scheduled workflows after 60 days without commits never kicks in.

If the project does get paused anyway, the workflow fails with a message
saying so. A paused project cannot be woken by requests: restore it from the
Supabase dashboard, then run the workflow once by hand (Actions tab →
Keep Supabase awake → Run workflow) to check it passes.

## Open locally

Double-click `index.html`, or for the installable/offline behaviour run:

```sh
npm start
```

Then open `http://localhost:4173`. This local server is only reachable from this
computer — use the live URL above for your phone.

## Tests

```sh
npm test
```

Covers the hours maths (`calculations.test.js`), the rules for changing
records such as clocking in and out or resetting a cycle
(`operations.test.js`), local saving and change stamping (`store.test.js`),
and the sync merge behaviour (`sync.test.js` — two simulated devices against
a fake server).

## Deployment

GitHub Pages serves the `main` branch from the repository root. Pushing to `main`
publishes the app; allow a minute or two for the change to go live.

When editing `app.js`, `calculations.js`, `operations.js`, `store.js`, `sync.js`,
`config.js`, or `styles.css`, bump the `?v=` number in `index.html` and the
matching entries in `sw.js` (plus the `CACHE` name). Otherwise the service worker keeps serving the old cached files and
your changes appear to do nothing.
