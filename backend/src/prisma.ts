import { runtimeUrl } from './config/runtime.js';
import { PrismaClient } from '@prisma/client';

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient | undefined;
}

export const prisma = global.prismaGlobal || new PrismaClient({
  ...(process.env.DATABASE_URL ? { datasourceUrl: runtimeUrl(process.env.DATABASE_URL) } : {}),
  log: []
});

if (process.env.NODE_ENV !== 'production') {
  global.prismaGlobal = prisma;
}

export default prisma;
