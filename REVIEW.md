# TradeFlow v2 release review

Base commit `d5684e9`. Hold production rollout until the staging checks below pass. This review covered repository structure, build configuration, migrations and selected application flows. It did not validate every route or certify accounting or pharmacy compliance.

## Changes and evidence

| Area | Finding and change | Verification |
| --- | --- | --- |
| Sales | Creation wrote a previously read balance. Creation and revision now use an atomic decrement scoped to company, item and batch. The stored expiry timestamp must be later than the invoice timestamp. Negative balances remain supported. | Concurrent deductions of 3 and 4 from 5 produced −2. Wrong-company and expiry-boundary writes failed. A rejected second line rolled back the first. Tested at the Prisma helper level. |
| Retries | The old response could arrive before its retry key was saved. POST requests with keys now reserve before dispatch and check the user, company, endpoint and body. | Two consecutive runs passed simultaneous submissions, replay and changed-body rejection on company creation. |
| Database | The original seven migrations omitted return and license tables, company details and batch conversion factors. The eighth supplies them. Startup no longer rewrites historical invoice dates or existing 12% tax rates. | All eight applied on disposable PostgreSQL 19 beta. Signup, login, company loading, heartbeat, throttling and recovery passed. |
| Recovery | Previous exports covered seven tables. A cascading truncate could erase omitted data, and timestamp restore failed. Exports now read 20 application tables in one snapshot. Restore checks completeness and counts inside an atomic workflow. | A partial file was refused and a changed batch restored with the original date, decimals and stock. Other business tables still need populated staging fixtures. |
| UI | Expiry alerts now distinguish failure, empty inventory alerts and unmatched filters. Added retry, 30-day view, generic search, responsive scrolling and pagination. | React renderer with a simulated failure and 32 fixture rows verified retry, pagination, day 30, generic search and clearing filters. No real-browser walkthrough. |
| Performance | Dashboard, admin portal and individual sections load on demand. Inventory summary selects fewer fields. | Production build passed. Splitting tabs reduced the dashboard chunk from 1,197.91 to 121.23 kB before gzip. Entry chunk was 193.90 kB. This measures file sizes, not user-perceived latency. |

## Before release

1. Snapshot the existing database with provider tooling and rehearse migration on a copy with the production PostgreSQL version and role. Earlier startup SQL may have created objects with different constraints. Check row-level access and compare the resulting schema with Prisma. Startup still attempts DDL. Move remaining schema changes to migrations before using a restricted runtime role.
2. Set a stable, private JWT_SECRET in production. Existing sessions may need to sign in again. Development without a secret uses a new key on restart. Review active retry keys before rollout since key scoping changed. Reconcile interrupted requests before retrying. A crash between committing the business record and saving the response can leave a pending key for 24 hours.
3. Confirm pharmacy policy for month-only expiries, time zones and backdated invoices. The check uses the invoice timestamp and does not prevent backdating. Reconcile real POS sales, edits, returns, payments, GST reports and ledger balances with multiple concurrent operators. Review manual adjustments in backend/src/routes/items.ts, which still include absolute stock writes.
4. Test restore with realistic volumes, all business tables populated and isolated credentials. The application export holds data in memory with a two-minute transaction timeout. It excludes schema, database roles and non-application tables. Retain independent encrypted database backups. Never run old cascading SQL exports on live data.
5. Check keyboard and mobile flows in a browser, including switching companies and a stale tab after a deployment. Load-test large catalogs. Expiry pagination limits rendered rows but still downloads all matches. No live deployment, full end-to-end suite or load benchmark was performed.

## Reproduce

Run from the repository root with Node 24, npm and both DATABASE_URL and DIRECT_URL pointing to the same **disposable PostgreSQL database**. The verification suites replace table contents and create test users. Run them sequentially.

```sh
npm ci
npm run build
npm run prisma:migrate
NODE_ENV=test_runner ALLOW_TEST_RESTORE=yes npm run test:phase0
NODE_ENV=test_runner ALLOW_TEST_RESTORE=yes ./node_modules/.bin/tsx --test backend/tests/stockRecovery.test.ts
```
