import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

test('safe reads, company separation and writes with an uncertain result', async t => {
  const vite = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: false, server: { middlewareMode: true, hmr: false, watch: null } });
  t.after(() => vite.close());
  const { api, apiRequest, setAccessToken } = await vite.ssrLoadModule('/src/api/client.ts');
  let calls = 0;
  let status = 503;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (!status) throw new TypeError('network failure');
    return Response.json({ ok: true }, { status });
  });
  for (status of [502, 503, 504, 0]) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const before = calls;
      await assert.rejects(apiRequest('/api/invoices', { method }), /before resubmitting/);
      assert.equal(calls - before, 1);
    }
  }
  status = 503;
  const before = calls;
  await assert.rejects(api.get('/items'), /temporarily unavailable/);
  assert.equal(calls - before, 4);
  await assert.rejects(api.get('/health/heartbeat'));
  assert.equal(calls - before, 5);
  status = 200;
  const summary = companyId => api.get('/api/inventory/summary', { companyId });
  const first = [summary('a'), summary('a'), summary('b')];
  setAccessToken('fixture');
  await Promise.all([...first, summary('a')]);
  assert.equal(calls - before, 8);
  await summary('a');
  assert.equal(calls - before, 9);
});
