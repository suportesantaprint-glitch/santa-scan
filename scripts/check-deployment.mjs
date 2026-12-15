const origin = new URL(process.argv[2] || 'https://santa-scan.vercel.app').origin;
let failed = false;
for (const [path, valid] of [
  ['/', (r, body) => r.ok && body.includes('<html')],
  ['/api/health', (r, body) => r.ok && JSON.parse(body).service === 'santa-scan-api'],
  ['/api/ready', (r, body) => r.ok && JSON.parse(body).configured === true],
  ['/api/auth/login', (r) => r.status === 400],
]) {
  try {
    const response = await fetch(origin + path, {
      ...(path === '/api/auth/login' ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.text();
    const ok = valid(response, body);
    console.log(`${ok ? 'OK' : 'PENDENTE'} ${path} HTTP ${response.status}`);
    if (!ok) failed = true;
  } catch { console.log(`FALHA ${path}`); failed = true; }
}
process.exitCode = failed ? 1 : 0;
