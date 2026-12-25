import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';

const requests = new AsyncLocalStorage<string>();

export function log(event: string, fields: Record<string, string | number> = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, requestId: requests.getStore(), ...fields }));
}

// Never serialize exceptions, SQL, tokens, query strings or request bodies.
export function failure(event: string, error?: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  log(event, typeof code === 'string' && /^P\d{4}$/.test(code) ? { code } : {});
}

export const observe: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  const start = performance.now();
  res.setHeader('X-Request-Id', requestId);
  const probe = /^\/(api\/)?(health(\/db)?|ready)\/?$/i.test(req.path);
  res.once('close', () => {
    const status = res.writableFinished ? res.statusCode : 499;
    if (probe && status === 200) return;
    log('request', {
      requestId, method: req.method, status, durationMs: Math.round(performance.now() - start),
      route: probe ? req.path : typeof req.route?.path === 'string' ? req.route.path : 'unmatched'
    });
  });
  requests.run(requestId, next);
};
