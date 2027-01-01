# Deployment and rollback

**Released 26 December 2026 IST** via [PR 2](https://github.com/akksshatt-2005/tradeflow-v2/pull/2), squash commit 2c5956e. No database migration. The existing Render service auto-deploys main. Merging can therefore deploy. Never push this branch directly to main.

## Release gates

1. Review the complete diff against the deployed revisions. Exclude unrelated lockfile edits, backups, environment files and test artifacts. Review the frontend changes already present between 8be0ccd and local base 508a8da. Reconfirm the actual live Render and Vercel rollback targets immediately before release.
2. Repeat [validation](PERFORMANCE_BENCHMARK.md) on a representative isolated environment, including long imports, timeout behavior and simultaneous POS submissions. Confirm no regression in authentication, license checks, scoped reads, totals or inventory. No project lint command is defined.
3. In the private dashboards verify supported Node LTS, production mode, PORT, JWT secret, administrator overrides, allowed origins, heartbeat secret if used and the canonical frontend API URL. Check pooled Neon runtime and direct Prisma migration URLs with TLS. Local URL shapes were checked without displaying values. Production settings remain unverified. Check free-hour, bandwidth, compute and storage headroom.
4. Verify a recent encrypted production backup and recoverability by isolated restore, including schema, triggers, constraints, row counts, balances and ledger totals. Record timestamp, recovery point and responsible operator. See the release record below. A directory of local backup files is insufficient.
5. Confirm database compatibility again. Read-only inspection found all 298 public table/column name pairs matched Prisma across 20 tables. The ledger trigger was enabled, four targeted RLS flags enabled and three checked GST defaults were 5. Names alone do not prove all types, policies and constraints match. No public _prisma_migrations table was found. Do not add migrate deploy to the build or baseline this database automatically. Resolve any drift in a separate reviewed plan. This release needs no SQL or schema deployment.
6. Record approvals before deployment or any settings change. Keep Render root backend, build `npm install && npm run build`, start `npm start`. The build already generates Prisma. With settings approval set Health Check Path to /health. Keep Vercel root frontend, build `npm run build`, output dist. Deploy the reviewed backend first where release controls permit. Both health aliases and legacy DB probe remain compatible.

## After approved rollout

- Check /health for 200, no-store and expected version. Call /ready once and expect 200. Inspect listening and database_ready logs. If readiness fails, check database state and schema before routing normal work.
- Verify an authorized sign-in, refresh, existing company access and read-only dashboard, inventory and search. Check gateway status and request IDs. Avoid test transactions in production.
- Observe an actual idle window over 15 minutes without external traffic, then measure the first user request and warm calls. Record UTC times, gateway errors, memory, restart events and PostgreSQL closures. Compare the first hour and following day to normal activity. Configure monitoring only under the [policy and approval conditions](UPTIME_MONITORING_SETUP.md).
- Stop rollout for persistent 503s, authentication regressions, tenant leakage, duplicate submissions, wrong balances, stock discrepancies or significant sustained latency/error increases.

## Rollback

Freeze affected writes if integrity is uncertain. Preserve sanitized logs and reconcile ambiguous requests before resubmission. Restore the previously confirmed working frontend in Vercel and backend in Render using their deployment histories. At audit time the live Render commit was 8be0ccd. Recheck its suitability because that code runs DDL at startup. Coordinate any required auto-deploy pause or settings reversal under hosting approval. Avoid a database restore as an application rollback. The candidate adds no schema changes. Recheck the original /health and /health/db endpoints, login and scoped reads. The old version lacks /ready. Document rollback times, outstanding writes and incident evidence.

## Release record

- Recovery point 2026-12-25 21:22:38 UTC. The approved release used Neon manual snapshot tradeflow-pre-reliability-20261226. Restored separately as tradeflow-recovery-verification-20261226 without finalizing or switching the production branch. All 20 table counts, five financial/stock aggregates, 298 columns, 299 constraints and the enabled ledger trigger matched. This was a provider snapshot, not an independent offsite export. Both the snapshot and verification branch were retained in Neon. Review retention after the observation window.
- Previous Render release 8be0ccd, Vercel production 508a8da. Render and Vercel automatically deployed 2c5956e following the approved PR merge. Render reported Node 24.21.0 and listening after 4,788 ms of process uptime. Direct health and gateway health both reported the new revision and HTTP 200. Readiness and the frontend root returned 200. Unauthenticated inventory batches, summary and gateway company reads returned 401. No customer writes or authenticated production tests.
- The Render HTTP health path remains blank. Browser access timed out. Configure /health in service settings and verify afterward. No external monitor created. A separate 12-run, six-hourly read-only Render review was scheduled for 72 hours. Successful future execution and an idle wake measurement remain unverified.
