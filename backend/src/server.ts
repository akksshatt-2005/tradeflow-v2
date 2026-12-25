import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { observe, log, failure } from './utils/logger.js';
import { ready, drain, requireInitialization } from './utils/readiness.js';
import healthRoutes from './routes/health.js';
import authRoutes from './routes/auth.js';
import companyRoutes from './routes/companies.js';
import itemRoutes from './routes/items.js';
import partyRoutes from './routes/parties.js';
import inventoryRoutes from './routes/inventory.js';
import purchaseRoutes from './routes/purchases.js';
import purchaseReturnRoutes from './routes/purchaseReturns.js';
import invoiceRoutes from './routes/invoices.js';
import gstRoutes from './routes/gst.js';
import settlementRoutes from './routes/settlements.js';
import licenseRoutes from './routes/licenses.js';
import prisma from './prisma.js';
import { createApiRateLimiter } from './utils/rateLimiter.js';

const app = express();
const PORT = process.env.PORT || 5001;

// Rule B7: Exact origins from ALLOWED_ORIGINS env var with dynamic vercel.app support
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://localhost:5173,http://127.0.0.1:3000,http://127.0.0.1:5173,https://tradeflow-v2-frontend.vercel.app')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);

app.use(observe);
app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (mobile, curl, cron-job) without Origin header
    if (!origin) return callback(null, true);
    
    const isAllowed = allowedOrigins.includes(origin) ||
      origin.endsWith('.vercel.app') ||
      origin.includes('localhost') ||
      origin.includes('127.0.0.1') ||
      process.env.NODE_ENV !== 'production';

    if (isAllowed) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-company-id', 'Idempotency-Key', 'x-idempotency-key', 'x-heartbeat-key'],
  exposedHeaders: ['X-Request-Id', 'X-Idempotency-Key', 'X-Idempotent-Replay']
}));

// Step 7: Bank-grade Edge Firewall & Network Shield
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  next();
});

// Step 7: Rate limiter (prevents API scraping, brute-force bots, and DDoS)
app.use(createApiRateLimiter(60 * 1000, 300));

app.use(express.json());

// Rule D2: GET / returns JSON identifying the service
app.get('/', (req: Request, res: Response) => {
  res.status(200).json({
    service: 'trade-flow-api',
    status: 'running',
    version: process.env.RENDER_GIT_COMMIT || 'local-dev',
    docs: '/health'
  });
});

// Mount Routes (supporting both root and /api prefixes)
app.use(['/health', '/api/health'], healthRoutes);
app.get(['/ready', '/api/ready'], ready);
app.use(requireInitialization);
app.use('/auth', authRoutes);
app.use('/companies', companyRoutes);
app.use('/items', itemRoutes);
app.use('/parties', partyRoutes);
app.use('/inventory', inventoryRoutes);
app.use('/purchases', purchaseRoutes);
app.use('/purchase-returns', purchaseReturnRoutes);
app.use('/invoices', invoiceRoutes);
app.use('/gst', gstRoutes);
app.use('/settlements', settlementRoutes);
app.use('/licenses', licenseRoutes);

app.use('/api/auth', authRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/items', itemRoutes);
app.use('/api/parties', partyRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/purchases', purchaseRoutes);
app.use('/api/purchase-returns', purchaseReturnRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/gst', gstRoutes);
app.use('/api/settlements', settlementRoutes);
app.use('/api/licenses', licenseRoutes);

// 404 Handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: `Cannot ${req.method} ${req.path}`
  });
});

// Global Error Handler
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  failure('request_error', err);
  res.status(err.status || 500).json({
    error: err.status === 400 ? 'Invalid request' : 'Internal Server Error'
  });
});

if (process.env.NODE_ENV !== 'test_runner') {
  log('starting', { node: process.version });
  const server = app.listen(Number(PORT), '0.0.0.0', () => {
    log('listening', { startupMs: Math.round(process.uptime() * 1000) });
  });
  let stopping = false;
  function stop(reason: string, exitCode = 0) {
    if (stopping) return;
    stopping = true;
    drain();
    log('shutdown', { reason });
    setTimeout(() => process.exit(1), 15000).unref();
    server.close(async error => {
      try {
        await prisma.$disconnect();
      } catch {
        process.exit(1);
      }
      process.exit(error ? 1 : exitCode);
    });
  }
  process.once('SIGTERM', () => stop('SIGTERM'));
  process.once('SIGINT', () => stop('SIGINT'));
  process.once('uncaughtException', (error, origin) => {
    failure(origin, error);
    process.exit(1);
  });
  server.once('error', error => {
    failure('listener_error', error);
    stop('listener_error', 1);
  });
}

export default app;
