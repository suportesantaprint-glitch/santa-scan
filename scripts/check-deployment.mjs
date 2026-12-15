const origin = new URL(process.argv[2] || 'https://santa-scan.vercel.app').origin;
let failed = false;
let ricohOrigin = origin;
function loginCookie(response, cookie) {
  return response.headers.getSetCookie().some(value => value.startsWith(cookie + '=') && /;\s*HttpOnly\b/i.test(value));
}
function panel(vendor, cookie) {
  return (response, body) => response.ok &&
    (origin.startsWith('http:') || response.url.startsWith('https:')) &&
    body.includes(`action="${new URL(response.url).origin}/api/${vendor}/login"`) &&
    body.includes(`href="${new URL(response.url).origin}/api/${vendor}/assets/panel.css"`) &&
    body.includes('name="csrf"') && loginCookie(response, cookie);
}
for (const [path, valid, options] of [
  ['/', (r, body) => r.ok && body.includes('<html')],
  ['/api/health', (r, body) => r.ok && JSON.parse(body).service === 'santa-scan-api'],
  ['/api/ready', (r, body) => r.ok && JSON.parse(body).configured === true],
  ['/api/auth/login', (r) => r.status === 400, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }],
  ['/konica', panel('konica', 'santa_panel_login')],
  ['/ricoh', panel('ricoh', 'santa_ricoh_login')],
  ['/api/ricoh/assets/panel.css', (r, body) => r.ok && r.headers.get('content-type')?.startsWith('text/css') &&
    body.includes('.ricoh .login-card') && body.includes('.ricoh .intro:before'), { redirect: 'error' }],
  ['/api/ricoh/assets/panel.js', (r, body) => r.ok && /javascript/i.test(r.headers.get('content-type') ?? '') &&
    body.includes('onsubmit'), { redirect: 'error' }],
  ['/api/ricoh', (r, body) => r.ok && r.headers.get('content-type')?.startsWith('application/json') &&
    loginCookie(r, 'santa_ricoh_login') && Boolean(JSON.parse(body).csrf),
    { headers: { Accept: 'application/vnd.santascan.ricoh+json' }, redirect: 'error' }],
]) {
  try {
    const base = path.startsWith('/api/ricoh') ? ricohOrigin : origin;
    const response = await fetch(base + path, { ...options, signal: AbortSignal.timeout(15000) });
    const body = await response.text();
    const ok = valid(response, body);
    // The native client calls the final gateway directly and refuses redirects.
    if (path === '/ricoh' && ok) ricohOrigin = new URL(response.url).origin;
    console.log(`${ok ? 'OK' : 'PENDENTE'} ${path} HTTP ${response.status}`);
    if (!ok) failed = true;
  } catch { console.log(`FALHA ${path}`); failed = true; }
}
process.exitCode = failed ? 1 : 0;
