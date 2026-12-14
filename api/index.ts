import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';

// Stable Vercel entry point. PostgreSQL and files stay on the Windows server.
export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const configured = process.env.SANTA_SCAN_BACKEND_URL, gatewayToken = process.env.SANTA_SCAN_GATEWAY_TOKEN;
    if (!configured || !gatewayToken) { res.statusCode = 503; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: 'Configure a ligação com o servidor local no Vercel.' })); return; }
    const backend = new URL(configured);
    if (backend.protocol !== 'https:' || backend.username || backend.password || backend.search || backend.hash) throw new Error('Backend inválido.');
    const incoming = new URL(req.url || '/api/health', 'https://santa-scan.vercel.app');
    if (!incoming.pathname.startsWith('/api/')) { res.statusCode = 404; res.end(); return; }
    const target = new URL(incoming.pathname + incoming.search, backend.origin);
    const headers = new Headers({ 'x-santa-gateway-token': gatewayToken, 'User-Agent': 'SantaScan-Vercel/1.0' });
    for (const name of ['authorization', 'content-type', 'accept', 'x-capture-secret', 'x-embedded-device', 'x-embedded-secret']) { const value = req.headers[name]; if (typeof value === 'string') headers.set(name, value); }
    const forwarded = req.headers['x-forwarded-for']; if (typeof forwarded === 'string') headers.set('x-santa-client-ip', forwarded.split(',')[0].trim());
    const method = req.method || 'GET';
    const body = ['GET', 'HEAD'].includes(method) ? undefined : req.body === undefined ? req : typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
    const response = await fetch(target, { method, headers, body: body as any, duplex: 'half', redirect: 'manual', signal: AbortSignal.timeout(280000) } as RequestInit);
    res.statusCode = response.status;
    for (const name of ['content-type', 'content-disposition', 'retry-after', 'x-content-type-options']) { const value = response.headers.get(name); if (value) res.setHeader(name, value); }
    if (response.body) Readable.fromWeb(response.body as any).pipe(res); else res.end();
  } catch {
    res.statusCode = 502; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: 'Servidor local indisponível. Verifique o serviço e o túnel.' }));
  }
}
