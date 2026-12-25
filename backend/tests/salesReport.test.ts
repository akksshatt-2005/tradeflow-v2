import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import prisma from '../src/prisma.js';
import invoices from '../src/routes/invoices.js';
import inventory from '../src/routes/inventory.js';
import settlements from '../src/routes/settlements.js';
import { generateAccessToken } from '../src/utils/tokens.js';

test('read-only period reports on disposable PostgreSQL', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test_runner');
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, '127.0.0.1');
  const companyId = randomUUID(),
    userId = randomUUID(),
    other = randomUUID();
  const server = express()
    .use('/invoices', invoices)
    .use('/inventory', inventory)
    .use('/settlements', settlements)
    .listen(0, '127.0.0.1');
  t.after(async () => {
    server.close();
    // Only the loopback fixture teardown may cascade into the append-only ledger.
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('app.allow_ledger_cleanup', 'on', true)`;
      await tx.company.deleteMany({ where: { id: { in: [companyId, other] } } });
    });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const token = generateAccessToken({ userId, username: userId });
  const get = async (path: string, code = 200, company = companyId) => {
    const res = await fetch('http://127.0.0.1:' + address.port + path, {
      headers: { authorization: 'Bearer ' + token, 'x-company-id': company },
    });
    assert.equal(res.status, code, path);
    return res.json();
  };
  await prisma.user.create({ data: { id: userId, username: userId, passwordHash: 'fixture' } });
  await prisma.company.createMany({ data: [companyId, other].map((id) => ({ id, name: id })) });
  await prisma.userCompany.create({ data: { companyId, userId, role: 'owner' } });
  const item = await prisma.item.create({
    data: { companyId, name: 'Fixture', sku: 'DEMO', conversionFactor: 10 },
  });
  const expiryDate = new Date('2030-01-01');
  const batch = await prisma.batch.create({
    data: {
      companyId,
      itemId: item.id,
      batchNumber: 'BT',
      expiryDate,
      ptr: 60,
      mrp: 100,
      pts: 92,
      conversionFactor: 15,
      currentStock: 10,
    },
  });
  const createdAt = new Date('2026-12-20T18:30:00Z');
  const invoice = {
    companyId,
    createdBy: userId,
    invoiceDate: createdAt,
    customerName: 'Cash Customer',
    grandTotal: 120,
    paidAmount: 120,
  };
  const ids = Array.from({ length: 1005 }, () => randomUUID());
  await prisma.invoice.createMany({
    data: ids.map((id, i) => ({
      ...invoice,
      id,
      invoiceNumber: 'SALE-' + i,
      invoiceDate: i < 3 ? createdAt : new Date('2026-12-20T18:29:59.999Z'),
      status: i === 2 ? 'CANCELLED' : i === 1 ? 'PARTIAL' : 'PAID',
      paidAmount: i === 1 ? 50 : 120,
      customerGstin: i === 1 ? '1234567890ABC' : null,
      paymentMode: i === 1 ? 'UPI' : 'CASH',
    })),
  });
  await prisma.invoice.create({ data: { ...invoice, companyId: other, invoiceNumber: 'Private' } });
  const line = {
    itemId: item.id,
    batchId: batch.id,
    batchNumber: 'BT',
    expiryDate,
    quantity: 18,
    strips: 1,
    looseQty: 3,
    unitPrice: 100,
    mrp: 100,
    taxableAmount: 120,
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: 0,
    totalAmount: 120,
  };
  await prisma.invoiceItem.createMany({
    data: ids.map((invoiceId, i) => ({ ...line, invoiceId, ...(i === 1 ? { strips: 0, looseQty: 0 } : {}) })),
  });
  const ledger = {
    companyId,
    itemId: item.id,
    batchId: batch.id,
    quantity: 1,
    unitPrice: 100,
    entryType: 'SALE_RETURN',
    createdBy: userId,
    createdAt,
  };
  await prisma.stockLedger.createMany({
    data: [
      {
        ...ledger,
        referenceId: 'RET-A',
        notes: JSON.stringify({ patientName: 'A', refundAmount: 6, looseQty: 1 }),
      },
      {
        ...ledger,
        referenceId: 'RET-A',
        notes: JSON.stringify({ patientName: 'A', refundAmount: 0, discountPercent: 100 }),
      },
      { ...ledger, referenceId: 'RET-B', notes: 'Patient Return (B): +1 units (Refund ₹6.50)' },
      { ...ledger, notes: 'Reversal for Cancelled Sales Invoice #2' },
      { ...ledger, notes: 'Reversal for Edited Sales Invoice #1' },
      { ...ledger, notes: 'Invoice Edit Revision' },
      ...Array.from({ length: 1001 }, (_, i) => ({
        ...ledger,
        createdAt: new Date('2026-12-01T00:00Z'),
        referenceId: 'RET-OLD-' + i,
        notes: 'Patient Return (Old): +1 units (Refund ₹5.00)',
      })),
    ],
  });
  const dates = 'startDate=2026-12-21&endDate=2026-12-21';
  const report = '/invoices/report?';
  await get(report, 403, other);
  await get(report + 'startDate=invalid', 400);
  const result = await get(report + dates);
  const old = await get('/invoices?' + dates);
  const summary = result.summary;
  assert.deepEqual([summary.invoiceCount, summary.activeCount, summary.b2bCount], [3, 2, 1]);
  assert.deepEqual(
    [summary.grossSalesVal, summary.totalReceivedVal, summary.cashReceivedVal, summary.upiReceivedVal],
    [240, 170, 120, 50],
  );
  assert.deepEqual(
    [
      summary.grossCost,
      summary.grossProfit,
      summary.totalReturnsVal,
      summary.netSalesVal,
      summary.netCostVal,
      summary.netProfitVal,
    ],
    [144, 96, 12.5, 227.5, 132, 95.5],
  );
  assert.deepEqual([summary.voucherCount, summary.returnCount], [2, 3]);
  for (const row of result.invoices) {
    const ref = old.invoices.find((x: { id: string }) => x.id === row.id);
    for (const field of [
      'costAmount',
      'profitAmount',
      'grandTotal',
      'paidAmount',
      'mrpTotal',
      'itemsCount',
      'balanceAmount',
    ])
      assert.equal(row[field], ref[field], field);
  }
  const b2b = await get(report + dates + '&type=B2B&search=1234567890');
  assert.equal(b2b.invoiceMatches, 1);
  assert.deepEqual(b2b.summary, summary);
  assert.equal((await get(report + dates + '&type=B2C')).invoiceMatches, 2);
  const all = await get(report);
  assert.deepEqual(
    [all.invoices.length, all.summary.invoiceCount, all.summary.returnCount, all.summary.voucherCount],
    [25, 1005, 1004, 1003],
  );
  assert.equal(all.summary.grossSalesVal, 120 * 1004);
  assert.equal(all.summary.totalReturnsVal, 5017.5);
  const last = await get(report + 'page=41');
  assert.deepEqual([last.invoices.length, last.returns.length], [5, 3]);
  const voucher = await get(report + 'search=RET-A&limit=1');
  assert.equal(voucher.returns.length, 2);
  assert.equal((await get(report + 'search=SALE-1004')).invoiceMatches, 1);
  assert.equal((await get(report + 'startDate=2031-01-01')).summary.grossSalesVal, 0);
  // A discounted bill with two rows must count once and keep MRP-based estimated profit.
  const discounted = await prisma.invoice.create({
    data: { ...invoice, invoiceNumber: 'DISCOUNT', grandTotal: 190, paidAmount: 190, paymentMode: 'CARD' },
  });
  await prisma.invoiceItem.createMany({
    data: [line, line].map((r) => ({ ...r, invoiceId: discounted.id })),
  });
  const changed = (await get(report + dates)).summary;
  assert.deepEqual(
    [changed.grossSalesVal, changed.cardReceivedVal, changed.grossCost, changed.netProfitVal],
    [430, 190, 288, 191.5],
  );
  const legacy = await get('/inventory/patient-returns?' + dates);
  assert.equal(legacy.summary.totalRefundAmount, 12.5);
  await get('/settlements/calculate?' + dates + '&deductReturns=true');
  assert.equal(await prisma.stockLedger.count({ where: { companyId, entryType: 'SALE_RETURN' } }), 1007);
});
