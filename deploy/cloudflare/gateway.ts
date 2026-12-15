interface Environment {
  PRIVATE_API: { fetch(request: Request): Promise<Response> };
  GATEWAY_TOKEN: string;
}
async function equalSecret(one: string, two: string) {
  const digest = (value: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const [a, b] = await Promise.all([digest(one), digest(two)]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let difference = 0; for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}
export default {
  async fetch(request: Request, env: Environment): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    // Only the listed panel routes and short-lived transfer capabilities bypass the proxy secret.
    const capability = /^\/api\/uploads\/binary\/[A-Za-z0-9_-]{40,60}$/.test(url.pathname) && ['POST', 'OPTIONS'].includes(request.method) ||
      /^\/api\/download\/[A-Za-z0-9_.-]{20,1500}$/.test(url.pathname) && ['GET', 'HEAD'].includes(request.method) ||
      /^\/api\/(?:konica|ricoh)\/uploads\/[A-Za-z0-9_-]{43}$/.test(url.pathname) && ['POST', 'GET'].includes(request.method);
    const panelPage = /^\/api\/(?:konica|ricoh)\/?$/.test(url.pathname) && request.method === 'GET' ||
      /^\/api\/(?:konica|ricoh)\/assets\/panel\.(css|js)$/.test(url.pathname) && request.method === 'GET' ||
      /^\/api\/(?:konica|ricoh)\/(home|help)$/.test(url.pathname) && request.method === 'GET' ||
      /^\/api\/(?:konica|ricoh)\/(login|logout|prepare)$/.test(url.pathname) && request.method === 'POST';
    const fromProxy = Boolean(env.GATEWAY_TOKEN && await equalSecret(request.headers.get('x-santa-gateway-token') || '', env.GATEWAY_TOKEN));
    if (!capability && !panelPage && !fromProxy) return Response.json({ error: 'Gateway não autorizado.' }, { status: 403 });
    const target = new URL(`http://localhost:3000${url.pathname}${url.search}`);
    const headers = new Headers(request.headers);
    headers.delete('x-santa-gateway-token'); headers.delete('host');
    if (!fromProxy) headers.delete('x-santa-panel-proxy');
    // The Windows API is reachable only through this fixed VPC service binding.
    headers.set('x-santa-client-ip', !fromProxy ? request.headers.get('CF-Connecting-IP') || 'unknown' : request.headers.get('x-santa-client-ip') || request.headers.get('CF-Connecting-IP') || 'unknown');
    try {
      const response = await env.PRIVATE_API.fetch(new Request(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: 'manual' }));
      const outgoing = new Response(response.body, response); outgoing.headers.set('Cache-Control', 'no-store'); return outgoing;
    } catch { return Response.json({ error: 'Servidor Windows ou túnel indisponível.' }, { status: 502 }); }
  },
};
