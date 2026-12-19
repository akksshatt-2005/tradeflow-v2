// Parent tables precede their dependants. Only these identifiers enter raw SQL.
export const APP_TABLES = [
  'heartbeat', 'idempotency_keys', 'users', 'companies', 'user_companies',
  'refresh_tokens', 'login_attempts', 'licenses', 'items', 'batches', 'parties',
  'purchases', 'purchase_items', 'invoices', 'invoice_items', 'purchase_returns',
  'purchase_return_items', 'stock_ledger', 'supplier_settlements', 'payments'
] as const;

// No CASCADE: unexpected dependent tables must abort the restore.
export const truncateTables = 'TRUNCATE TABLE ' + APP_TABLES.map(t => `"${t}"`).join(', ');
