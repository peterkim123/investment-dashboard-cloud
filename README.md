# Investment Dashboard — Cloud sync + PWA

Backend + mobile PWA for the desktop investment dashboard. Deploy this once to Vercel; your desktop app and phone stay in sync via a single shared token.

## Architecture

- **Storage** — Upstash Redis (free tier). Stores a single JSON blob with positions + a version counter for MVCC conflict detection.
- **Auth** — One shared `OWNER_TOKEN` env var. Both the desktop and the phone PWA send `Authorization: Bearer <token>` on every request.
- **API endpoints** (all under `/api/*`):
  - `GET/PUT /api/positions` — pull or push the canonical position list (with version check)
  - `GET /api/quotes?symbols=AAPL,P,...` — proxy to Yahoo (CORS-friendly for the PWA)
  - `GET /api/history?symbol=X&range=1Y` — daily/weekly bars
  - `GET /api/news?symbol=X&limit=10`
  - `GET /api/search?q=apple`
  - `GET /api/filings?symbol=X` — SEC EDGAR (10-K/Q/8-K/proxy)
  - `GET /api/metrics?symbol=X&purchaseDate=YYYY-MM-DD` — Sharpe, β, α
- **PWA** — `public/index.html` + `app.js` + `styles.css`, served at the Vercel root. Installable on iOS/Android via "Add to Home Screen".

## One-time setup

### 1. Create an Upstash Redis database (free, ~30 sec)

1. Sign up at <https://upstash.com> (no credit card; sign in with GitHub).
2. **Create database** → name it anything, pick the region closest to you, free tier.
3. From the database page, copy two values:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

### 2. Generate your OWNER_TOKEN

```sh
npm run gen-token
```

That prints a 64-char hex string. **Save it** — this is the shared secret you'll paste into the desktop app and the phone.

### 3. Deploy to Vercel

From this directory:

```sh
npm install -g vercel        # one-time, if you don't have it
vercel login
vercel deploy --prod
```

Vercel will ask a few questions on first deploy. Accept defaults; project name can be `investment-dashboard` or anything.

After it deploys, set the env vars (CLI or dashboard — pick one):

**CLI** (replace the values):

```sh
vercel env add OWNER_TOKEN production
vercel env add UPSTASH_REDIS_REST_URL production
vercel env add UPSTASH_REDIS_REST_TOKEN production
vercel deploy --prod   # redeploy so env vars take effect
```

**Dashboard**: open your project on vercel.com → Settings → Environment Variables → add the three keys for the **Production** environment, then redeploy.

### 4. Wire up the desktop app

1. Open the desktop dashboard.
2. Click the **⚙ Settings** icon (top right).
3. Paste the Vercel URL (e.g. `https://investment-dashboard-xyz.vercel.app`) into **Server URL**.
4. Paste the OWNER_TOKEN into **Device token**.
5. Click **Test** to verify connectivity, then **Save**. The desktop will pull any existing positions and start syncing.

### 5. Wire up your phone (PWA)

1. Open the Vercel URL on your phone.
2. The app will prompt for the same Server URL + OWNER_TOKEN — paste them.
3. **iOS Safari**: Share → "Add to Home Screen". **Android Chrome**: ⋮ menu → "Install app" / "Add to Home Screen".
4. The icon now lives on your home screen and opens fullscreen like a native app.

## How sync works

- **On launch**, each device pulls the latest positions from the server.
- **On save** (add/edit/delete), the device pushes the new state with the `baseVersion` it last saw. Server bumps the version and stores.
- **Every 60 sec**, each device polls the server. If the version is higher than what it has locally, it refreshes.
- **Conflict** (you saved on phone while desktop had a stale view): server returns 409 with the current state. The stale device automatically refreshes, and the user is notified to re-apply the change. Conflicts are rare with one user but data isn't silently overwritten.

## Updating

After code changes:

```sh
vercel deploy --prod
```

The PWA reloads on next visit. The desktop is a separate Electron app — rebuild that locally as needed.

## Costs

- **Vercel hobby**: free, includes 100 GB bandwidth/month
- **Upstash free tier**: 10k commands/day; you'll use maybe 100/day with one user
- Total: $0/mo for this scale

## Local dev

```sh
vercel dev
```

Runs the API + PWA on `http://localhost:3000`. Set the same env vars locally via a `.env.local` file (Vercel CLI prompts for it on first run).
