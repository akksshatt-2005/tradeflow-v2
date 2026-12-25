import type { RequestHandler } from 'express';
import prisma from '../prisma.js';
import { failure, log } from './logger.js';

let initialized = false;
let draining = false;
let pending: Promise<boolean> | undefined;
let retryAfter = 0;

export function drain() {
  draining = true;
}

async function check() {
  if (!initialized) {
    // Never modify schema or recreate ledger protections during a cold start.
    const [row] = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT to_regclass('public.users') IS NOT NULL
        AND to_regclass('public.idempotency_keys') IS NOT NULL
        AND EXISTS (SELECT FROM pg_trigger
          WHERE tgrelid = to_regclass('public.stock_ledger')
          AND tgname = 'trg_stock_ledger_immutable' AND tgenabled IN ('O','A')) AS ok`;
    if (!row?.ok) throw new Error('Incomplete schema');
    initialized = true;
    log('database_ready');
  } else {
    await prisma.$queryRaw`SELECT 1`;
  }
  return true;
}

// Keep the in-flight slot until Prisma settles, even if the HTTP deadline expires.
export async function available(): Promise<boolean> {
  if (draining || Date.now() < retryAfter) return false;
  pending ??= check().catch(error => {
    // A pooled socket may be stale after PostgreSQL resumes. Retry only this read.
    if (error?.code !== 'P1017' || draining) throw error;
    failure('stale_connection', error);
    return check();
  }).catch(error => {
    initialized = false;
    retryAfter = Date.now() + 1000;
    failure('database_unavailable', error);
    return false;
  }).finally(() => { pending = undefined; });
  let timer: NodeJS.Timeout | undefined;
  try {
    const ok = await Promise.race([pending, new Promise<false>(resolve => {
      timer = setTimeout(() => {
        initialized = false;
        log('readiness_timeout');
        resolve(false);
      }, 4000);
    })]);
    return ok && !draining;
  } finally {
    clearTimeout(timer);
  }
}

export const ready: RequestHandler = async (_req, res) => {
  const ok = await available();
  res.set('Cache-Control', 'no-store').status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'unavailable' });
};

export const requireInitialization: RequestHandler = async (_req, res, next) => {
  if (!draining && (initialized || await available())) return next();
  res.status(503).json({ error: 'TradeFlow is temporarily unavailable.' });
};
