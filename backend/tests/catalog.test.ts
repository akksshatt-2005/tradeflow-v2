import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { once } from 'node:events';
import prisma from '../src/prisma.js';
import items from '../src/routes/items.js';
import { generateAccessToken } from '../src/utils/tokens.js';

test('paginated catalog on disposable PostgreSQL', async t => {
  assert.equal(process.env.NODE_ENV, 'test_runner');
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, '127.0.0.1');
  const companyId = randomUUID(), other = randomUUID(), userId = randomUUID();
  const server = express().use('/api/items', items).listen(0, '127.0.0.1');
  t.after(async () => {
    server.close();
    await prisma.company.deleteMany({ where: { id: { in: [companyId, other] } } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  await prisma.user.create({ data: { id: userId, username: userId, passwordHash: 'fixture' } });
  await prisma.company.createMany({ data: [companyId, other].map(id => ({ id, name: id })) });
  await prisma.userCompany.create({ data: { userId, companyId, role: 'owner' } });
  const token = generateAccessToken({ userId, username: userId });
  const get = async (path: string, company = companyId, status = 200) => {
    const response = await fetch('http://127.0.0.1:' + address.port + '/api/items' + path,
      { headers: { authorization: 'Bearer ' + token, 'x-company-id': company } });
    assert.equal(response.status, status);
    return response.json();
  };
  const last = randomUUID();
  await prisma.item.createMany({ data: [
    ...Array.from({length: 2050}, (_, i) => ({companyId, name: 'Same name', sku: String(i)})),
    {id: last, companyId, name: 'ZZ Final', manufacturer: 'Rare Maker', genericName: 'G_100%', sku: 'LAST-2051', conversionFactor: 15, minStockLevel: 2},
    {companyId: other, name: 'ZZ Final', sku: 'hidden'}
  ]});
  await prisma.batch.createMany({data: [30, 2, -1].map(currentStock => ({
    companyId, itemId: last, batchNumber: String(currentStock), currentStock,
    expiryDate: new Date('2030-01-01'), mrp: 10, ptr: 8, pts: 9
  }))});
  const first = await get('/catalog');
  assert.equal(first.total, 2051);
  assert.equal(first.alertCount, 2050);
  assert.equal(first.items.length, 50);
  assert.equal(first.items[0].batches, undefined);
  const second = await get('/catalog?page=2');
  assert.equal(new Set([...first.items, ...second.items].map(i => i.id)).size, 100);
  assert.equal((await get('/catalog?page=42')).items[0].id, last);
  for (const search of ['zZ fi', 'g_100%', 'last-2051', 'RARE MAKER']) {
    const match = await get('/catalog?search=' + encodeURIComponent(search));
    assert.equal(match.total, 1);
    assert.equal(match.items[0].totalStock, 31);
    assert.equal(match.items[0].activeBatchesCount, 2);
  }
  assert.equal((await get('/catalog?alerts=1&search=final')).items.length, 0);
  assert.equal((await get('/catalog?search=missing')).total, 0);
  await get('/catalog', other, 403);
  await prisma.batch.updateMany({where: {itemId: last, currentStock: 2}, data: {currentStock: 1}});
  assert.equal((await get('/catalog?alerts=1&search=final')).items[0].totalStock, 30);
  assert.equal((await get('/' + last)).item.batches.length, 3);
  assert.equal((await get('?search=final')).items[0].batches.length, 3);
});
