import childProcess from 'node:child_process';
import { constants } from 'node:fs';
import { access, chmod, lstat, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { normalizeCnpj } from '../password.ts';
import { safeId } from '../postgres/accounts.ts';
import { fail, HttpError } from '../postgres/db.ts';
import { diskPath, fileRoot } from '../postgres/files.ts';
import type { PanelFile } from './ricoh.ts';

type Source = 'glass' | 'feeder' | 'duplex';
type Scanner = { engine: string; device: string };
let busy = false;

async function configuredScanner(cnpj: string): Promise<Scanner | undefined> {
  const company = normalizeCnpj(process.env.SANTA_SCAN_RICOH_CNPJ);
  const engine = process.env.SANTA_CAPTURE_ENGINE?.trim();
  const device = process.env.SANTA_SCAN_RICOH_DEVICE?.trim();
  if (!company || normalizeCnpj(cnpj) !== company || !engine || !isAbsolute(engine) ||
      !device || device.startsWith('-') || /\p{Cc}/u.test(device)) return;
  try {
    if (!(await stat(engine)).isFile()) return;
    await access(engine, constants.X_OK);
    return { engine, device };
  } catch { return; }
}

export async function scannerAvailable(cnpj: string): Promise<boolean> {
  return Boolean(await configuredScanner(cnpj));
}

function scannerEnvironment(directory: string): NodeJS.ProcessEnv {
  // Preserve the Windows account's driver configuration, never server credentials.
  const env: NodeJS.ProcessEnv = { TEMP: directory, TMP: directory, TMPDIR: directory };
  for (const name of ['SystemRoot', 'WINDIR', 'PATH', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData',
    'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'LANG']) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

function capture(scanner: Scanner, source: Source, directory: string): Promise<string> {
  const output = join(directory, 'scan.pdf');
  return new Promise((resolve, reject) => {
    childProcess.execFile(scanner.engine, [
      '--noprofile', '--driver', 'twain', '--device', scanner.device, '--source', source,
      '--dpi', '300', '--bitdepth', 'gray', '--pagesize', 'a4', '--disableocr', '-o', output,
    ], {
      cwd: directory, env: scannerEnvironment(directory), shell: false, windowsHide: true,
      timeout: 75_000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024,
    }, error => {
      if (error?.killed) reject(new HttpError(504, 'A Ricoh demorou para responder. Verifique o equipamento antes de tentar novamente.'));
      else if (error) reject(error);
      else resolve(output);
    });
  });
}

export async function scanRicoh(cnpj: string, source: Source, maxBytes: number): Promise<PanelFile> {
  if (!['glass', 'feeder', 'duplex'].includes(source)) fail(400, 'Origem de papel inválida.');
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) fail(400, 'Limite de arquivo inválido.');
  const scanner = await configuredScanner(cnpj);
  if (!scanner) return fail(503, 'A digitalização direta da Ricoh está indisponível para esta empresa.');
  if (busy) fail(409, 'A Ricoh está em uso. Aguarde o fim da digitalização e tente novamente.');
  busy = true;
  try {
    await mkdir(fileRoot(), { recursive: true, mode: 0o700 });
    const directory = await mkdtemp(join(fileRoot(), '.ricoh-'));
    try {
      const output = await capture(scanner, source, directory);
      const info = await lstat(output);
      if (!info.isFile() || info.nlink !== 1 || !info.size) fail(409, 'A Ricoh não gerou um PDF. Confira os originais e tente novamente.');
      if (info.size > maxBytes) fail(413, 'O PDF excede o tamanho permitido. Divida o lote e tente novamente.');
      const filename = safeId() + '.bin', path = diskPath(filename);
      await chmod(output, 0o600);
      await rename(output, path);
      return { filename, path, size: info.size, originalname: 'Ricoh-MP501.pdf' };
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
        .catch(() => console.error('Não foi possível limpar a pasta temporária da Ricoh.'));
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    return fail(503, 'Não foi possível digitalizar. Confira o papel, a conexão da Ricoh e o driver TWAIN no servidor.');
  } finally {
    busy = false;
  }
}
