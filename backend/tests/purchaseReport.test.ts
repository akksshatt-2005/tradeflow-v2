import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import prisma from '../src/prisma.js';
import purchases from '../src/routes/purchases.js';
import { generateAccessToken } from '../src/utils/tokens.js';

test('read-only purchase reports on disposable PostgreSQL', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test_runner');
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, '127.0.0.1');
  const companyId = randomUUID(),
    userId = randomUUID(),
    other = randomUUID();
  const server = express().use('/purchases', purchases).listen(0, '127.0.0.1');
  t.after(async () => {
    server.close();
    await prisma.company.deleteMany({ where: { id: { in: [companyId, other] } } });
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
  const supplier = await prisma.party.create({
    data: { companyId, name: 'Supplier Test', type: 'supplier', mailTo: 'Test Pharma' },
  });
  const ids = Array.from({ length: 1005 }, () => randomUUID());
  const old = new Date(createdAt.getTime() - 1);
  await prisma.purchase.createMany({
    data: ids.map((id, i) => ({
      id,
      companyId,
      supplierId: supplier.id,
      createdBy: userId,
      invoiceNumber: 'BILL-' + i,
      purchaseDate: i < 3 ? createdAt : old,
      totalAmount: 100.25,
      paidAmount: i === 0 ? 100.25 : i === 1 ? 20 : 0,
      status: i === 0 ? 'PAID' : i === 1 ? 'PARTIAL' : i === 2 ? 'CANCELLED' : 'UNPAID',
    })),
  });
  const line = {
    purchaseId: ids[0],
    itemId: item.id,
    batchId: batch.id,
    batchNumber: 'BT',
    expiryDate,
    quantity: 15,
    freeQuantity: 1,
    purchaseRate: 60,
    mrp: 100,
    taxableValue: 60,
    gstAmount: 3,
    totalAmount: 63,
  };
  await prisma.purchaseItem.createMany({ data: [line, line] });
  await prisma.payment.createMany({
    data: ids.map((id, i) => ({
      companyId,
      partyId: supplier.id,
      purchaseId: id,
      voucherNo: 'PAY-' + i,
      createdBy: userId,
      paymentType: i === 2 ? 'PAYMENT_IN' : 'PAYMENT_OUT',
      paymentMode: i === 0 ? 'CASH' : 'UPI',
      paymentDate: i === 0 || i === 3 || i === 2 ? createdAt : old,
      amount: i === 0 ? 100.25 : 20,
    })),
  });
  const path = '/purchases/report?';
  const date = 'startDate=2026-12-21&endDate=2026-12-21';
  const today = await get(path + date);
  assert.deepEqual(today.summary, {
    count: 2,
    totalPaidAmount: 120.25,
    cashPaid: 100.25,
    digitalPaid: 20,
    billCount: 3,
    activeCount: 2,
    inward: 200.5,
    outstanding: 80.25,
  });
  const original = await get('/purchases?' + date);
  for (const bill of today.purchases)
    assert.deepEqual(
      bill,
      original.purchases.find((p: { id: string }) => p.id === bill.id),
    );
  assert.equal((await get(path + date + '&status=PARTIAL')).summary.outstanding, 80.25);
  const all = await get(path + 'limit=25');
  assert.deepEqual(
    [
      all.total,
      all.purchases.length,
      all.summary.inward,
      all.summary.outstanding,
      all.summary.totalPaidAmount,
    ],
    [1005, 25, 1004 * 100.25, 1003 * 100.25 - 20, 100.25 + 1003 * 20],
  );
  assert.equal((await get(path + 'page=41')).purchases.length, 5);
  assert.equal((await get(path + 'tab=PAYMENTS&page=41')).paymentsMade.length, 4);
  assert.equal((await get(path + 'search=bill-1004')).total, 1);
  assert.equal((await get(path + 'tab=PAYMENTS&search=pay-1004')).total, 1);
  await get(path + 'limit=1', 403, other);
  await get(path + 'startDate=invalid', 400);
  assert.deepEqual(await prisma.batch.findUnique({ where: { id: batch.id } }), batch);
  assert.equal(await prisma.stockLedger.count({ where: { companyId } }), 0);
});
