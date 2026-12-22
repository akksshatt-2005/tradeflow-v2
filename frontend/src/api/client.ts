/**
 * Trade Flow v2 - Resilient API Client
 * 
 * Complies with:
 * - Rule A4: Same-origin production requests through Vercel
 * - Rule B2 & C3: 15m Access JWT with ONE shared in-flight refresh promise on 401 retry
 * - Rule C1: Flatten validation arrays into readable error messages
 * - Rule C2: Silently ignore AbortError from cancelled requests
 * - Rule F1: Pre-warm GET /health
 * - Rule F2: 90-second Render wake-up handling with exponential backoff
 * - Rule F3: Client-side Idempotency Key injection
 */

const configuredApi = import.meta.env.VITE_API_URL?.replace(/\/$/, '') ||
  (import.meta.env.DEV ? 'http://localhost:5001' : 'https://tradeflow-v2-1.onrender.com');
const preferredApi = import.meta.env.PROD && configuredApi === 'https://tradeflow-v2-1.onrender.com'
  ? '/trade-api' : configuredApi;

export let API_BASE_URL = preferredApi;

// Only probe read-only endpoints when selecting a route. Never race a rotating
// refresh token or a billing operation across the gateway and the direct API.
export async function waitForDatabase(signal: AbortSignal) {
  const routes = [...new Set([preferredApi, configuredApi])];
  const deadline = Date.now() + 90000;
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    signal.throwIfAborted();
    const base = routes[attempt % routes.length];
    try {
      const res = await fetch(base + '/health/db', {
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(Math.min(8000, Math.max(1, deadline - Date.now())))])
      });
      if (res.ok && (await res.json()).database === 'connected') {
        signal.throwIfAborted();
        API_BASE_URL = base;
        return;
      }
    } catch {
      signal.throwIfAborted();
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(1000 * (attempt + 1), 4000)));
  }
  throw new Error('Database is still waking up');
}

// Only the read-only company lookup can switch routes with an existing token.
// Never replay token rotation or business writes as part of this retry loop.
export async function loadSessionCompanies(signal: AbortSignal, progress: (step: string) => void) {
  const routes = [...new Set([API_BASE_URL, preferredApi, configuredApi])];
  const token = getAccessToken();
  if (!token) throw Object.assign(new Error('Session expired'), { status: 401 });
  for (let i = 0; i < 3; i++) {
    signal.throwIfAborted();
    const base = routes[i % routes.length];
    const attempt = new AbortController();
    const timer = window.setTimeout(() => attempt.abort(), 7000);
    try {
      progress(i ? `Loading your companies… Attempt ${i + 1} of 3` : 'Loading your companies…');
      const response = await fetch(base + '/companies/mine', {
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.any([signal, attempt.signal])
      });
      if (!response.ok) throw Object.assign(new Error('Company lookup failed'), { status: response.status });
      const data = await response.json();
      signal.throwIfAborted();
      attempt.signal.throwIfAborted();
      if (!Array.isArray(data?.companies)) throw new Error('Invalid company response');
      API_BASE_URL = base;
      return data.companies;
    } catch (err: any) {
      signal.throwIfAborted();
      if (i === 2 || (err.status >= 400 && err.status < 500 && err.status !== 408)) throw err;
    } finally {
      window.clearTimeout(timer);
    }
    await new Promise(resolve => window.setTimeout(resolve, 600 * (i + 1)));
  }
  throw new Error('Company lookup timed out');
}

// Token state in memory
let inMemoryAccessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

// Server state subscriber
export interface ServerState {
  isWakingUp: boolean;
  isOnline: boolean;
  elapsedSeconds: number;
  maxRetrySeconds: number;
  error: string | null;
}

let serverState: ServerState = {
  isWakingUp: false,
  isOnline: true,
  elapsedSeconds: 0,
  maxRetrySeconds: 90,
  error: null
};

type StateListener = (state: ServerState) => void;
const listeners: StateListener[] = [];

export function subscribeServerState(listener: StateListener): () => void {
  listeners.push(listener);
  listener(serverState);
  return () => {
    const idx = listeners.indexOf(listener);
    if (idx > -1) listeners.splice(idx, 1);
  };
}

function updateServerState(updates: Partial<ServerState>) {
  serverState = { ...serverState, ...updates };
  listeners.forEach(l => l(serverState));
}

