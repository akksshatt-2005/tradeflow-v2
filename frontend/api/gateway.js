// Keep the upstream fixed. Only forward TradeFlow request headers, never browser cookies.
const origin = 'https://tradeflow-v2-1.onrender.com';
export default async function gateway(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const url = new URL(req.url, 'https://localhost');
  const route = url.searchParams.get('__route') ?? url.pathname.replace(/^\/trade-api\//, '');
  url.searchParams.delete('__route');
  if (!/^[a-zA-Z0-9_/-]+$/.test(route) || route.startsWith('/') ||
      !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return res.status(400).json({error: 'Invalid API request'});
  }
  const headers = new Headers();
  for (const key of ['content-type', 'authorization', 'x-company-id', 'idempotency-key', 'x-idempotency-key']) {
    if (req.headers[key]) headers.set(key, req.headers[key]);
  }
  try {
    let body;
    if (!['GET', 'HEAD'].includes(req.method)) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (chunks.length) body = Buffer.concat(chunks);
      else if (req.body != null) body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
    }
    const upstream = await fetch(origin + '/' + route + url.search, {
      method: req.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(55000)
    });
    const type = upstream.headers.get('content-type') ?? '';
    if (type.includes('text/html') || upstream.headers.has('cf-mitigated')) {
      res.setHeader('X-TradeFlow-Status', upstream.headers.has('cf-mitigated') ? 'challenge' : 'upstream-html');
      return res.status(503).json({error: 'TradeFlow is temporarily unavailable.'});
    }
    const data = Buffer.from(await upstream.arrayBuffer());
    for (const key of ['content-type', 'content-disposition', 'retry-after', 'x-request-id', 'x-idempotent-replay']) {
      const value = upstream.headers.get(key);
      if (value) res.setHeader(key, value);
    }
    res.status(upstream.status).end(data);
  } catch {
    res.status(502).json({error: 'TradeFlow could not reach the application server.'});
  }
}
