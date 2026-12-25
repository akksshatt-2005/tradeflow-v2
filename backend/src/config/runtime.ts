import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

for (const path of ['../../../.env', '../../.env']) {
  dotenv.config({ path: fileURLToPath(new URL(path, import.meta.url)) });
}

if (process.env.NODE_ENV === 'production') {
  for (const key of ['JWT_SECRET', 'DATABASE_URL']) {
    if (!process.env[key]?.trim()) throw new Error(key + ' is required in production');
  }
}

export function runtimeUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid database configuration'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Expected PostgreSQL');
  for (const [key, fallback] of Object.entries({
    connection_limit: '5', connect_timeout: '8', pool_timeout: '10', socket_timeout: '45'
  })) {
    if (!Number(url.searchParams.get(key))) url.searchParams.set(key, fallback);
  }
  return url.href;
}
