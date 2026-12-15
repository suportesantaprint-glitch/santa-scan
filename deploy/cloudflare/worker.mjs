// Bundle the exact panel assets served by Windows. Only the private API can authenticate or load a destination.
import { reconnectPage, shouldOfferResume } from '../../server/panel/reconnect.ts';
import gateway from './gateway.ts';
import css from '../../server/panel/panel.css' with { type: 'text' };
import js from '../../server/panel/panel.js' with { type: 'text' };

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    // Windows installations predating this screen revoke the session on GET /api/ricoh.
    if (request.method === 'GET' && /^\/api\/ricoh\/?$/.test(path) &&
        !request.headers.has('x-santa-gateway-token') &&
        shouldOfferResume(request.headers.get('Cookie') || '', request.headers.get('Accept') || '', url.searchParams.get('novo') === '1')) {
      return new Response(reconnectPage, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      } });
    }
    const style = path === '/api/ricoh/assets/panel.css';
    if (request.method === 'GET' && (style || path === '/api/ricoh/assets/panel.js')) {
      return new Response(style ? css : js, {
        headers: {
          'Content-Type': (style ? 'text/css' : 'application/javascript') + '; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return gateway.fetch(request, env);
  },
};
