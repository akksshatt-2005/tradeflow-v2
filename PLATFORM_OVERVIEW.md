# TradeFlow v2 — Platform overview

**Snapshot taken 24 December 2026** · Frontend 2.0.1 · Backend 2.0.0

TradeFlow is a browser-based enterprise resource planning (ERP) and point-of-sale (POS) system for Indian pharmacies, medical stores, wholesalers and pharmaceutical distributors. Staff can manage purchases, inventory, billing, returns and payments across multiple companies while keeping each company's records separate.

The configured Neon database used **47.98 MiB** at the time of measurement. The local development folder used **448.26 MiB**, of which **97.6%** was installed dependencies.

## Business features

| Area | What users can do |
| --- | --- |
| Dashboard and reports | Review business activity, sales and purchases. |
| Medicine catalogue | Manage products, pricing, HSN codes and pack sizes. |
| Counter billing | Use keyboard shortcuts, bill strips and loose tablets together, apply discounts and print thermal or A4 invoices. |
| Inventory | Track quantities by batch, review stock movements and identify expired or near-expiry medicines. |
| Batch selection | Prioritize the earliest expiry using first-expiry-first-out (FEFO) selection. |
| Purchases and returns | Record supplier purchases, customer returns and supplier credit notes. |
| GST | Prepare tax invoices, cash memos and reports with CGST, SGST and IGST breakdowns. |
| Customers and suppliers | Maintain party records, payments, outstanding balances and settlements. |
| Administration | Manage companies, user access, drug licence details and platform licences. |
| Data management | Import and export Excel data and run database backup and restore scripts. |

## Storage usage

### Connected Neon database

A read-only PostgreSQL query using `pg_database_size(current_database())` returned **50,315,264 bytes (47.98 MiB)**. The 20 public tables and their indexes accounted for approximately **39 MiB**. The database total also includes PostgreSQL system objects and other database files.

| Largest tables | Approximate size including indexes | Contents |
| --- | ---: | --- |
| `batches` | 14.00 MiB | Medicine batches and inventory |
| `items` | 8.26 MiB | Medicine catalogue |
| `invoice_items` | 5.71 MiB | Sales invoice lines |
| `stock_ledger` | 4.48 MiB | Stock movements |
| `purchase_items` | 1.90 MiB | Purchase lines |
| `idempotency_keys` | 1.58 MiB | Records used to prevent duplicate transactions |

These six tables are a subset of the database total. Table sizes were measured with `pg_total_relation_size`.

### Local development folder

| Component | Disk usage |
| --- | ---: |
| Root dependencies | 405.59 MiB |
| Backend dependencies | 23.13 MiB |
| Frontend dependencies | 8.95 MiB |
| Git history and metadata | 5.63 MiB |
| Frontend source | About 1.50 MiB |
| Frontend build | 1.47 MiB |
| Backend source | 684 KiB |
| Backend build | 572 KiB |
| Local backups | 96 KiB |
| Prisma directory | 80 KiB |
| **Entire project folder, including other files** | **448.26 MiB** |

The frontend and backend source directories together occupied about **2.17 MiB**. Local figures reflect disk usage measured with `du` before this report was added. Builds and backups are included in the folder total.

The local folder and connected database together measured **496.25 MiB**, calculated before rounding. This sum combines separate environments. It excludes Vercel and Render deployment storage, cloud logs, additional Neon branches, retained history and provider backups. The database configured locally was queried directly. Its identity as the production database was not independently confirmed.

### Capacity examples

| Hypothetical allocation | Share used by the measured database |
| --- | ---: |
| 512 MiB | 9.37% |
| 1 GiB | 4.69% |
| 5 GiB | 0.94% |
| 10 GiB | 0.47% |
| 100 GiB | 0.047% |

Actual subscription limits, billable storage and remaining quota were not verified. To track growth, compare future measurements of batches, invoice lines, purchases and stock movements against this snapshot.

## Architecture and hosting

TradeFlow uses a three-tier architecture. The browser runs a React single-page application. It calls an Express REST API over HTTPS. The API handles authentication and business rules and uses Prisma to access PostgreSQL.

```text
Pharmacy staff and administrators
              |
    React + TypeScript on Vercel
              | HTTPS / REST
    Node.js + Express on Render
              | Prisma ORM
    PostgreSQL 18.7 on Neon
```

| Component | Documented deployment |
| --- | --- |
| Frontend | [Vercel](https://tradeflow-v2-frontend.vercel.app) |
| Backend API | [Render](https://tradeflow-v2-1.onrender.com) |
| Database | Neon PostgreSQL with pooled runtime connections and a direct connection for migrations |

The hosting layout and public URLs come from the [README](README.md) and [deployment guide](DEPLOYMENT.md). Live frontend and backend deployment versions were not verified.

## Technology stack

Package versions reflect the local installation. The PostgreSQL version came from the connected database.

### Frontend

| Technology | Version | Role |
| --- | --- | --- |
| React and React DOM | 18.3.1 | Components and browser rendering |
| React Context and Hooks | Built into React | Shared state and component logic |
| TypeScript | 5.9.3 | Static type checking |
| Vite | 6.4.3 | Development server and production bundling |
| HTML5 and CSS | Browser-native | Layout, styling and print templates |
| Lucide React | 0.475.0 | Icons |
| qrcode.react | 4.2.0 | QR codes |
| SheetJS (xlsx) | 0.18.5 | Excel import and export |

### Backend and database

| Technology | Version | Role |
| --- | --- | --- |
| Node.js | 22.14.0 locally | Server runtime |
| Express | 4.22.3 | REST API and middleware |
| TypeScript | 5.9.3 | Business logic and type checking |
| Prisma ORM and Client | 6.19.3 | Database access and schema migrations |
| PostgreSQL | 18.7 | Relational data and transactions |
| node-postgres (pg) | 8.23.0 | PostgreSQL connections |
| jsonwebtoken | 9.0.3 | JWT authentication |
| bcrypt | 5.1.1 | Password hashing |
| cors | 2.8.6 | Cross-origin request handling |
| dotenv | 16.6.1 | Environment configuration |
| SheetJS (xlsx) | 0.18.5 | Spreadsheet processing |
| tsx | 4.23.15 | TypeScript development scripts |

### Development and operations

- Git tracks source changes. npm workspaces manage the frontend and backend in one repository.
- Concurrently starts both development servers. The root package declares Node.js 18 or newer.
- Prisma manages schema migrations. Project scripts support backups, restores, password resets and session revocation.
- JWTs, refresh tokens, login attempt tracking and company-scoped access support authentication and data separation.
- Transaction handling, idempotency keys and the stock ledger help prevent duplicate postings and trace inventory changes.

This inventory describes the implementation. No independent security audit or recovery test was performed for this report.

## Database structure

The [Prisma schema](backend/prisma/schema.prisma) defines 20 models.

| Area | Models |
| --- | --- |
| Users and companies | User, Company, UserCompany |
| Authentication | RefreshToken, LoginAttempt |
| Medicines and inventory | Item, Batch, StockLedger |
| Customers and suppliers | Party |
| Purchases | Purchase, PurchaseItem |
| Sales | Invoice, InvoiceItem |
| Purchase returns | PurchaseReturn, PurchaseReturnItem |
| Financial transactions | SupplierSettlement, Payment |
| Licensing | License |
| Monitoring and duplicate prevention | Heartbeat, IdempotencyKey |

## Project references

- [Workspace scripts and runtime requirements](package.json)
- [Frontend dependencies](frontend/package.json)
- [Backend dependencies](backend/package.json)
- [Dependency lockfile](package-lock.json)
