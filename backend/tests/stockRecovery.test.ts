import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import prisma from '../src/prisma.js';
import { deductSaleStock, SaleBatchConflict } from '../src/utils/saleStock.js';
import { runBackup } from '../src/scripts/backup.js';
import { runRestore } from '../src/scripts/restore.js';

test('sale deductions and recovery on disposable PostgreSQL', async t => {
  assert.equal(process.env.NODE_ENV, 'test_runner');
  assert.equal(process.env.ALLOW_TEST_RESTORE, 'yes');
  t.after(async () => { await prisma.$disconnect(); });
  const company = await prisma.company.create({ data: { name: 'Stock test' } });
  const companyId = company.id;
  const item = await prisma.item.create({ data: { companyId, sku: 'A', name: "Test's item" } });
  const expiry = new Date('2029-01-01T00:00:00Z');
  const sale = new Date('2028-12-31T23:59:59Z');
  const batch = await prisma.batch.create({ data: {
    companyId, itemId: item.id, batchNumber: 'B', expiryDate: expiry,
    currentStock: 5, ptr: 5.25, mrp: 10, pts: 4
  } });
  const line = { ...batch, batchId: batch.id };
  const where = { id: batch.id };
  const stock = async () => (await prisma.batch.findUniqueOrThrow({ where })).currentStock;

  await Promise.all([3, 4].map(n => deductSaleStock(prisma, companyId, sale, line, n)));
  assert.equal(await stock(), -2);
  await assert.rejects(prisma.$transaction(async tx => {
    await deductSaleStock(tx, companyId, sale, line, 1);
    await deductSaleStock(tx, companyId, expiry, line, 1);
  }), SaleBatchConflict);
  await assert.rejects(deductSaleStock(prisma, 'another-company', sale, line, 1), SaleBatchConflict);
  assert.equal(await stock(), -2);

  const snapshot = await prisma.batch.findUniqueOrThrow({ where });
  const dir = mkdtempSync(join(tmpdir(), 'tf-test-'));
  const backup = await runBackup(dir);
  await prisma.batch.update({ where, data: { currentStock: 77 } });
  const bad = JSON.parse(readFileSync(backup.jsonFile, 'utf8'));
  const file = join(dir, 'bad.json');
  delete bad.data.payments;
  writeFileSync(file, JSON.stringify(bad));
  await assert.rejects(runRestore(file), /Incomplete backup/);
  assert.equal(await stock(), 77);
  await runRestore(backup.jsonFile);
  assert.deepEqual(await prisma.batch.findUnique({ where }), snapshot);
});
