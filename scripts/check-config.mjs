import 'dotenv/config';
let failed = false;
for (const key of ['DATABASE_URL', 'SANTA_SCAN_DATA_DIR', 'SANTA_SCAN_SIGNING_KEY', 'WEB_ORIGIN', 'PUBLIC_API_URL']) {
  const present = Boolean(process.env[key]); console.log(`${present ? 'OK' : 'PENDENTE'} ${key}`); if (!present) failed = true;
}
if (process.env.SANTA_SCAN_SIGNING_KEY && process.env.SANTA_SCAN_SIGNING_KEY.length < 32) { console.log('PENDENTE chave de assinatura com pelo menos 32 caracteres'); failed = true; }
console.log(`${process.env.GEMINI_API_KEY ? 'OK' : 'OPCIONAL PENDENTE'} GEMINI_API_KEY (OCR)`);
console.log('Vercel requer SANTA_SCAN_BACKEND_URL e SANTA_SCAN_GATEWAY_TOKEN; não são credenciais do PostgreSQL.');
console.log('Nenhum segredo foi exibido. Confira a conexão PostgreSQL com npm run db:check.');
process.exitCode = failed ? 1 : 0;
