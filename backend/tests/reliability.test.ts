import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import app from '../src/server.js';
import prisma from '../src/prisma.js';
import { runtimeUrl } from '../src/config/runtime.js';

test('runtime bounds preserve explicit pool settings', () => {
  const params = new URL(runtimeUrl('postgres://localhost/db?connection_limit=2&pool_timeout=0&sslmode=require')).searchParams;
  assert.equal(params.get('connection_limit'), '2');
  assert.equal(params.get('sslmode'), 'require');
  for (const key of ['connect_timeout', 'pool_timeout', 'socket_timeout']) assert.ok(Number(params.get(key)) > 0);
});

test('liveness, readiness deadlines, failure redaction and recovery', async t => {
  assert.equal(process.env.NODE_ENV, 'test_runner');
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const get = (path: string) => fetch('http://127.0.0.1:' + address.port + path);
  let fail = true;
  let stale = false;
  let stall = false;
  let finish!: () => void;
  const original = prisma.$queryRaw;
  t.after(() => { prisma.$queryRaw = original; });
  const query = t.mock.fn(async () => {
    if (stale) {
      stale = false;
      throw Object.assign(new Error(), { code: 'P1017' });
    }
    if (fail) throw new Error('private diagnostic');
    if (stall) await new Promise<void>(resolve => { finish = resolve; });
    return [{ ok: true }];
  });
  prisma.$queryRaw = query as unknown as typeof original;
  for (const path of ['/health', '/api/health']) {
    const live = await get(path);
    assert.equal(live.status, 200);
    assert.equal(live.headers.get('cache-control'), 'no-store');
    assert.ok(live.headers.has('x-request-id'));
    assert.equal((await live.json()).status, 'ok');
  }
  assert.equal(query.mock.callCount(), 0);
  const offline = await get('/ready');
  assert.equal(offline.status, 503);
  assert.deepEqual(await offline.json(), { status: 'unavailable' });
  assert.doesNotMatch(await (await get('/health/db')).text(), /private diagnostic/);
  assert.equal((await get('/companies/mine')).status, 503);
  fail = false;
  await sleep(1050);
  assert.equal((await get('/ready')).status, 200);
  assert.equal((await get('/companies/mine')).status, 401);
  stale = true;
  assert.equal((await get('/ready')).status, 200);
  assert.equal(query.mock.callCount(), 4);
  stall = true;
  const start = Date.now();
  const results = await Promise.all([get('/ready'), get('/api/ready')]);
  assert.deepEqual(results.map(x => x.status), [503, 503]);
  assert.ok(Date.now() - start < 5500);
  assert.equal(query.mock.callCount(), 5);
  assert.equal((await get('/health')).status, 200);
  finish();
  stall = false;
  assert.equal((await get('/ready')).status, 200);
});
