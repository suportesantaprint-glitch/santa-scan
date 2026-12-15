// Bundle the exact panel assets served by Windows. Authentication and HTML stay on the private API.
import gateway from './gateway.ts';
import css from '../../server/panel/panel.css' with { type: 'text' };
import js from '../../server/panel/panel.js' with { type: 'text' };

export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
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
