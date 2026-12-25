import { failure } from '../utils/logger.js';
import type { CompanyScopedRequest } from './company.js';
import { Response, NextFunction } from 'express';
import crypto from 'crypto';
import prisma from '../prisma.js';

/**
 * Idempotency Middleware (Rule F3)
 * Guarantees that retried mutations do not duplicate records.
 */
export async function idempotencyMiddleware(req: CompanyScopedRequest, res: Response, next: NextFunction): Promise<void> {
  // CRITICAL: Never apply idempotency caching to PUT/PATCH/DELETE — only POST creates.
  // PUT requests (invoice edits) with the same idempotency key would otherwise replay
  // the first edit's response on every subsequent edit, causing all changes to revert.
  if (req.method !== 'POST') {
    return next();
  }

  const idempotencyKey = (req.headers['idempotency-key'] || req.headers['x-idempotency-key'] || req.body?.idempotency_key) as string | undefined;

  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    return next();
  }

  const sanitizedKey = idempotencyKey.trim();
  const endpoint = `${req.method} ${req.baseUrl || ''}${req.path || req.url}`;
  const requestHash = crypto.createHash('sha256').update(JSON.stringify(req.body || {})).digest('hex');

  const key = crypto.createHash('sha256').update(JSON.stringify([
    req.user?.userId, req.company?.id, endpoint, sanitizedKey
  ])).digest('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const keys = prisma.idempotencyKey;

  try {
    // Reserve before dispatch so simultaneous retries cannot both mutate data.
    await keys.deleteMany({ where: { key, expiresAt: { lte: now } } });
    const claim = await keys.createMany({
      data: [{ key, endpoint, requestHash, statusCode: 0, responseBody: {}, expiresAt }],
      skipDuplicates: true
    });
    res.setHeader('X-Idempotency-Key', sanitizedKey);
    if (!claim.count) {
      const cached = await keys.findUnique({ where: { key } });
      if (cached && cached.requestHash !== requestHash) {
        res.status(409).json({ error: 'This retry key belongs to a different request.' });
      } else if (!cached?.statusCode) {
        res.status(409).json({ error: 'Request pending. Check the original result before resubmitting.' });
      } else {
        res.setHeader('X-Idempotent-Replay', 'true');
        res.status(cached.statusCode).json(cached.responseBody);
      }
      return;
    }

    const send = res.json.bind(res);
    res.json = function (body: any) {
      const statusCode = res.statusCode;
      const where = { key, expiresAt, statusCode: 0 };
      const persist = statusCode >= 200 && statusCode < 300
        ? keys.updateMany({ where, data: { statusCode, responseBody: body } })
        : keys.deleteMany({ where });
      // If persistence fails after a commit, leave the reservation in place.
      void persist.catch(err => failure('Retry key finalization failed', err))
        .then(() => send(body)).catch(next);
      return res;
    };
    next();
  } catch (err) {
    failure('Retry key reservation failed', err);
    res.status(503).json({ error: 'Cannot safely process this request. Please retry.' });
  }
}

export default idempotencyMiddleware;
