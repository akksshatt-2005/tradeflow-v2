# Trade Flow v2 — Deployment & Operations Guide (Phase 0: Foundation)

This document provides step-by-step instructions for deploying and running **Trade Flow v2** on **Render**, **Neon (PostgreSQL)**, and **Vercel** with database-backed authentication, Prisma migrations, and free-tier optimization.

---

## 🗺️ Architecture & Free-Tier Plan Facts

| Service | Tier | Region (Rule A2 & F7) | Purpose | Operational Rule |
| :--- | :--- | :--- | :--- | :--- |
| **Render** | Free (Dev/Test) / Starter (Prod) | **Singapore** (`singapore`) | Node.js Express + TypeScript API | Free sleeps after 15m idle; allow normal sleep and handle cold starts |
| **Neon** | Project plan | Near Render | PostgreSQL | Pooled runtime and direct migrations |
| **Vercel** | Hobby (Dev/Test) / Pro (Prod) | Global Edge | React + Vite + TypeScript Frontend | Static assets and /trade-api gateway |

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
   - **Name:** `tradeflow-v2-1`
   - **Region:** `Singapore` (Rule A2 & F7)
   - **Root Directory:** `backend`
   - **Runtime:** `Node`
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
   - **Instance Type:** `Free` (or `Starter` for production)
5. Click **Advanced** -> **Add Environment Variable**:

| Variable Name | Example / Value | Description |
| :--- | :--- | :--- |
| `DATABASE_URL` | Neon pooled URL | Pooled Postgres connection (Rule A3) |
| `DIRECT_URL` | Neon direct URL | Direct Postgres connection for Prisma migrations (Rule A3 & D1) |
| `JWT_SECRET` | `[A_STRONG_RANDOM_SECRET_KEY]` | Secret key for 15-minute access JWT verification (Rule B2) |
| `HEARTBEAT_KEY` | `[A_SECRET_HEARTBEAT_KEY]` | Key to authorize database heartbeats (Rule F4) |
| `ALLOWED_ORIGINS` | `https://tradeflow-v2-frontend.vercel.app,http://localhost:3000` | Allowed origins plus existing preview and local exceptions |
| `NODE_ENV` | `production` | Production environment |
| `PORT` | `10000` | Render listening port |

6. Click **Deploy Web Service**.
7. Copy your backend service URL (e.g., `https://tradeflow-v2-1.onrender.com`).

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
| `VITE_API_URL` | `https://tradeflow-v2-1.onrender.com` | Production gateway origin. Required when STRICT_BUILD_CHECK is true |

5. Click **Deploy**.
6. Note your frontend URL (e.g. `https://tradeflow-v2-frontend.vercel.app`) and add it to `ALLOWED_ORIGINS` in Render!

---

## 4. Availability

Use the [monitoring guide](UPTIME_MONITORING_SETUP.md). The proposed Render health path is `/health`. Never schedule a database heartbeat. Verify backup recovery, review the diff and record rollback targets before changing a live service.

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

## 6. Verification

Check HTTP 200 on /health and /ready, then verify login and scoped reads. Roll back to the last known healthy deployment on regression. Use isolated fixtures for signup, lockout, tenant, backup and write tests. Never run the restore or verification suite against production.
