# IronLog Health Connect Ingest Worker

Zero-cost Cloudflare Worker receiving MyFitnessPal data via **Android Health Connect → HC Webhook** and upserting directly into IronLog's Supabase Postgres tables (idempotent, timezone-aware `Asia/Kolkata`, authenticated via Bearer secret).

## 1. Run Supabase Migration
Open your **Supabase Dashboard → SQL Editor** and execute [`../supabase_nutrition_migration.sql`](../supabase_nutrition_migration.sql).

Grab your Supabase **User UUID** (`Authentication → Users`), **Project URL**, and **Service Role Key** (`Project Settings → API`).

## 2. Deploy Worker (Free Tier)
```bash
cd worker
npx wrangler login
npx wrangler deploy
```

Set the 4 secrets (never commit them):
```bash
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put TARGET_USER_ID
npx wrangler secret put WEBHOOK_SECRET
```
> Generate a strong random `WEBHOOK_SECRET`, e.g. `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`.

Health check: `GET https://<your-worker>.workers.dev/health` → `{ "ok": true }`.

## 3. Connect Android (MyFitnessPal → Health Connect → HC Webhook)
1. **MyFitnessPal** → `More` → `Apps & Devices` → `Health Connect` → **Connect** (allow Nutrition, Weight, Water).
2. Install **HC Webhook** (open-source: `mcnaveen/health-connect-webhook` on GitHub / Play Store).
3. Grant Health Connect read permissions for **Nutrition**, **Weight**, and optionally **Steps** / **Active Calories Burned** / **Total Calories Burned**.
4. In HC Webhook destination settings:
   - **Webhook URL:** `https://<your-worker>.workers.dev/ingest/health`
   - **Custom Header:** `Authorization: Bearer <your-WEBHOOK_SECRET>`
   - **Enabled types:** `Nutrition`, `Weight` (optional: `Steps`, `Active Calories`, `Total Calories`)
   - **Sync schedule:** Every 1–3 hours (or end-of-day + morning weigh-in).
5. Tap **Send / Sync Now** — records immediately appear inside IronLog's **Nutrition / Bulk** tab.
   *(Tip: If you want to inspect the exact JSON HC Webhook sends first, use `https://test.hcwebhook.com/<custom-id>` temporarily.)*

## Local Unit Tests
```bash
node --test worker/normalizer.test.js
```
