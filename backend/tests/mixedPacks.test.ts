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

import purchases from '../src/routes/purchases.js';
import returns from '../src/routes/purchaseReturns.js';
import items from '../src/routes/items.js';

test('mixed batches retain stock, amounts and strip thresholds through sales and returns', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test_runner');
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, '127.0.0.1');
  const companyId = randomUUID(),
    userId = randomUUID(),
    other = randomUUID();
  const server = express()
    .use(express.json())
    .use('/items', items)
    .use('/purchases', purchases)
    .use('/returns', returns)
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
  const request = async (
    path: string,
    body?: unknown,
    status = body ? 201 : 200,
    method = body ? 'POST' : 'GET',
    key = randomUUID(),
  ) => {
    const res = await fetch('http://127.0.0.1:' + address.port + path, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        'x-company-id': companyId,
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify(body),
    });
    const result = await res.json();
    assert.equal(res.status, status, path + JSON.stringify(result));
    return result;
  };
  await prisma.user.create({ data: { id: userId, username: userId, passwordHash: 'fixture' } });
  await prisma.company.createMany({ data: [companyId, other].map((id) => ({ id, name: id })) });
  await prisma.userCompany.create({ data: { companyId, userId, role: 'owner' } });
  await prisma.license.create({
    data: {
      licenseKey: randomUUID(),
      registeredEmail: 'test@example.com',
      companyId,
      status: 'ACTIVE',
      expiresAt: new Date('2038-01-01'),
    },
  });
  const { id: supplierId } = await prisma.party.create({
    data: { companyId, name: 'Supplier', type: 'supplier' },
  });
  const { id: itemId } = await prisma.item.create({
    data: { companyId, name: 'Fixture', sku: 'MIX', conversionFactor: 10, minStockLevel: 19 },
  });
  const expiryDate = new Date('2030-01-01');
  const legacy = await prisma.batch.create({
    data: {
      companyId,
      itemId,
      batchNumber: 'OLD',
      expiryDate,
      ptr: 20,
      mrp: 30,
      pts: 30,
      currentStock: 100,
      conversionFactor: null,
    },
  });
  const line = {
    itemId,
    medicineName: 'Fixture',
    batchNumber: 'NEW',
    pack: '1×15',
    conversionFactor: 15,
    expiryDate,
    quantity: '10',
    purchaseRate: 30,
    mrp: 45,
    pts: 45,
    gstRate: 5,
  };
  const bill = { supplierId, invoiceNumber: 'MIX1', purchaseDate: new Date(), items: [line] };
  const key = randomUUID();
  const create = () => request('/purchases', bill, 201, 'POST', key);
  const { purchase } = await create();
  assert.equal((await create()).purchase.id, purchase.id);
  assert.equal(purchase.totalAmount, 315);
  const path = '/purchases/' + purchase.id;
  const stock = async () =>
    (await prisma.batch.findMany({ where: { companyId }, orderBy: { batchNumber: 'asc' } })).map(
      (b) => b.currentStock,
    );
  assert.deepEqual(await stock(), [150, 100]);
  const conflict = { ...bill, items: [{ ...line, batchNumber: 'OLD' }] };
  await request(path, conflict, 409, 'PUT');
  await request('/purchases', { ...conflict, invoiceNumber: 'MIX2' }, 409);
  assert.deepEqual(await stock(), [150, 100]);
  await request(
    path,
    { ...bill, items: [{ ...line, quantity: '9.10', freeQuantity: '0.5' }] },
    200,
    'PUT',
  );
  assert.deepEqual(await stock(), [150, 100]);
  const catalog = async () => (await request('/items/catalog')).items[0];
  assert.equal((await catalog()).stockPacks, 20);
  assert.equal((await catalog()).low, false);
  const { id: batchId } = await prisma.batch.findFirstOrThrow({
    where: { companyId, batchNumber: 'NEW' },
  });
  await request('/items/' + itemId, { adjustedStock: 200 }, 409, 'PUT');
  await request('/items/' + itemId, { conversionFactor: 15 }, 409, 'PUT');
  await request('/items/' + itemId + '/batches/' + batchId, { conversionFactor: 10 }, 409, 'PUT');
  const valuation = await request('/settlements/manufacturer-stock');
  assert.equal(valuation.summary.totalStockCost, 500);
  assert.equal(valuation.summary.totalStockRetail, 750);
  assert.equal(valuation.manufacturers[0].totalStrips, 20);
  assert.equal((await request(path)).purchase.items[0].conversionFactor, 15);
  const { invoice } = await request('/invoices', {
    customerName: 'Patient',
    items: [
      { itemId, batchId, strips: 1, looseQty: 0, quantity: 15, unitPrice: 45, mrp: 45 },
      { itemId, batchId: legacy.id, strips: 1, quantity: 10, unitPrice: 30, mrp: 30 },
    ],
  });
  assert.equal(invoice.grandTotal, 75);
  assert.deepEqual(await stock(), [135, 90]);
  const detail = (await request('/invoices/' + invoice.id)).invoice;
  assert.deepEqual(
    detail.items.map((i: { conversionFactor: number }) => i.conversionFactor).sort(),
    [10, 15],
  );
  const { summary } = await request('/invoices/report');
  assert.deepEqual([summary.grossCost, summary.netProfitVal], [50, 25]);
  await request('/inventory/quick-return', { batchId, strips: 1, patientName: 'Patient' }, 200);
  assert.deepEqual(await stock(), [150, 90]);
  assert.equal((await catalog()).low, true);
  const ret = { supplierId, items: [{ batchId, itemId, strips: 1 }] };
  const { purchaseReturn } = await request('/returns', ret);
  assert.deepEqual(await stock(), [135, 90]);
  await request(
    '/returns/' + purchaseReturn.id,
    { ...ret, items: [{ batchId, itemId, strips: 2, looseQty: 1 }] },
    200,
    'PUT',
  );
  assert.deepEqual(await stock(), [119, 90]);
  await request('/returns', { supplierId, items: [{ batchId, itemId, strips: 1, quantity: 10 }] }, 409);
  const note = (await request('/returns/' + purchaseReturn.id)).purchaseReturn;
  assert.equal(note.items[0].taxableValue, 62);
  assert.equal(
    (await prisma.batch.findUniqueOrThrow({ where: { id: legacy.id } })).conversionFactor,
    null,
  );
});
