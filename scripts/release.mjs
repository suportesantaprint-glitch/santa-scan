import { readdir, readFile, writeFile, copyFile, mkdir, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const output = new URL('release/', root);
const serverOnly = process.argv.includes('--server-only');
async function isFile(url) {
  try { return (await lstat(url)).isFile(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
function excluded(name) {
  const lower = name.toLowerCase();
  return ['node_modules', '.tools', 'bin', 'target', '.next', '.vercel', '.git', 'gen', 'out', 'build',
    '.gradle', '.android', '.idea', '.cache', '.ds_store', '.npmrc', '.git-credentials', 'thumbs.db', 'cloudflare.config.ts', 'google-services.json',
    'local.properties', 'gradle.properties', 'keystore.properties', 'key.properties', 'signing.properties'].includes(lower) ||
    (lower.startsWith('.env') && lower !== '.env.example') ||
    lower.includes('.local.') || /(?:credentials|secrets?|keystore|service[-_]?account)(?:[-_.].*)?\.(?:json|properties|xml|txt|yml|yaml)$/.test(lower) ||
    ['secrets', 'credentials', 'keystore', 'keystores'].includes(lower) ||
    /\.(?:apk|apks|aab|idsig|dex|keystore|jks|bks|ks|p12|p8|pem|key|pfx|dump|backup|bak|log|tmp|sqlite3?|db|tsbuildinfo)$/.test(lower);
}
await mkdir(output, { recursive: true });
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  return value >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 255] ^ crc >>> 8;
  return (crc ^ 0xffffffff) >>> 0;
}
async function zip(fileName, entries) {
  const local = [], directory = []; let offset = 0;
  for (const [entryName, file] of entries) {
    let data = await readFile(file);
    // Windows CMD can discard characters after bare LF. Never rely on checkout settings.
    if (/\.(cmd|bat|ps1)$/i.test(entryName)) {
      const source = data.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n');
      data = Buffer.from((/\.ps1$/i.test(entryName) ? '\uFEFF' : '') + source, 'utf8');
    }
    const compressed = deflateRawSync(data, { level: 9 });
    const name = Buffer.from(entryName, 'utf8'), crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(8, 8); header.writeUInt16LE(0x5d8e, 12); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8); central.writeUInt16LE(8, 10); central.writeUInt16LE(0x5d8e, 14);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    local.push(header, name, compressed); directory.push(central, name);
    offset += header.length + name.length + compressed.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  await writeFile(new URL(fileName, output), Buffer.concat([...local, central, end]));
}
await copyFile(new URL('docs/INSTALACAO-WINDOWS.txt', root), new URL('LEIA-ME.txt', output));
await copyFile(new URL('docs/AUDITORIA-E-ENTREGA.md', root), new URL('AUDITORIA-E-ENTREGA.md', output));
await copyFile(new URL('embedded/konica/README.md', root), new URL('LEIA-ME-KONICA.md', output));
await copyFile(new URL('embedded/ricoh/LEIA-ME.txt', root), new URL('LEIA-ME-RICOH.txt', output));
const launcher = new URL('SantaScan.exe', output);
if (serverOnly && !await isFile(launcher)) {
  console.log('SantaScan.exe ausente. O pacote portátil foi omitido.');
} else {
  await zip('SantaScan-1.0.0-Windows-x64-Portatil.zip', [
    ['SantaScan.exe', launcher],
    ['SantaScan.exe.config', new URL('SantaScan.exe.config', output)],
    ['LEIA-ME.txt', new URL('LEIA-ME.txt', output)],
  ]);
}

const projectEntries = [];
const dirs = ['src', 'public', 'server', 'api', 'scripts', 'tests', 'desktop', 'docs', 'deploy', 'dist', 'build', '.github', 'capture', 'embedded', 'preview', 'functions/src'];
async function walk(url, prefix) {
  for (const item of await readdir(url, { withFileTypes: true })) {
    if (excluded(item.name)) continue;
    const child = new URL(encodeURIComponent(item.name) + (item.isDirectory() ? '/' : ''), url);
    const path = `${prefix}/${item.name}`;
    if (item.isDirectory()) await walk(child, path);
    else if (item.isFile()) projectEntries.push([`santa-scan/${path}`, child]);
  }
}
for (const dir of dirs) await walk(new URL(dir + '/', root), dir);
for (const file of [
  'README.md', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'index.html', '.gitignore', '.gitattributes', '.env.example',
  'server.ts', 'firebase-applet-config.json', 'firebase-blueprint.json', 'firebase.json', 'vercel.json',
  'firestore.rules', 'storage.rules', 'security_spec.md', 'eslint.config.mjs',
  'functions/package.json', 'functions/tsconfig.json',
]) {
  const url = new URL(file, root);
  if (await isFile(url)) projectEntries.push([`santa-scan/${file}`, url]);
}
await zip('SantaScan-1.0.0-Projeto-e-Servidor.zip', projectEntries);

const serverEntries = projectEntries.filter(([name]) => ['build/', 'dist/', 'deploy/', 'docs/', 'embedded/konica/'].some(prefix => name.startsWith('santa-scan/' + prefix)) ||
  ['README.md', 'package.json', 'package-lock.json', '.env.example', 'scripts/check-config.mjs', 'scripts/check-deployment.mjs',
    'embedded/ricoh/LEIA-ME.txt'].some(file => name === `santa-scan/${file}`))
  .map(([name, file]) => [name.replace(/^santa-scan\//, ''), file]);
await zip('SantaScan-1.0.0-Servidor-Windows.zip', serverEntries);
const panelEntries = [...serverEntries,
  ['InstalarServidor.cmd', new URL('deploy/windows/InstalarServidor.cmd', root)],
  ['InstalarServidor.ps1', new URL('deploy/windows/InstalarServidor.ps1', root)],
  ['identidade/SantaScan.ico', new URL('public/SantaScan.ico', root)],
  ['identidade/logo-original.png', new URL('public/santa-scan-logo.png', root)],
];
await zip('SantaScan-Konica-bizhub-0.1.1.zip', [...panelEntries,
  ['LEIA-ME-KONICA.md', new URL('embedded/konica/README.md', root)],
  ['HOMOLOGACAO.md', new URL('embedded/konica/HOMOLOGACAO.md', root)],
]);
await zip('SantaScan-Ricoh-MP501-0.1.0.zip', [...panelEntries,
  ['LEIA-ME-RICOH.txt', new URL('embedded/ricoh/LEIA-ME.txt', root)],
]);

let checksums = '';
for (const name of (await readdir(output)).sort()) {
  if (name === 'SHA256SUMS.txt' || excluded(name)) continue;
  const url = new URL(encodeURIComponent(name), output);
  if (!await isFile(url)) continue;
  checksums += `${createHash('sha256').update(await readFile(url)).digest('hex')}  ${name}\n`;
}
await writeFile(new URL('SHA256SUMS.txt', output), checksums);
console.log(`Entrega gerada: ${projectEntries.length} arquivos do projeto; nenhum node_modules, .env ou chave de serviço incluído.`);
