# Backend reliability plan

Branch `fix/backend-reliability-monitoring` · released through PR 2 on 26 December 2026 IST

## Change inventory

All paths are relative to the repository. Existing package-lock.json edits and the user's PLATFORM_OVERVIEW.md are excluded.

| Changed files | Behavior |
|---|---|
| backend/src/server.ts, config/runtime.ts and prisma.ts (both under backend/src) | Load environment before client construction. Require production JWT and database settings, retain one Prisma client, use PORT, avoid schema writes, drain connections on SIGINT/SIGTERM with a 15 s ceiling. Fatal exceptions exit nonzero. |
| backend/src/routes/health.ts and backend/src/utils/readiness.ts | Keep both health aliases and existing response fields. Set no-store. Add /ready and /api/ready. Keep legacy /health/db status 500 on failure. Require essential initialization before application dispatch. |
| backend/src/utils/logger.ts | Per-request UUID, duration, method, route template, status and sanitized lifecycle/error events. No raw exceptions or query parameters. Quiet successful probes. |
| backend/src/middleware/{company,idempotency,licenseCheck}.ts | Replace raw exception logging. Membership, license and key rules remain unchanged. |
| backend/src/routes/{auth,companies,gst,inventory,invoices,items,licenses,parties,purchaseReport,purchaseReturns,purchases,salesReport,settlements}.ts | Redact raw log parameters and internal 500 messages. Keep application-specific validation and conflict handling. |
| frontend/api/gateway.js | Forward request correlation and idempotent replay headers. |
| frontend/src/api/client.ts | Retry eligible GET/HEAD requests after 1, 2 and 4 s within 90 s including caller cancellation. Exclude the legacy writing heartbeat. Share concurrent plain dashboard/company reads per company, clear on session changes and mutations. Preserve the existing single 401 refresh flow. |
| frontend/src/pages/POSBilling.tsx | Take the submission lock synchronously before awaiting. Release in finally. Retain the stable create key. |
| backend/tests/{mixedPacks,salesReport}.test.ts | Scope the existing ledger cleanup setting to each loopback fixture teardown transaction. No production bypass added. |
| backend/tests/reliability.test.ts, frontend/tests/reliability.test.mjs | Cover recovery, redaction, deadlines, concurrency, connection defaults, retry limits, uncertain writes and read isolation. |
| DEPLOYMENT.md and six new root guides | Align operating instructions, measurements, risks and release gates. |

## Failure behavior

Startup performs no DDL. The first readiness or business request checks users, idempotency storage and the enabled stock-ledger trigger. Subsequent readiness calls use SELECT 1. A single database operation is shared across simultaneous probes. HTTP waits up to four seconds. The underlying promise retains the slot until it settles. A failed check delays another attempt for one second. A stale P1017 socket permits one additional read. Ordinary business calls do not issue a probe before every query. A failure after initialization can still surface as a route-specific 500 until the next readiness check.

Runtime URL defaults are five connections per process, eight seconds to connect, ten seconds for pool acquisition and 45 seconds socket wait. Existing positive URL options win. These are driver limits, not a total transaction deadline. Validate long reports and imports on representative data. Keep the direct migration URL separate. Never retry a financial transaction on a timeout. Reconcile uncertain outcomes by invoice number, ledger and payment records before manual resubmission. Key reservation covers participating POST routes only.

## Follow-up

1. Correlate incident times, request IDs, deploy events, memory, service-hour consumption and Neon compute state. SIGKILL and platform suspension may leave no application shutdown event.
2. Confirm the release gates in [deployment and rollback](DEPLOYMENT_AND_ROLLBACK.md). Monitor proposed timeouts against long reports before rollout.
3. Measure the candidates in [the audit](INFRASTRUCTURE_AUDIT.md) using isolated representative data before changing business queries. Avoid unapproved indexes or schema changes.
