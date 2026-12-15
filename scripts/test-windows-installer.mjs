import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

if (process.platform !== 'win32') throw new Error('Execute a regressao do instalador em Windows.');
const root = fileURLToPath(new URL('../', import.meta.url));
const archive = resolve(process.argv[2] || join(root, 'release/SantaScan-Konica-bizhub-0.1.1.zip'));
const temporary = await mkdtemp(join(tmpdir(), 'Santa Scan instalador '));
const extracted = join(temporary, 'Pacote completo com espacos');
const windowsRoot = process.env.SystemRoot || 'C:\\Windows';
const powershell = join(windowsRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const shell = process.env.ComSpec || join(windowsRoot, 'System32/cmd.exe');
// A parent PowerShell 7 can expose its incompatible archive module to Windows PowerShell 5.1.
const unzip = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "$ErrorActionPreference = 'Stop'; Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Archive/Microsoft.PowerShell.Archive.psd1') -Force; Expand-Archive -LiteralPath $env:SANTA_SCAN_TEST_ARCHIVE -DestinationPath $env:SANTA_SCAN_TEST_TARGET; if (!(Test-Path -LiteralPath (Join-Path $env:SANTA_SCAN_TEST_TARGET 'InstalarServidor.cmd'))) { throw 'O ZIP nao foi extraido por completo.' }"], {
  env: { ...process.env, SANTA_SCAN_TEST_ARCHIVE: archive, SANTA_SCAN_TEST_TARGET: extracted },
  encoding: 'utf8', timeout: 30000,
});
if (unzip.error) throw unzip.error;
assert.equal(unzip.status, 0, unzip.stdout + unzip.stderr);

function run(launcher) {
  const result = spawnSync(shell, ['/d', '/s', '/c', 'call "' + launcher + '" -CheckOnly'], {
    windowsVerbatimArguments: true, cwd: join(windowsRoot, 'System32'),
    encoding: 'utf8', input: '\r\n', timeout: 30000,
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}
for (const relative of ['InstalarServidor.cmd', 'deploy/windows/InstalarServidor.cmd']) {
  const bytes = await readFile(join(extracted, relative));
  assert.ok(bytes.every(value => value < 128), 'Lancador CMD deve usar ASCII: ' + relative);
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) assert.equal(bytes[i - 1], 13, 'LF sem CR no pacote: ' + relative);
  const result = run(join(extracted, relative));
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Pacote verificado\./);
  assert.doesNotMatch(result.output, /not recognized|reconhecido como/);
  console.log('OK: ' + relative + ' executado de System32, em pasta com espacos.');
}
for (const relative of ['InstalarServidor.ps1', 'deploy/windows/InstalarServidor.ps1']) {
  const bytes = await readFile(join(extracted, relative));
  assert.deepEqual([...bytes.subarray(0, 3)], [239, 187, 191], 'PowerShell precisa de UTF-8 BOM para Windows PowerShell 5.1.');
}
const environment = join(extracted, '.env'), sentinel = 'SANTA_SCAN_TEST_SENTINEL=preservar\r\n';
await writeFile(environment, sentinel);
assert.equal(run(join(extracted, 'InstalarServidor.cmd')).status, 0);
assert.equal(await readFile(environment, 'utf8'), sentinel);
console.log('OK: -CheckOnly preservou .env e nao executou instalacao.');

const incomplete = join(temporary, 'Pacote incompleto');
await mkdir(join(incomplete, 'build'), { recursive: true });
await writeFile(join(incomplete, 'build/server.js'), '// marker; never executed');
for (const name of ['InstalarServidor.cmd', 'InstalarServidor.ps1']) await copyFile(join(extracted, name), join(incomplete, name));
const missing = run(join(incomplete, 'InstalarServidor.cmd'));
assert.equal(missing.status, 1, missing.output); assert.match(missing.output, /Pacote incompleto: falta package.json/);
console.log('OK: extracao parcial foi recusada antes de alterar o servidor.');

const launcherOnly = join(temporary, 'Somente lancador');
await mkdir(launcherOnly); await copyFile(join(extracted, 'InstalarServidor.cmd'), join(launcherOnly, 'InstalarServidor.cmd'));
const alone = run(join(launcherOnly, 'InstalarServidor.cmd'));
assert.equal(alone.status, 1, alone.output); assert.match(alone.output, /Extrair tudo/);
assert.doesNotMatch(alone.output, /not recognized|reconhecido como/);
console.log('OK: lancador isolado explicou como extrair o ZIP.');
console.log('Regressao do instalador Windows: passou. Nenhum banco, senha ou tarefa foi alterado.');
