# Deploying FAJT Hours Tracking on Cloudflare ($0/month)

This guide walks through deploying FAJT Hours Tracking on **Cloudflare Workers + D1** with **Sign in with Google**. Everything runs on Cloudflare's and Google's free tiers (\$0/month, no credit card required to start, no 7-day idle auto-pausing).

Because the static app (`index.html`, `app.js`, `styles.css`) and the auth/sync API (`/auth/*`, `/api/*`) are served from the **same origin** via Cloudflare Workers Static Assets, iPhone Safari PWAs stay signed in smoothly with `HttpOnly; Secure; SameSite=Lax` cookies.

---

## Prerequisites

- A free [Cloudflare](https://dash.cloudflare.com/sign-up) account
- A free [Google Cloud](https://console.cloud.google.com/) account (for Sign in with Google)
- Node.js 20+ installed locally (you do **not** need to install `wrangler` globally — `npx wrangler` works out of the box)

---

## Step 1 — Log in to Cloudflare

From the repository root, run:

```sh
npx wrangler login
```

Approve the browser prompt to connect Wrangler to your Cloudflare account.

---

## Step 2 — Create the D1 database and apply the schema

1. Create the SQLite database in Cloudflare D1:

   ```sh
   npx wrangler d1 create fajt-hours-db
   ```

2. Copy the `database_id` printed in the terminal and paste it into `wrangler.toml`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`:

   ```toml
   [[d1_databases]]
   binding = "DB"
   database_name = "fajt-hours-db"
   database_id = "<paste-your-database-id-here>"
   ```

3. Apply the normalized schema (`users`, `sessions`, `oauth_states`, `work_entries`, `cycle_configs`) to your remote D1 database:

   ```sh
   npx wrangler d1 execute fajt-hours-db --remote --file=worker/schema.sql
   ```

---

## Step 3 — Create a free Google OAuth 2.0 Web Client

FAJT Hours Tracking requests **only** the three basic non-sensitive OpenID Connect scopes (`openid`, `email`, `profile`). Google does **not** require a paid security assessment for these scopes.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project, e.g. **FAJT Hours Tracking**.
2. Go to **Google Auth Platform → Branding / Audience** (or **APIs & Services → OAuth consent screen**):
   - Choose **External**.
   - Enter App name (`FAJT Hours Tracking`), User support email, and Developer contact email.
   - Under **Data Access / Scopes**, keep only `openid`, `email`, and `profile` (all non-sensitive).
   - While testing, you can stay in **Testing** mode (add your own Gmail under Test users) or click **Publish App** so any colleague can sign in immediately.
3. Go to **Clients** (or **APIs & Services → Credentials**) → **Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Name: `FAJT Hours Cloudflare`
   - **Authorized redirect URIs** — add your Worker's callback URL:
     - First deploy default URL: `https://fajt-hours.<your-subdomain>.workers.dev/auth/google/callback`
     - (Optional, if you add a custom domain later): `https://hours.yourdomain.com/auth/google/callback`
     - (Optional, for local `wrangler dev` testing): `http://localhost:8787/auth/google/callback`
4. Copy the generated **Client ID** and **Client Secret**.

> **Note:** Your Cloudflare `*.workers.dev` subdomain is visible in the Cloudflare Dashboard under **Workers & Pages → Overview**, or printed automatically the first time you run `npx wrangler deploy`.

---

## Step 4 — Add Google secrets to Cloudflare

Never commit your Google Client Secret to git. Store both values as encrypted Cloudflare Worker secrets:

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Paste each value when prompted.

---

## Step 5 — Deploy

```sh
npx wrangler deploy
```

Wrangler publishes the frontend assets and the Worker API together and prints your live URL (e.g. `https://fajt-hours.<your-subdomain>.workers.dev`).

Open that URL in your browser:
1. The app still starts **local-first** — nothing is uploaded until you sign in.
2. Open **Settings → Cloud sync** and tap **Sign in with Google**.
3. Sign in on a second device (e.g. iPhone Safari → Share → **Add to Home Screen**) with the same Google account and your hours sync automatically.

---

## Moving existing hours from the old Supabase passcode sync

If you already tracked hours on the old GitHub Pages + Supabase passcode version:

1. Open your new Cloudflare URL and tap **Settings → Cloud sync → Sign in with Google**.
2. Tap **Import from old passcode sync**, enter your previous sync passcode, and tap **Import hours**.
3. Your existing days, cycle settings, and opening balances are merged non-destructively into your new private Google-backed account.

Alternatively, you can click **Settings → Data and backup → Download backup** on the old URL and **Restore from backup** on the new URL.

---

## Local development with Wrangler

To test the Worker + D1 locally on your machine:

1. Apply the schema to local D1:
   ```sh
   npx wrangler d1 execute fajt-hours-db --local --file=worker/schema.sql
   ```
2. Create a local-only `.dev.vars` file (gitignored — do not commit):
   ```ini
   GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=your-client-secret
   ```
3. Run:
   ```sh
   npx wrangler dev
   ```
   Open `http://localhost:8787`.

---

## Backups and account erasure

- **Automatic database recovery:** Cloudflare D1 includes built-in **Time Travel** (7 days of point-in-time recovery on the free tier).
- **Self-service erasure:** Any signed-in user can go to **Settings → Cloud sync → Delete cloud account** and type `DELETE` to permanently erase their account, sessions, work entries, and cycle settings from D1 (`ON DELETE CASCADE`) while keeping their local copy on their device.
