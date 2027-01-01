# Database growth and cost

On 26 December 2026 IST, a read-only query returned 50,356,224 bytes (48.02 MiB). PLATFORM_OVERVIEW.md recorded 50,315,264 bytes on 24 December. A 40 KiB difference is insufficient for a growth forecast. Physical size and provider-billed storage can differ.

[Neon Free pricing](https://neon.com/pricing) listed 1 GB storage, 100 CU-hours per month and 5 GB egress per project. Connected project metadata reported a 1,073,741,824-byte logical limit. Current monthly compute and egress were not established. The consumption connector is limited to eligible paid plans. Check the project's Usage page weekly and before major imports.

| Largest tables | Total MiB | Index MiB |
|---|---:|---:|
| batches | 13.60 | 7.16 |
| items | 8.26 | 4.91 |
| invoice_items | 5.71 | 3.03 |
| stock_ledger | 4.48 | 2.02 |
| purchase_items | 1.90 | 1.77 |
| idempotency_keys | 1.62 | 0.18 |

| Creation month | Invoices | Purchases | Ledger entries |
|---|---:|---:|---:|
| Oct 2026 | 253 | 33 | 2,403 |
| Nov 2026 | 250 | 25 | 1,855 |
| Dec 2026 through inspection | 251 | 30 | 1,742 |

Creation timestamps may reflect imports. The ledger is the main stock audit history. No separate general audit model was found. Cached idempotency responses and settlement JSON can duplicate transaction details by design. Measure growth separately. No evidence supports removing these records or indexes.

| Decimal storage target | Share of observed 1 GiB limit | Decision |
|---|---:|---|
| 500 MB | 47% | Review weekly trends and peak import sizes. |
| 1 GB | 93% | Treat as critical. Insufficient working margin. |
| 2 GB | 186% | Requires approved extra capacity before ingestion. |
| 3 GB | 279% | Outside the current project quota. |

Record weekly size, largest relations, index bytes, compute, outbound bytes and quota reset dates. Review capacity at 70%, prepare a verified expansion path by 85% and defer nonessential large imports when headroom is insufficient. Do not delete or split financial history to fit free quotas.

```sql
SELECT pg_database_size(current_database());
SELECT relname, pg_total_relation_size(relid) AS total_bytes,
       pg_indexes_size(relid) AS index_bytes
FROM pg_stat_user_tables WHERE schemaname = 'public' ORDER BY total_bytes DESC;
```

## Cost and future capacity

Estimated incremental cost is $0/month while existing plans remain eligible and within allowance. Existing Vercel billing and commercial plan eligibility require account verification. There is no assurance of two to three months free at the projected 2–3 GB.

First evaluate an approved in-place Neon capacity increase if limits approach. No purchase or migration is authorized. For a future AWS review compare a small managed application service, RDS PostgreSQL, encrypted S3 backups and CloudWatch against current costs including egress, restore retention and operating effort. Rehearse a private copy, validate constraints, tenant counts, balances, ledger totals and restore time. Plan a write freeze, final reconciliation, cutover and rollback before accepting new writes. Never switch back across divergent ledgers without reconciling intervening transactions.