export function setAccessToken(token: string | null) {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function getStoredRefreshToken(): string | null {
  return localStorage.getItem('tradeflow_refresh_token');
}

export function setStoredRefreshToken(token: string | null) {
  if (token) {
    localStorage.setItem('tradeflow_refresh_token', token);
  } else {
    localStorage.removeItem('tradeflow_refresh_token');
  }
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'idem-' + Math.random().toString(36).substring(2, 15) + '-' + Date.now();
}

let prewarmPolling = false;

/**
 * Rule F1: Pre-warm server on load with silent check first
 */
export async function prewarmServer(force: boolean = false): Promise<boolean> {
  if (force) {
    prewarmPolling = false;
  } else if (prewarmPolling) {
    return false;
  }
  prewarmPolling = true;

  const startTime = Date.now();
  const maxWait = 90 * 1000;

  try {
    // 1. Silent check first - if server is already online, do NOT show waking banner!
    try {
      const res = await fetch(`${API_BASE_URL}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(8000), cache: 'no-store'
      });
      if (res.ok) {
        updateServerState({ isOnline: true, isWakingUp: false, error: null, elapsedSeconds: 0 });
        prewarmPolling = false;
        return true;
      }
    } catch (_) {
      // Failed -> Server is cold-starting
      updateServerState({ isOnline: false, isWakingUp: true, elapsedSeconds: 0, error: null });
    }

    // 2. Active polling loop until awake
    while (Date.now() - startTime < maxWait) {
      await new Promise(r => setTimeout(r, 2000));
      try {
        const res = await fetch(`${API_BASE_URL}/health`, {
          method: 'GET',
          signal: AbortSignal.timeout(8000), cache: 'no-store'
        });
        if (res.ok) {
          updateServerState({ isOnline: true, isWakingUp: false, error: null, elapsedSeconds: 0 });
          prewarmPolling = false;
          return true;
        }
      } catch (_) {
        // Continue to retry
      }

      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      updateServerState({ isOnline: false, isWakingUp: true, elapsedSeconds: elapsed, error: null });
    }

    updateServerState({
      isOnline: false,
      isWakingUp: false,
      error: 'The server is taking longer than expected to wake up. Please click Retry.'
    });
  } finally {
    prewarmPolling = false;
  }
  return false;
}

/**
 * Rule C1: Flatten validation error arrays or messages
 */
function extractErrorMessage(data: any, fallback: string): string {
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  if (data.error) {
    if (Array.isArray(data.error)) {
      return data.error.map((e: any) => typeof e === 'string' ? e : e.message || JSON.stringify(e)).join(', ');
    }
    if (typeof data.error === 'string') return data.error;
  }
  if (data.message) {
    if (Array.isArray(data.message)) {
      return data.message.join(', ');
    }
    return data.message;
  }
  return fallback;
}

/**
 * Rule B2 & C3: Shared in-flight token refresh promise
 */
async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = restoreSession(AbortSignal.timeout(60000))
    .then(data => data?.accessToken ?? null)
    .finally(() => { refreshPromise = null; });
  return refreshPromise;
}

// Startup and background renewal must serialize the same single-use token.
export async function restoreSession(signal: AbortSignal) {
  const rotate = async () => {
    signal.throwIfAborted();
    const refreshToken = getStoredRefreshToken();
    if (!refreshToken) return null;
    try {
      const data = await apiRequest('/auth/refresh', {
        method: 'POST', body: JSON.stringify({ refreshToken }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(45000)])
      });
      if (!data?.refreshToken || !data.accessToken || !data.user?.id) throw new Error('Invalid session response');
      if (refreshToken !== getStoredRefreshToken()) throw new Error('Session changed');
      setStoredRefreshToken(data.refreshToken);
      setAccessToken(data.accessToken);
      return data;
    } catch (err: any) {
      if ((err.status === 401 || err.status === 403) && refreshToken === getStoredRefreshToken()) {
        setStoredRefreshToken(null);
        setAccessToken(null);
        return null;
      }
      throw err;
    }
  };
  return navigator.locks
    ? navigator.locks.request('tradeflow-session', { signal }, rotate)
    : rotate();
}

export interface RequestOptions extends RequestInit {
  companyId?: string;
  isRetry?: boolean;
  idempotencyKey?: string;
}

/**
 * Resilient API Request Handler (Rules A4, B2, C1, C2, C3, F2, F3)
 */
export async function apiRequest<T = any>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const fullUrl = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;
  const method = (options.method || 'GET').toUpperCase();
  const isMutation = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(method);

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  // Attach access token
  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  // Attach active company header (Phase 0 Task 4)
  if (options.companyId && !headers.has('x-company-id')) {
    headers.set('x-company-id', options.companyId);
  }

  // Inject ONE stable Idempotency-Key per action and reuse across all retries (Rule F3)
  if (isMutation) {
    if (!options.idempotencyKey) {
      options.idempotencyKey = (headers.get('Idempotency-Key') || headers.get('x-idempotency-key')) || generateIdempotencyKey();
    }
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  const signal = options.signal ?? AbortSignal.timeout(90000);
  const startTime = Date.now();
  const maxRetryMs = 90 * 1000; // 90 seconds (Rule F2)
  let delay = 2000;

  while (Date.now() - startTime < maxRetryMs) {
    try {
      const res = await fetch(fullUrl, {
        ...options,
        signal,
        headers
      });

      // If 401 Unauthorized: Attempt token refresh once (Rule C3)
      if (res.status === 401 && !options.isRetry && endpoint !== '/auth/refresh' && !endpoint.includes('/auth/login') && !endpoint.includes('/auth/signup')) {
        const newAccessToken = await refreshAccessToken();
        if (newAccessToken) {
          headers.set('Authorization', `Bearer ${newAccessToken}`);
          return apiRequest<T>(endpoint, { ...options, isRetry: true, headers });
        } else {
          // Token refresh failed -> trigger logout
          setAccessToken(null);
          setStoredRefreshToken(null);
          window.dispatchEvent(new CustomEvent('tradeflow:unauthorized'));
          throw new Error('Session expired. Please log in again.');
        }
      }

      // If successful or application error (4xx, 500)
      // Only 502, 503, 504 indicate Render gateway cold-start container boot
      const isGatewayBooting = (res.status === 502 || res.status === 503 || res.status === 504);

      if (!isGatewayBooting) {
        if (serverState.isWakingUp || !serverState.isOnline) {
          updateServerState({ isWakingUp: false, isOnline: true, elapsedSeconds: 0, error: null });
        }

        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('text/html')) {
          throw Object.assign(new Error('TradeFlow is temporarily unavailable. Please retry.'), { isAppError: true });
        }
        const data = contentType.includes('application/json') ? await res.json() : await res.text();

        if (!res.ok) {
          const errorMsg = extractErrorMessage(data, `HTTP Error ${res.status}`);
          const err: any = new Error(errorMsg);
          err.status = res.status;
          err.isAppError = true;
          throw err;
        }

        return data as T;
      }

      // If 502/503/504 Render gateway booting
      console.warn(`[API Client] Server returned HTTP ${res.status}. Waiting for boot...`);
    } catch (err: any) {
      // If application error (e.g. 400 validation error, bad credentials, duplicate SKU): Immediately throw!
      if (signal.aborted || err.name === 'TimeoutError') throw signal.reason ?? err;
      if (err.isAppError || err.message?.includes('Session expired') || err.name === 'AbortError') {
        throw err;
      }

      // Real network cold start / disconnected error
      const elapsedSec = Math.floor((Date.now() - startTime) / 1000);
      if (!serverState.isWakingUp) {
        updateServerState({
          isWakingUp: true,
          isOnline: false,
          elapsedSeconds: elapsedSec,
          error: null
        });
      } else {
        updateServerState({ elapsedSeconds: elapsedSec });
      }
    }

    // A lost response may already have rotated the token.
    if (endpoint === '/auth/refresh') throw new Error('Unable to restore session.');
    const remaining = maxRetryMs - (Date.now() - startTime);
    if (remaining <= 0) break;

    const wait = Math.min(delay, remaining);
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', cancel);
        resolve();
      }, wait);
      function cancel() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      signal.addEventListener('abort', cancel, { once: true });
    });
    delay = Math.min(delay * 1.5, 6000);
  }

  // 90s timeout (Rule F2)
  updateServerState({
    isWakingUp: false,
    isOnline: false,
    elapsedSeconds: 90,
    error: 'Server wake-up timed out after 90 seconds. Please click Retry.'
  });

  throw new Error('The server is taking longer than expected to wake up. Please click Retry.');
}

export const api = {
  get: <T = any>(url: string, opts: RequestOptions = {}) => apiRequest<T>(url, { ...opts, method: 'GET' }),
  post: <T = any>(url: string, body: any, opts: RequestOptions = {}) => apiRequest<T>(url, { ...opts, method: 'POST', body: JSON.stringify(body) }),
  put: <T = any>(url: string, body: any, opts: RequestOptions = {}) => apiRequest<T>(url, { ...opts, method: 'PUT', body: JSON.stringify(body) }),
  patch: <T = any>(url: string, body: any, opts: RequestOptions = {}) => apiRequest<T>(url, { ...opts, method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T = any>(url: string, opts: RequestOptions = {}) => apiRequest<T>(url, { ...opts, method: 'DELETE' })
};

export default api;
