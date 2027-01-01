# TradeFlow v2 infrastructure audit

26 December 2026 · Local base `508a8da` · Render live backend `8be0ccd` at inspection

## Evidence and incident assessment

Read-only Render inspection found a Free service at https://tradeflow-v2-1.onrender.com, auto-deploy from main, backend root, no HTTP health path. The live build is `npm install && npm run build`, followed by `npm start`. The former deployment guide also ran migrations and generated Prisma twice. No Render blueprint was found. Git comparison showed frontend differences between the two revisions. The deployed Vercel revision, production environment values and Node version were not verified. Local Node 22.14.0, Express 4.22.3, Prisma 6.19.3. The root engine range >=18 does not pin a supported release. Verify a patched [Node LTS](https://nodejs.org/en/about/previous-releases) in Render build logs before release.

The latest 100 application log lines sampled for 24–25 December contained five listener starts and 24 PostgreSQL connection closures. Five startup-to-bootstrap log intervals were about two seconds. That message was unconditional. No corroborating OOM, binding failure, fatal initialization, pool exhaustion, unhandled rejection or failed rollout was identified in the samples. Retention and sample size limit this conclusion. No incident timestamp linked a manual restart to a specific failure.

| Severity | Evidence in the baseline | Action |
|---|---|---|
| High | [Render Free](https://render.com/docs/free) sleeps after 15 idle minutes. A roughly one-minute wake can overrun the 55 s upstream deadline in frontend/api/gateway.js and the 60 s function limit in frontend/vercel.json. | Permit idle sleep, show bounded recovery and measure cold requests separately. |
| High | backend/src/server.ts listened before running repeated DDL, including trigger replacement. Individual failures were swallowed. | Remove startup DDL. Validate essential schema on demand. |
| High | Closed PostgreSQL connections in logs. A local restart reproduced P1017 on the first recovery probe. | Share and bound probes, retry that specific read once. See [measurements](PERFORMANCE_BENCHMARK.md). This does not establish the historical incident cause. |
| Critical | frontend/src/api/client.ts applied its 90 s retry loop to mutations. backend/src/middleware/idempotency.ts reserves keys only for selected POSTs. | Stop infrastructure replay, preserve explicit pre-handler authentication recovery and lock POS submission synchronously. |
| High | backend/src/routes/health.ts exposed DB messages, lacked deadlines and cache controls. Several route catches logged full errors. | Sanitize errors and log request IDs, route templates, duration and status. |
| High | backend/src/routes/licenses.ts has fallback administrator credentials. server.ts accepts broad preview and substring-based local origins. | Verify private production overrides. Review hardening separately because changing access behavior is outside this release. |
| Medium | No shutdown handling, HTTP health path or runtime pool bounds in source. | Drain HTTP, disconnect Prisma, validate configuration, configure health separately. |

## Execution path

React/Vite uses Vercel /trade-api for the canonical backend. The gateway forwards selected headers and buffers upstream bodies. Session setup probes /health/db, can fall back to the direct host and shares token rotation. AuthContext has an existing recovery UI and bounded retries. Independent superadmin and GST fetches are outside the shared-client retry policy.

Express now loads configuration before Prisma, validates production JWT and database configuration, binds PORT on 0.0.0.0, then initializes the database lazily. Middleware order is request observation, credentialed CORS, security headers, in-memory 300/minute IP limit, JSON parsing, public probes, initialization gate and dual API route mounts, 404 and error handling. Liveness already bypasses the limiter. Readiness retains rate limiting. Validate proxy address attribution before changing proxy trust. Login lockout remains five failures for ten minutes. Rate-limit cleanup uses an unreferenced five-minute timer. No backend keep-alive scheduler was found. External jobs were not inventoried.

## Performance review

| Path under backend/src/routes | Evidence and next measurement |
|---|---|
| auth.ts | Login reads attempt state and memberships, verifies bcrypt and creates a session. Separate hashing from DB time without weakening authentication. |
| inventory.ts | Summary materializes all positive-stock batches and values them in JS. Batches can return the whole tenant. Ledger listing uses a limit. Profile payload bytes, heap and date-range queries. |
| items.ts | Paged search and case-insensitive matching. Dashboard.tsx can request 2,000 products during selection. Measure actual result cap and search plans. |
| invoices.ts | Invoice numbering scans financial-year numbers. Preserve ordering, uniqueness, FEFO and stock transactions while measuring larger bills. |
| purchases.ts | Cancellation validation looks up dependent returns and invoices inside a line loop. Listing can fetch 1,000 payments. Trace statement counts and transferred rows. |
| parties.ts, settlements.ts | Payment history and settlement calculations can read broad related datasets. Check date filters and tenant-specific cardinalities. |
| gst.ts, salesReport.ts, purchaseReport.ts | Aggregation, spreadsheet generation and buffered gateway responses can amplify peak memory. Measure export sizes and peak RSS on isolated fixtures. |

No plan evidence yet warrants index changes. Review tenant/date composites and search indexes with representative EXPLAIN plans in isolation. No financial queries or transaction boundaries were rewritten.
