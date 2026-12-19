# Trade Flow v2 — Deployment & Operations Guide (Phase 0: Foundation)

This document provides step-by-step instructions for deploying and running **Trade Flow v2** on **Render**, **Neon (PostgreSQL)**, and **Vercel** with zero-downtime, database-backed authentication, Prisma migrations, and free-tier optimization.

---

## 🗺️ Architecture & Free-Tier Plan Facts

| Service | Tier | Region (Rule A2 & F7) | Purpose | Operational Rule |
| :--- | :--- | :--- | :--- | :--- |
| **Render** | Free (Dev/Test) / Starter (Prod) | **Singapore** (`singapore`) | Node.js Express + TypeScript API | Free sleeps after 15m idle; pre-warmed on load + cron-job during shop hours |
| **Neon** | Project plan | Near Render | PostgreSQL | Pooled runtime and direct migrations |
| **Vercel** | Hobby (Dev/Test) / Pro (Prod) | Global Edge | React + Vite + TypeScript Frontend | Pure static build; direct single-hop `VITE_API_URL` |

---

## 1. Neon PostgreSQL

1. Open the [Neon Console](https://console.neon.tech/) and select the TradeFlow project.
2. Choose **Connect** and verify the branch, database and role.
3. Enable connection pooling and copy the URL into Render’s `DATABASE_URL`.
4. Disable pooling and copy the direct URL into `DIRECT_URL` for Prisma migrations. Preserve the TLS parameters on both URLs.
5. Rehearse migrations on an isolated branch before production. Keep both URLs private and out of the frontend.

## 2. Render Web Service Deployment (Backend)

1. Open **[Render Dashboard](https://render.com)** and log in.
2. Click **New +** -> **Web Service**.
3. Select your repository (`medicine data base sooftware` / `tradeflow-v2`).
4. Configure service parameters:
   - **Name:** `tradeflow-api`
   - **Region:** `Singapore` (Rule A2 & F7)
   - **Root Directory:** `backend`
   - **Runtime:** `Node`
   - **Build Command:** `npm install && npx prisma generate && npx prisma migrate deploy && npm run build` (Rule D1)
   - **Start Command:** `npm start`
   - **Instance Type:** `Free` (or `Starter` for production)
5. Click **Advanced** -> **Add Environment Variable**:

| Variable Name | Example / Value | Description |
| :--- | :--- | :--- |
| `DATABASE_URL` | Neon pooled URL | Pooled Postgres connection (Rule A3) |
| `DIRECT_URL` | Neon direct URL | Direct Postgres connection for Prisma migrations (Rule A3 & D1) |
| `JWT_SECRET` | `[A_STRONG_RANDOM_SECRET_KEY]` | Secret key for 15-minute access JWT verification (Rule B2) |
| `HEARTBEAT_KEY` | `[A_SECRET_HEARTBEAT_KEY]` | Key to authorize database heartbeats (Rule F4) |
| `ALLOWED_ORIGINS` | `https://tradeflow.vercel.app,http://localhost:3000` | Exact origins allowed by CORS (Rule B7) |
| `NODE_ENV` | `production` | Production environment |
| `PORT` | `10000` | Render listening port |

6. Click **Deploy Web Service**.
7. Copy your backend service URL (e.g., `https://tradeflow-api.onrender.com`).

---

## 3. Vercel Frontend Deployment (Rule A4 & F8)

1. Open **[Vercel Dashboard](https://vercel.com)** and log in.
2. Click **Add New...** -> **Project** and import your repository.
3. Configure project settings:
   - **Framework Preset:** `Vite`
   - **Root Directory:** `frontend`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Expand **Environment Variables**:

| Variable Name | Value | Description |
| :--- | :--- | :--- |
| `VITE_API_URL` | `https://tradeflow-api.onrender.com` | Direct backend API URL (Rule A4 - Build fails if missing) |

5. Click **Deploy**.
6. Note your frontend URL (e.g. `https://tradeflow.vercel.app`) and add it to `ALLOWED_ORIGINS` in Render!

---

## 4. cron-job.org Setup for Free Plans (Rule F5)

To conserve the shared 750 free Render hours while eliminating cold starts during shop hours:

### Job 1: Pre-Warm & Keep-Alive (Shop Hours: 9:00 to 21:00 IST)
1. Go to **[cron-job.org](https://cron-job.org)** and click **Create Cronjob**.
2. **Title:** `TradeFlow Render Shop Hours Keep-Alive`
3. **URL:** `https://tradeflow-api.onrender.com/health`
4. **Schedule:** Cron expression `*/10 3-15 * * *` *(Every 10 min between 03:30 UTC and 15:30 UTC = 09:00 to 21:00 IST)*.
5. **Request Method:** `GET`
6. Click **Create**.

### Job 2: Optional database Heartbeat (Rule F4 & F5)
1. Click **Create Cronjob**.
2. **Title:** `TradeFlow Neon Heartbeat`
3. **URL:** `https://tradeflow-api.onrender.com/health/heartbeat`
4. **Schedule:** `Every day at 10:00 AM IST` (Expression: `30 4 * * *`).
5. **Request Method:** `GET`
6. Click **Headers** -> **Add Header**:
   - **Header Name:** `x-heartbeat-key`
   - **Header Value:** `[YOUR_HEARTBEAT_KEY]`
7. Click **Create**.

---

## 5. Laptop Database Backups & CLI Utilities (Rule B6 & F6)

### Weekly Database Backup
Run this on your laptop once a week:
```bash
npm run db:backup
```
- Exports 20 application tables to paired JSON and SQL files in `./backups/`. Protect these files as sensitive data. Maintain independent database snapshots.
- Summary table shows row counts.

### Database Restore
Set DATABASE_URL and DIRECT_URL to the intended fresh database. Apply migrations first. Restore replaces all application table contents using the newest backup in the folder. Keep only the intended pair there. The CLI requires complete JSON and rejects legacy partial exports. See [release checks](REVIEW.md) before deployment.
```bash
npm run prisma:migrate
npm run db:restore
```

### Password Reset & Session Revocation CLI (Rule B6)
To reset a user password without emailing or hardcoding secrets:
```bash
# Prompts for new password interactively, updates DB, and revokes all active sessions
npm run user:reset-password -- <username>

# Revokes all active refresh tokens for a user
npm run user:revoke-sessions -- <username>
```

> [!CAUTION]
> **🔒 Security Reminder:** Your GitHub repository MUST remain **PRIVATE** to protect schemas, database connection strings, and backups.

---

## 6. Verification on Live URLs (Phase 0 Definition of Done)

Once deployed, verify the live installation:
1. **Sign Up & Login:** Sign up as a new user, log out, log in, refresh the page -> user remains logged in.
2. **Multi-Company:** Create two companies and switch between them -> switcher shows active company across refreshes.
3. **Isolation:** Log in as a second user -> verify they cannot see the first user's companies.
4. **Rate Limit:** Enter wrong password 5 times -> locked message appears with minutes remaining.
5. **Cold-start test:** Leave site idle for 20+ minutes, reload -> server wake-up banner appears with progress bar and request succeeds without error.
6. **Health Check:** `GET /health` version matches the latest commit on GitHub.

---

## 7. Upgrade Checklist (Going Live / Commercial Use) (Rule F9)

When transitioning to commercial production:

### Step 1: Render Starter ($7/month)
- Upgrade Render instance from `Free` to `Starter`.
- **Action:** Delete Job 1 in cron-job.org (pings are no longer needed).

### Step 2. Neon recovery settings
Check the project restore window, storage and compute limits. Rehearse recovery on a separate branch.

### Step 3: Vercel Pro ($20/month) or Cloudflare Pages (Free)
- Upgrade Vercel to Pro or deploy static `dist` to Cloudflare Pages.

### 📝 Code Changes Required
**Zero code changes.** Only delete the pings on cron-job.org.
