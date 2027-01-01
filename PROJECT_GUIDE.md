# TradeFlow v2 — Pharmacy ERP and billing guide

TradeFlow is a browser app for Indian medical stores, wholesalers and distributors. A business can receive medicines from suppliers, sell whole packs or loose units, track expiry by batch, take returns, reconcile outstanding bills and prepare GST reports. One login can switch between businesses. A separate administrator portal manages access licences for businesses using the software.

This guide describes the local source on 26 December 2026, frontend 2.0.1 and backend 2.0.0. It covers the code paths and configuration available here. Live deployments, third-party accounts, data accuracy and regulatory compliance have not been verified.

[Features](#features) · [Integrations](#integrations) · [Architecture](#architecture) · [Setup](#setup) · [Rebuild checklist](#rebuild-checklist) · [API inventory](#api-inventory) · [Data dictionary](#data-dictionary)

## How one batch moves through the business

Suppose a pharmacy receives ten strips of ten tablets plus one free strip. The purchase adds **110 tablets** to the batch. Selling two strips and three tablets removes **23**, leaving **87**. A patient return of three adds them back, bringing the balance to **90**. Returning one strip to the supplier reduces the balance to **80**.

The purchase bill charges for the paid quantity. The free strip affects stock. The sale affects customer dues if unpaid. A patient refund and a supplier credit note have different financial meanings even when they concern the same batch. Recording payment against a bill should change the amount due without moving stock again. Use this example as a reconciliation test when rebuilding.

## Features

### Accounts, companies and licences

- **Sign up and sign in.** Usernames are trimmed, lowercased and at least three characters. Passwords require at least eight characters and retain whitespace. The server hashes passwords with bcrypt, tracks failed attempts and supports refresh and logout.
- **Select a business.** Restore the user's last valid company, automatically enter a sole company where applicable, or use the company selector. Create or edit business identity, address, contact, GSTIN and drug licence details. GSTIN lookup can help populate the form. Company deletion and clearing business data are separate destructive backend operations.
- **Membership.** Creation links the creator as owner. A user can belong to multiple companies through UserCompany. The server checks membership on company-scoped requests. A role field exists, but a full staff invitation and granular permission editor was not found.
- **Commercial access.** Company creation binds a matching pre-issued licence or grants a 14-day trial. View current status and activate a key. New sales and purchase creation explicitly check for a licence and expiry, with a default seven-day grace period. Suspension also affects login, refresh and company access. Check each endpoint before assuming expiry makes the entire app read-only.
- **Platform administration.** Open `/superadmin`, `/admin` or `#superadmin`. Separate login, vendor and licence creation, generated credentials, licence list, Excel export, copyable client handover, password reset, extension, exact expiry change, status changes and deletion. The schema describes trial, retail, wholesale and enterprise plans. Plan names alone do not establish feature limits.

**Credential risk.** The [licence router](backend/src/routes/licenses.ts) stores readable vendor passwords on licence records and returns them to the admin portal. This is separate from the hashed user login password. Before production use, replace password retrieval with single-use onboarding or reset links, remove stored copies and rotate affected credentials.

### Dashboard and navigation

The [dashboard](frontend/src/pages/Dashboard.tsx) shows medicine count, active batches, stock at cost, stock at retail and batches nearing expiry within 90 days. It provides shortcuts into billing, purchases and returns, company switching, settings and licence information. Stock at retail is potential selling value, separate from sales revenue.

| Context | Keyboard actions |
|---|---|
| Workspace | Alt+D dashboard, Alt+S sales, Alt+B purchases, Alt+M medicines, Alt+C credit notes, Alt+T settlements, Alt+G GST |
| Billing | F1 doctor, F2 save or focus patient when empty, F3 medicine search, Ctrl+Enter save, Alt+S back |
| Purchase entry | F2 submit, F4 new medicine, Alt+A add row, Alt+D remove active row when possible, Escape close search |

### Medicine catalogue, batches and expiry

- Search and page through medicines, inspect details, add, edit or delete records. Maintain SKU, product name, manufacturer, pack conversion, unit, HSN and GST information. See [SKU generation](backend/src/utils/skuGenerator.ts) and the bundled [reference catalogue](backend/src/data/book1Medicines.json). Both applications contain catalogue JSON. Keep the copies synchronized when updating suggestions.
- Download a spreadsheet template, import medicine rows in bulk and export the catalogue. Reference suggestions and the company's own inventory are separate. Creating a medicine alone does not establish available stock.
- For one medicine, maintain multiple numbered batches with expiry, cost, selling price, MRP and quantity. Batch details can be added, edited and removed through the catalogue. Review the ledger for movement history.
- Search batches and filter all, upcoming within 90 days, urgent within 30 days and expired stock. The urgent group overlaps the upcoming group. First-expiry-first-out (FEFO) suggestions prioritize earlier expiry. [Sale stock deduction](backend/src/utils/saleStock.ts) rechecks company, medicine, batch and expiry strictly after the invoice date. It permits negative balances. Decide whether to retain that behavior before rollout.

### Suppliers, customers and balances

[Suppliers & Clients](frontend/src/pages/Parties.tsx) maintains party ledgers. Capture display and mailing names, contact and address details, tax registration category, GSTIN, licence information, opening debit or credit and balancing method. The data model includes bill-by-bill and on-account methods and Schedule H notice preferences.

- Search and edit records, use GST autofill, download a template, bulk import and export parties.
- View statements and unpaid bills, record payment vouchers, void incorrect payments and export statements. Distinguish customer collections from supplier payments. Check the remaining bill balance after a partial payment or reversal.
- The UI protects the default Cash party. The delete button calls `DELETE /api/parties/:id`, but [the router](backend/src/routes/parties.ts) has no matching party deletion handler. Payment deletion is implemented separately.

### Purchases and inward stock

1. Open [New Purchase](frontend/src/pages/NewPurchase.tsx). Select or quickly create a supplier, enter bill reference and date, and choose payment details.
2. Search medicines or create one inline. Enter batch, expiry, pack size, charged quantity, free quantity, purchase rate, MRP, discounts and GST. Add or remove rows before saving.
3. The [purchase handler](backend/src/routes/purchases.ts) converts quantities to base units, calculates line amounts, writes bill and lines, updates batches and records stock movement. Inward quantity includes free units. Editing must account for the previous quantities.
4. In Purchases, search by date, text or status, review bills and payment activity, open details, edit, export, record payments or void errors. The API has distinct cancellation and deletion routes. Verify their stock and payment effects before exposing destructive actions in a new client.

### Counter sales, printing and sales history

1. [POS Billing](frontend/src/pages/POSBilling.tsx) supports patient and doctor entry, customer details, GST billing or cash memo, invoice numbering and medicine search. Select a batch and combine packs with loose units.
2. The [invoice handler](backend/src/routes/invoices.ts) calculates gross value, line discounts, taxable amounts, CGST and SGST or IGST, bill discount and final totals. Preserve rounding order when reproducing invoices. Store line details so changes to today's catalogue do not redefine historical sales.
3. Record payment and balance. The schema describes cash, UPI, card, credit and split modes. Bills use paid, partial or unpaid status. These are accounting records. Confirm which options each form offers before extending a payment workflow.
4. Preview and print using the [invoice template](frontend/src/components/TaxInvoiceModal.tsx), company information, tax breakdown, amount in words, terms, optional branding, bank details and UPI QR. Test actual paper margins and scaling on each printer.
5. In Sales, search and filter invoices and returns, inspect or edit transactions, reprint, export sales, collect balances and void payments. Invoice cancellation, invoice deletion and return voucher deletion have separate API operations.

### Returns and settlements

| Workflow | Inputs and effect |
|---|---|
| Patient return | Choose one or more batches, strips and loose units. Apply discounts or a custom refund total. Quick return increments batch quantity and groups ledger entries by voucher. Review, edit or delete by voucher number. Sales reporting includes refund totals. |
| Supplier return / credit note | Select supplier and batch lines, prepare a multi-item return slip, review amounts and remove goods from stock and reduce the supplier outstanding balance. Browse, create, edit and delete credit notes. PurchaseReturn and PurchaseReturnItem retain the document. |
| Manufacturer stock report | Select manufacturer and inspect batch quantities, valuation and expiry exposure. See [report component](frontend/src/components/ManufacturerStockReport.tsx). |
| Supplier settlement | Choose manufacturer, optional supplier filter and date range. Calculate sales at cost price (PTR), optionally deduct patient returns at cost, inspect net units and payable amount, record payout, preview print, open history or delete a record. A maintenance endpoint also exists for purging invalid returns. |

A settlement answers how much is payable for products sold over a period. A purchase payment answers how much of a supplier bill has been paid. Reconcile the two before using both for the same liability. The settlement calculation is in [settlements.ts](backend/src/routes/settlements.ts).

### GST and accountant reports

[GST & CA Reports](frontend/src/pages/GstReports.tsx) provides date ranges, month and quarter presets, financial-year selection and Excel download. The full-year shortcut labels FY 2026–27 in this snapshot. Review that preset at rollover.

| Report | Intended use |
|---|---|
| GSTR-3B summary | Review aggregate tax figures |
| GSTR-1 | Inspect outward sales |
| GSTR-2 | Review purchases and input tax figures |
| GSTR-4 | Review composition reporting figures |
| HSN summary | Group goods by classification |
| Date-wise register | Compare sales and purchases over time |
| Date/party-wise GST | Review sales by counterparty and date |

The sales and purchase registers also provide server-side search, dates and pagination. Both report handlers default to 25 rows and cap requests at 250. Check exports against totals across all pages. These reports support preparation and review. No GST return submission, IRN generation or e-way bill service was identified.

### Company preferences

[Settings](frontend/src/utils/companySettings.ts) use browser local storage keyed by company, including a legacy bank-settings key. Configure bank, account, branch, IFSC, UPI ID and payee, jurisdiction, three terms lines, interest rate, drug licences 20B and 21B, FSSAI, doctor requirement, logo and signature. Paper presets include A4 portrait, A5 landscape and 80 mm thermal. Other options cover QR visibility, invoice prefix and starting number, financial-year reset, expiry warning days, low stock and negative stock.

Review all prefilled bank and licence values before printing. Settings may differ across devices and can disappear when browser data is cleared. A saved preference does not guarantee server enforcement. For example, batch filters use fixed thresholds and the sale write permits negative stock.

## Integrations

| Component | Connection and responsibility |
|---|---|
| Vercel | Serves Vite output, rewrites SPA routes and forwards `/trade-api/*` through [gateway.js](frontend/api/gateway.js). [vercel.json](frontend/vercel.json) specifies Singapore and a 60-second function duration. |
| Render | Runs the Express service. The gateway contains a fixed Render origin. Update it and the client defaults together when cloning. |
| Neon PostgreSQL | Documented database host. Prisma uses a pooled runtime URL and a direct migration URL. PostgreSQL tables store business and authentication data. Browser code calls the API. |
| Sandbox GST / GSP | Authenticated GST lookup checks GSTIN format, searches existing party data, then optionally authenticates with Sandbox and searches GSTIN details. Keys beginning with `key_test_` select the test host. An offline parser derives state and PAN when live data is unavailable. Display the source because parsing cannot confirm registration. |
| SheetJS / xlsx | Browser spreadsheet templates, imports and exports, plus backend GST workbook creation. Check column names, date conversion, leading zeros, duplicates and row errors with a small sample first. |
| QR and payment apps | qrcode.react encodes a `upi://pay` link on the invoice. No payment-provider callback or automatic bank reconciliation was found. Staff must confirm receipt separately. |
| Printing and sharing | Browser print dialog and clipboard. Vendor handover text is formatted for manual WhatsApp sharing. No automated WhatsApp delivery was found. |
| Monitoring | Health, readiness, database connectivity and heartbeat routes support external probes. Heartbeat can use the `x-heartbeat-key` header. See [monitor setup](UPTIME_MONITORING_SETUP.md). External scheduling was not checked. |

The bundled medicine JSON is a local reference source. No live pharmaceutical catalogue sync was found. The standalone [agent router tool](tools/agentrouter-proxy/README.md) is separate from the pharmacy application.

## Architecture

```text
React browser workspace
  → Vercel gateway or direct API
  → Express middleware and business routes
  → Prisma transactions
  → PostgreSQL
```

- **Workspace.** npm workspaces coordinate frontend and backend. React 18, TypeScript, Vite 6, hooks, Context, CSS and Lucide icons power the UI. [App.tsx](frontend/src/App.tsx) selects authentication, company selection, workspace or admin portal. Dashboard tabs manage the main screens. Error boundaries and connection feedback help recover from failures.
- **Sessions.** [AuthContext](frontend/src/context/AuthContext.tsx) and the [API client](frontend/src/api/client.ts) restore sessions. Access JWTs last 15 minutes. Refresh tokens last seven days and rotate. The browser stores refresh credentials in local storage, shares an in-flight refresh and uses Web Locks where available to coordinate tabs. Protect browser storage from script injection and clear sessions on shared devices.
- **Requests.** Supply `Authorization: Bearer <access-token>` and `x-company-id` for company requests. The client probes `/health/db` for up to 90 seconds when selecting an available route. It avoids racing business writes or token rotation across two origins.
- **Server.** Node, Express 4, TypeScript, Prisma 6, PostgreSQL, pg, dotenv, cors, jsonwebtoken and bcrypt. [server.ts](backend/src/server.ts) mounts middleware, origin checks, request observation, API rate limiting, JSON parsing, health checks, initialization guard, route groups and error handling.
- **Duplicate protection.** Reuse one `Idempotency-Key` for retries of the same action. [Middleware](backend/src/middleware/idempotency.ts) checks request hashes, tracks in-progress requests and caches successful responses with a 24-hour expiry. It only processes POST and only where mounted. A PUT route listing this middleware still skips its protection.
- **Persistence.** Company owns records. Item has batches. StockLedger explains quantity changes. Purchase, Invoice and PurchaseReturn each have line tables. Patient returns use ledger vouchers. Payment and SupplierSettlement serve separate workflows. See the field inventory below for the remaining models.

## Setup

Use Node.js 22 as a reference environment (the root package declares 18 or newer), npm and a fresh PostgreSQL database. The following commands assume the repository root and a new development environment.

```sh
npm ci
cp -n backend/.env.example backend/.env
# Configure the development database and secrets before continuing.
npm run prisma:generate
npm run prisma:migrate
npm run dev
```

| Where | Variable | Purpose |
|---|---|---|
| Backend | DATABASE_URL, DIRECT_URL | Runtime and migration connections to the same intended database. Use a pooled runtime URL and direct schema connection on Neon. |
| Backend | JWT_SECRET | Private signing secret. Production startup checks this and DATABASE_URL. |
| Backend | SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD | Set unique admin credentials. Remove hardcoded fallback credentials in [licenses.ts](backend/src/routes/licenses.ts) before public use. |
| Backend | PORT, NODE_ENV, ALLOWED_ORIGINS | Local API defaults to 5001. Set production mode and a comma-separated list of allowed browser origins for deployment. |
| Backend | HEARTBEAT_KEY | Shared secret for heartbeat writes. |
| Backend | SANDBOX_API_KEY, SANDBOX_API_SECRET | Optional live GST provider credentials. GSP_API_KEY and GSP_API_SECRET are aliases. |
| Frontend | VITE_API_URL | Public API origin. Local default is http://localhost:5001. Never put secrets in Vite client settings. |
| Build | STRICT_BUILD_CHECK | Set to true to require an explicit API URL during the Vite build. |

Visit http://localhost:3000 and check http://localhost:5001/health, then /ready and /health/db. Sign up, create a test business and check its trial. Add a supplier and medicine, receive stock and run the example above. Use synthetic patient and financial data.

**Deployment.** Run `npm run build` at the root to build both workspaces. The documented Render root is `backend`, with `npm install && npm run build` and `npm start`. The Vercel root is `frontend`, with `npm run build` and output `dist`. Apply reviewed migrations as a separate release step. Check gateway routing, CORS, login, refresh and company access after release. See [deployment](DEPLOYMENT.md) and [rollback](DEPLOYMENT_AND_ROLLBACK.md).

**Operations.** Root scripts include `db:backup`, `db:restore`, `user:reset-password`, `user:revoke-sessions` and `test:phase0`. Protect backup files as sensitive data. [Restore](backend/src/scripts/restore.ts) can select the newest backup by default and truncate application tables. Rehearse on an isolated database and verify counts, balances and stock before any real recovery. Review one-off import, licence seeding, GST update and company clearing scripts in [backend/src](backend/src) separately from normal setup.

## Rebuild checklist

These are recommended implementation and acceptance steps. They also identify checks that require a running system.

1. **Start with isolation.** Apply the [migrations](backend/prisma/migrations), create two users and two companies, and verify that changing company or record IDs cannot expose another business. Review GST lookup specifically because its cached party query can omit the company filter. Test session expiry, logout, suspension and browser tab refresh.
2. **Establish stock units.** Use integer base units, batch-specific conversion when available and the item factor otherwise. Preserve decimal money fields and the unique company, medicine and batch-number combination. Verify different pack sizes for the same medicine.
3. **Post purchases and sales atomically.** Commit header, lines, batch movement and ledger together. Check free goods, mixed packs, expired batches, concurrent checkout, negative stock policy, edits, cancellation, repeated clicks and a network timeout after saving. Reconcile the opening balance plus movements to closing stock.
4. **Reconcile returns and money.** Test patient refund edits, supplier returns exceeding available stock, partial receipts, payment voids and supplier settlement with and without return deductions. Compare the party statement to the unpaid bills. Check that the same refund is counted only once.
5. **Validate outputs.** Compare invoices, statements, tax summaries, workbooks and printed totals for the same dates. Include month-end and financial-year boundaries, discounts, interstate sales and more than 250 records. Have the business review tax calculations, prescription controls and printed details before operational use.
6. **Prepare for recovery.** Test the gateway and direct connection, cold starts, database unavailability, licence expiry, backup restoration and rollback. Review patient data retention, access permissions, log redaction and browser storage on shared terminals.

Existing checks cover [backend catalogue, mixed packs, reports, reliability and stock recovery](backend/tests), [frontend reliability](frontend/tests/reliability.test.mjs) and [browser sessions](frontend/tests/session/README.md). See also [performance measurements](PERFORMANCE_BENCHMARK.md), [growth planning](DATABASE_GROWTH_PLAN.md) and [the existing platform overview](PLATFORM_OVERVIEW.md).

## API inventory

Each row links to the handler source for payloads, responses and validation. Combine the group with the path in its last column. For example, the invoice report is `GET /api/invoices/report`. The server also mounts these groups without `/api`. A slash alone means the group root. In addition, `GET /` identifies the service and `GET /ready` and `GET /api/ready` check readiness.

| Group | Method | Relative paths |
|---|---|---|
| [/api/auth](backend/src/routes/auth.ts) | POST | `/signup`, `/login`, `/refresh`, `/logout` |
| [/api/companies](backend/src/routes/companies.ts) | GET | `/mine` |
| [/api/companies](backend/src/routes/companies.ts) | POST | `/`, `/:id/clear-data` |
| [/api/companies](backend/src/routes/companies.ts) | PUT | `/:id` |
| [/api/companies](backend/src/routes/companies.ts) | DELETE | `/:id` |
| [/api/gst](backend/src/routes/gst.ts) | POST | `/lookup` |
| [/api/gst](backend/src/routes/gst.ts) | GET | `/gstr3b`, `/gstr1`, `/gstr2`, `/gstr4`, `/hsn-summary`, `/datewise-register`, `/partywise-sales`, `/export-excel` |
| [/api/health](backend/src/routes/health.ts) | GET | `/`, `/db`, `/heartbeat` |
| [/api/health](backend/src/routes/health.ts) | POST | `/heartbeat` |
| [/api/inventory](backend/src/routes/inventory.ts) | GET | `/summary`, `/expiring`, `/batches`, `/ledger`, `/patient-returns` |
| [/api/inventory](backend/src/routes/inventory.ts) | DELETE | `/patient-returns/:voucherNumber` |
| [/api/inventory](backend/src/routes/inventory.ts) | PUT | `/patient-returns/:voucherNumber` |
| [/api/inventory](backend/src/routes/inventory.ts) | POST | `/quick-return` |
| [/api/invoices](backend/src/routes/invoices.ts) | GET | `/report`, `/next-number`, `/fefo-suggestions`, `/`, `/:id` |
| [/api/invoices](backend/src/routes/invoices.ts) | POST | `/`, `/:id/payment`, `/:id/cancel` |
| [/api/invoices](backend/src/routes/invoices.ts) | PUT | `/:id` |
| [/api/invoices](backend/src/routes/invoices.ts) | DELETE | `/:id`, `/payments/:paymentId` |
| [/api/items](backend/src/routes/items.ts) | GET | `/catalog`, `/`, `/:id` |
| [/api/items](backend/src/routes/items.ts) | POST | `/`, `/bulk-import`, `/:itemId/batches` |
| [/api/items](backend/src/routes/items.ts) | PUT | `/:id`, `/:itemId/batches/:batchId` |
| [/api/items](backend/src/routes/items.ts) | DELETE | `/:id`, `/:itemId/batches/:batchId` |
| [/api/licenses](backend/src/routes/licenses.ts) | POST | `/superadmin/login`, `/activate`, `/admin/generate`, `/admin/:id/reset-password`, `/admin/:id/extend`, `/admin/:id/expiry`, `/admin/:id/status` |
| [/api/licenses](backend/src/routes/licenses.ts) | GET | `/current`, `/admin/list` |
| [/api/licenses](backend/src/routes/licenses.ts) | PATCH | `/admin/:id/reset-password`, `/admin/:id/extend`, `/admin/:id/expiry`, `/admin/:id/status` |
| [/api/licenses](backend/src/routes/licenses.ts) | DELETE | `/admin/:id` |
| [/api/parties](backend/src/routes/parties.ts) | GET | `/`, `/:id`, `/:id/statement`, `/:id/unpaid-bills` |
| [/api/parties](backend/src/routes/parties.ts) | POST | `/bulk-import`, `/`, `/:id/payments` |
| [/api/parties](backend/src/routes/parties.ts) | PUT | `/:id` |
| [/api/parties](backend/src/routes/parties.ts) | DELETE | `/payments/:paymentId` |
| [/api/purchase-returns](backend/src/routes/purchaseReturns.ts) | GET | `/`, `/:id` |
| [/api/purchase-returns](backend/src/routes/purchaseReturns.ts) | POST | `/` |
| [/api/purchase-returns](backend/src/routes/purchaseReturns.ts) | PUT | `/:id` |
| [/api/purchase-returns](backend/src/routes/purchaseReturns.ts) | DELETE | `/:id` |
| [/api/purchases](backend/src/routes/purchases.ts) | GET | `/report`, `/`, `/:id` |
| [/api/purchases](backend/src/routes/purchases.ts) | POST | `/`, `/:id/payment`, `/:id/cancel` |
| [/api/purchases](backend/src/routes/purchases.ts) | PUT | `/:id` |
| [/api/purchases](backend/src/routes/purchases.ts) | DELETE | `/payments/:paymentId`, `/:id` |
| [/api/settlements](backend/src/routes/settlements.ts) | GET | `/manufacturers`, `/manufacturer-stock`, `/calculate`, `/history`, `/:id` |
| [/api/settlements](backend/src/routes/settlements.ts) | POST | `/record`, `/purge-invalid-returns` |
| [/api/settlements](backend/src/routes/settlements.ts) | DELETE | `/:id` |

## Data dictionary

The following list uses Prisma field names, grouped by model. It excludes relation objects and includes their stored foreign keys. See the [schema](backend/prisma/schema.prisma) for types, defaults, indexes, physical column names and cascade behavior.

**User**

`id`, `username`, `passwordHash`, `createdAt`, `updatedAt`

**Company**

`id`, `name`, `gstin`, `drugLicenseNo`, `phone`, `email`, `address`, `city`, `state`, `pincode`, `createdAt`, `updatedAt`

**UserCompany**

`id`, `userId`, `companyId`, `role`, `createdAt`, `updatedAt`

**RefreshToken**

`id`, `userId`, `tokenHash`, `expiresAt`, `createdAt`

**LoginAttempt**

`id`, `username`, `ipAddress`, `failedAttempts`, `lockedUntil`, `lastAttemptAt`, `createdAt`

**Heartbeat**

`id`, `lastSeen`, `serviceName`, `metadata`

**IdempotencyKey**

`key`, `endpoint`, `requestHash`, `statusCode`, `responseBody`, `createdAt`, `expiresAt`

**Item**

`id`, `companyId`, `sku`, `name`, `genericName`, `manufacturer`, `hsnCode`, `gstRate`, `unit`, `conversionFactor`, `minStockLevel`, `createdAt`, `updatedAt`

**Batch**

`id`, `companyId`, `itemId`, `batchNumber`, `expiryDate`, `mrp`, `ptr`, `pts`, `currentStock`, `conversionFactor`, `createdAt`, `updatedAt`

**Party**

`id`, `companyId`, `name`, `type`, `station`, `accountGroup`, `balancingMethod`, `openingBalance`, `openingBalanceType`, `mailTo`, `address`, `pincode`, `state`, `stateCode`, `country`, `phone`, `mobile`, `faxNo`, `email`, `website`, `contactPerson`, `designation`, `gstin`, `drugLicenseNo`, `dlExpiryDate`, `fssaiNo`, `fssaiExpiryDate`, `panNo`, `scheduleHNotice`, `holdPayment`, `ledgerCategory`, `defaultDoctorName`, `defaultDoctorRegNo`, `isCash`, `creditLimit`, `outstandingBalance`, `createdAt`, `updatedAt`

**StockLedger**

`id`, `companyId`, `itemId`, `batchId`, `entryType`, `quantity`, `unitPrice`, `referenceId`, `notes`, `createdBy`, `createdAt`

**Purchase**

`id`, `companyId`, `supplierId`, `invoiceNumber`, `purchaseDate`, `dueDate`, `paymentMode`, `subtotal`, `totalDiscount`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `roundOff`, `totalAmount`, `paidAmount`, `status`, `notes`, `createdBy`, `createdAt`, `updatedAt`

**PurchaseItem**

`id`, `purchaseId`, `itemId`, `batchId`, `pack`, `batchNumber`, `expiryDate`, `quantity`, `freeQuantity`, `purchaseRate`, `mrp`, `discountPercent`, `taxableValue`, `gstRate`, `gstAmount`, `totalAmount`

**Invoice**

`id`, `companyId`, `partyId`, `invoiceNumber`, `invoiceDate`, `dueDate`, `customerName`, `customerPhone`, `customerAddress`, `customerGstin`, `doctorName`, `doctorRegNo`, `patientName`, `patientAddress`, `paymentMode`, `subtotal`, `itemDiscount`, `billDiscountPct`, `billDiscountAmt`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `totalTax`, `roundOff`, `grandTotal`, `paidAmount`, `status`, `notes`, `createdBy`, `createdAt`, `updatedAt`

**InvoiceItem**

`id`, `invoiceId`, `itemId`, `batchId`, `pack`, `batchNumber`, `expiryDate`, `strips`, `looseQty`, `quantity`, `freeQuantity`, `unitPrice`, `mrp`, `discountPercent`, `taxableAmount`, `gstRate`, `cgstAmount`, `sgstAmount`, `igstAmount`, `totalAmount`

**PurchaseReturn**

`id`, `companyId`, `supplierId`, `returnNumber`, `returnDate`, `subtotal`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `roundOff`, `totalAmount`, `reason`, `notes`, `createdBy`, `createdAt`, `updatedAt`

**PurchaseReturnItem**

`id`, `purchaseReturnId`, `itemId`, `batchId`, `pack`, `batchNumber`, `expiryDate`, `strips`, `looseQty`, `quantity`, `returnRate`, `mrp`, `taxableValue`, `gstRate`, `gstAmount`, `totalAmount`

**SupplierSettlement**

`id`, `companyId`, `settlementNumber`, `manufacturer`, `supplierId`, `periodStartDate`, `periodEndDate`, `grossSoldUnits`, `returnedUnits`, `netSoldUnits`, `grossPayableCost`, `returnDeduction`, `netPayableAmount`, `retailSalesValue`, `realizedMargin`, `paidAmount`, `paymentMode`, `paymentRef`, `status`, `settlementDate`, `itemDetails`, `notes`, `createdBy`, `createdAt`, `updatedAt`

**Payment**

`id`, `companyId`, `partyId`, `purchaseId`, `invoiceId`, `voucherNo`, `paymentType`, `amount`, `paymentDate`, `paymentMode`, `referenceNo`, `notes`, `createdBy`, `createdAt`, `updatedAt`

**License**

`id`, `licenseKey`, `registeredEmail`, `companyId`, `planType`, `status`, `maxUsers`, `gracePeriodDays`, `issuedAt`, `activatedAt`, `expiresAt`, `notes`, `vendorUsername`, `vendorPassword`, `createdAt`, `updatedAt`
