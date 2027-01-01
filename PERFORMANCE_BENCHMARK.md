# Performance benchmark and regression results

26 December 2026 IST · Local arm64 Mac · Node 22.14.0 · Prisma 6.19.3 · disposable PostgreSQL 19 beta, different from Neon 18

## Method

Built the baseline at 508a8da before editing and retained its compiled server. Compared sequential production-mode processes over loopback, using the same disposable migrated cluster, fixture account, company, one product and 100 batches. The baseline itself executes startup DDL. Never benchmark that entry point against production. Waited one second after the first healthy response, logged in, then timed 20 sequential requests per endpoint through full body consumption using Node fetch and performance.now(). Login rotates through new session records in this isolated database. Median uses the middle pair and p95 the 19th sorted observation. No concurrent browser suite during this final pair.

All values in milliseconds. Each cell reports **minimum / median / p95 / maximum**.

| Request | Baseline | Candidate | HTTP error rate |
|---|---|---|---|
| /health | 0.33 / 0.48 / 1.51 / 1.85 | 0.39 / 0.50 / 1.18 / 1.52 | 0% both |
| /health/db | 0.53 / 0.60 / 0.69 / 1.21 | 0.56 / 0.69 / 1.15 / 1.18 | 0% both |
| /ready | Absent | 0.59 / 0.65 / 0.86 / 2.20 | 0% candidate |
| /auth/login | 59.16 / 59.56 / 61.17 / 65.35 | 59.32 / 59.75 / 60.91 / 62.56 | 0% both |
| /companies/mine | 1.11 / 1.24 / 1.75 / 2.46 | 1.06 / 1.21 / 1.98 / 2.79 | 0% both |
| /inventory/batches | 3.48 / 3.96 / 5.56 / 6.78 | 3.48 / 4.07 / 5.62 / 5.98 | 0% both |
| /inventory/summary | 2.80 / 3.01 / 4.46 / 7.10 | 2.79 / 3.23 / 5.30 / 6.81 | 0% both |
| /items?search=Fixture | 3.37 / 3.87 / 4.89 / 5.37 | 3.26 / 3.70 / 4.82 / 6.92 | 0% both |

Process spawn to first parsed /health response was 310 ms before and 256 ms after in this pair. One run per version cannot establish a startup improvement. Earlier exploratory timings varied substantially, including a run overlapping browser startup. Warm medians moved slightly in both directions. The inventory summary measures the dashboard API component only. Full UI latency and the first request after over 15 minutes of Render inactivity remain unmeasured. No production load or financial write benchmarks were performed.

## Outage drill

Stopped and restarted only disposable PostgreSQL while Express stayed up. The first experiment returned P1017 on the first post-restart readiness check. Added a single retry for that stale-connection error on the read-only probe. Repeated the drill on the rebuilt server.

| State | /health | /ready |
|---|---|---|
| Connected | 200 | 200 |
| PostgreSQL stopped | 200 | 503 |
| First check about 1.2 s after restart | 200 | 200 in 16.82 ms |
| Next two checks | 200 | 200 |

SIGTERM exited with code 0. Mocked simultaneous stalled probes shared one operation and returned 503 in about four seconds.

## Validation record

- Root npm run build passed, including both TypeScript builds and Prisma generation. Vite warns about chunks over 500 kB. No project lint script or lint configuration was found. JS syntax checks and git diff --check passed.
- Seven backend tests passed serially with Node and tsx. Coverage includes catalogue, mixed-pack financial and stock behavior, reports, atomic stock rollback, recovery and the new readiness tests. Two original teardown hooks collided with the append-only trigger. They now opt into the existing cleanup setting only within a local fixture transaction.
- All nine Phase 0 checks passed, including signup/login, lockout, company idempotency and backup/restore. Separate HTTP checks passed for refresh rotation, old-token rejection and cross-company denial. These are fixture checks, not proof of a recoverable production backup.
- The shared-client Node test passed for 502/503/504, dropped responses, bounded GET retries, heartbeat exclusion, mutation non-replay and dashboard request sharing. The existing browser suite passed 16 desktop/mobile scenarios using Chrome and mocked API routes. One intermediate static-server run timed out navigating to localhost. The final run used Vite preview. No real POS double-click or live gateway test was performed.

Run destructive tests only in a private temporary copy with no production configuration or backups. Provision fresh loopback PostgreSQL, point both Prisma URLs to it, explicitly set NODE_ENV=test_runner, ALLOW_TEST_RESTORE=yes and test-only signing and heartbeat values. Apply existing migrations only to that empty disposable database. Run `node --import tsx --test --test-concurrency=1 backend/tests/*.test.ts` and `npm run test:phase0` sequentially. The restore tests replace contents. Run `node --test frontend/tests/reliability.test.mjs` separately. The browser script frontend/tests/session/check.mjs expects playwright-core, Chrome and a preview at 127.0.0.1:4178. Temporary test tools were installed outside the repository.
