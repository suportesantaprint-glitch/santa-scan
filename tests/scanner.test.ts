import assert from 'node:assert/strict';
import childProcess, { type ExecFileException, type ExecFileOptions } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import { scannerAvailable, scanRicoh } from '../server/panel/scanner.ts';
import { HttpError } from '../server/postgres/db.ts';
import { diskPath, fileRoot } from '../server/postgres/files.ts';

const cnpj = '18798287000102', other = '11222333000181', device = 'RICOH MP 501 (A & B)';
const originalEnv = { ...process.env };
let root: string, engine: string;

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'Santa Scan '));
  engine = join(root, 'NAPS2.Console.cjs');
  await writeFile(engine, `#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const device = args[4], source = args[6], output = args.at(-1);
assert.deepEqual(args, [
  '--noprofile', '--driver', 'twain', '--device', device, '--source', source,
  '--dpi', '300', '--bitdepth', 'gray', '--pagesize', 'a4', '--disableocr', '-o', output
]);
assert.equal(path.extname(output), '.pdf');
assert.equal(path.dirname(output), process.env.TEMP);
assert.equal(fs.existsSync(output), false);
assert.equal(Object.keys(process.env).some(k => /^(SANTA_|DATABASE_URL|GEMINI_API_KEY)/i.test(k)), false);
const scratch = path.join(process.env.TEMP, 'extra.tmp');
fs.writeFileSync(scratch, 'private');
switch (device) {
  case 'error':
    fs.writeFileSync(output, 'partial');
    console.error('confidential', output);
    process.exitCode = 1;
    break;
  case 'empty': fs.writeFileSync(output, ''); break;
  case 'link': fs.linkSync(scratch, output); break;
  case 'timeout': setTimeout(() => {}, 5000); break;
  default:
    assert.equal(device, ${JSON.stringify(device)});
    fs.writeFileSync(output, '%PDF-1.4\\n' + source + '\\n%%EOF\\n');
}
`, { mode: 0o700 });

  // Windows needs an interpreter for the fixture. Run a real subprocess on both platforms.
  const execute = childProcess.execFile;
  mock.method(childProcess, 'execFile', (file: string, args: string[], options: ExecFileOptions, done: (err: ExecFileException | null) => void) => {
    assert.equal(file, engine);
    assert.equal(options.shell, false);
    assert.ok(options.timeout && options.timeout > 0 && options.timeout < 90_000);
    if (args.includes('timeout')) options.timeout = 50;
    return process.platform === 'win32' ? execute(process.execPath, [file, ...args], options, done) : execute(file, args, options, done);
  });
});
beforeEach(() => {
  Object.assign(process.env, {
    SANTA_CAPTURE_ENGINE: engine, SANTA_SCAN_RICOH_DEVICE: device, SANTA_SCAN_RICOH_CNPJ: '18.798.287/0001-02',
    SANTA_SCAN_DATA_DIR: join(root, 'dados'), SANTA_SCAN_SIGNING_KEY: 'private', DATABASE_URL: 'private', GEMINI_API_KEY: 'private',
  });
});
after(async () => {
  mock.restoreAll();
  process.env = originalEnv;
  if (root) await rm(root, { recursive: true, force: true });
});

function status(expected: number) {
  return (error: unknown) => {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, expected);
    assert.ok(!error.message.includes(root));
    assert.doesNotMatch(error.message, /confidential|private|NAPS2\.Console/);
    return true;
  };
}

test('TWAIN exige empresa válida e autorizada, dispositivo e executável absoluto do servidor', async () => {
  assert.equal(await scannerAvailable(cnpj), true);
  assert.equal(await scannerAvailable(other), false);
  await assert.rejects(scanRicoh(other, 'glass', 1024), status(503));
  await assert.rejects(scanRicoh(cnpj, '--output' as 'glass', 1024), status(400));
  await assert.rejects(scanRicoh(cnpj, 'glass', NaN), status(400));
  for (const key of ['SANTA_CAPTURE_ENGINE', 'SANTA_SCAN_RICOH_CNPJ', 'SANTA_SCAN_RICOH_DEVICE']) {
    const saved = process.env[key]!;
    delete process.env[key];
    assert.equal(await scannerAvailable(cnpj), false);
    process.env[key] = saved;
  }
  for (const bad of ['NAPS2.Console.exe', root, join(root, 'missing.exe')]) {
    process.env.SANTA_CAPTURE_ENGINE = bad;
    assert.equal(await scannerAvailable(cnpj), false);
  }
  process.env.SANTA_CAPTURE_ENGINE = engine;
  for (const bad of ['   ', ' --driver', 'MP\n501']) {
    process.env.SANTA_SCAN_RICOH_DEVICE = bad;
    assert.equal(await scannerAvailable(cnpj), false);
  }
});

test('TWAIN transmite cada origem em um argumento e entrega apenas o arquivo privado', async () => {
  for (const source of ['glass', 'feeder', 'duplex'] as const) {
    const pdf = '%PDF-1.4\n' + source + '\n%%EOF\n';
    const file = await scanRicoh(cnpj, source, pdf.length);
    assert.equal(file.path, diskPath(file.filename));
    assert.equal(file.originalname, 'Ricoh-MP501.pdf');
    assert.equal(file.size, pdf.length);
    assert.equal(await readFile(file.path, 'utf8'), pdf);
    assert.deepEqual(await readdir(fileRoot()), [file.filename]);
    if (process.platform !== 'win32') assert.equal((await stat(file.path)).mode & 0o777, 0o600);
    await unlink(file.path);
  }
});

test('TWAIN libera o scanner e limpa arquivos incompletos, vinculados e grandes após falha', async () => {
  for (const [name, expected] of [['error', 503], ['empty', 409], ['link', 409], ['timeout', 504], [device, 413]] as const) {
    process.env.SANTA_SCAN_RICOH_DEVICE = name;
    await assert.rejects(scanRicoh(cnpj, 'feeder', 4), status(expected));
    assert.deepEqual(await readdir(fileRoot()), []);
  }
});

test('TWAIN bloqueia capturas simultâneas no mesmo processo', async () => {
  const results = await Promise.allSettled([scanRicoh(cnpj, 'glass', 1024), scanRicoh(cnpj, 'duplex', 1024)]);
  const success = results.find(result => result.status === 'fulfilled');
  const conflict = results.find(result => result.status === 'rejected');
  assert.ok(success && conflict);
  status(409)(conflict.reason);
  assert.deepEqual(await readdir(fileRoot()), [success.value.filename]);
  await unlink(success.value.path);
});
