import { constants } from 'node:fs';
import { access, lstat, mkdir, open, opendir, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { safeId } from '../postgres/accounts.ts';
import { fail, HttpError } from '../postgres/db.ts';
import { diskPath, fileRoot } from '../postgres/files.ts';

export type PanelFile = { path: string; filename: string; originalname: string; size: number };
const pending = 'O PDF ainda não está pronto. Confira o código no nome do arquivo, aguarde o fim da digitalização e tente receber novamente.';

// The service reads a local folder. The printer gets a share for its own CNPJ only.
async function inbox(cnpj: string): Promise<string> {
  const root = process.env.SANTA_SCAN_RICOH_INBOX;
  if (!root || !isAbsolute(root) || !/^[A-Z0-9]{12}\d{2}$/.test(cnpj)) fail(503, 'Pasta da Ricoh indisponível para esta empresa.');
  const dir = join(await realpath(root), cnpj);
  if (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir) fail(503, 'Pasta da Ricoh inválida.');
  await access(dir, constants.R_OK);
  return dir;
}

export async function ricohInboxAvailable(cnpj: string) {
  try { await inbox(cnpj); return true; } catch { return false; }
}

async function selectScan(directory: string, code: string) {
  if (!/^\d{10}$/.test(code)) fail(403, 'Código de digitalização inválido.');
  // A sequence is a split job. Never silently import just its first page.
  const pattern = new RegExp('^' + code + '(?:[ _-]?\\d{12}(?:\\d{2})?)?([ _-]\\d{1,6})?\\.pdf$', 'i');
  let match: string | undefined;
  for await (const entry of await opendir(directory)) {
    const matchName = pattern.exec(entry.name);
    if (!matchName) continue;
    if (matchName[1]) fail(409, 'PDF dividido em partes. Gere outro código e digitalize em PDF multipágina sem divisão.');
    if (!entry.isFile()) fail(409, 'Entrada inválida. Envie um novo PDF.');
    if (match) fail(409, 'Há mais de um PDF para o mesmo código. Volte ao destino e gere outro código.');
    match = entry.name;
  }
  return match || fail(409, pending);
}

export async function stageRicohScan(cnpj: string, code: string, issued: Date, maxBytes: number): Promise<PanelFile> {
  try {
    const dir = await inbox(cnpj);
    const name = await selectScan(dir, code);
    const source = join(dir, name);
    const info = await lstat(source);
    if (!info.isFile() || info.nlink !== 1 || info.mtimeMs < issued.getTime() - 1000) fail(409, pending);
    if (info.size > maxBytes) fail(413, 'O PDF excede 50 MiB. Reduza a resolução ou divida o lote.');
    if (info.size < 5) fail(409, pending);
    const handle = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const unchanged = async () => {
        const current = await handle.stat();
        if (!current.isFile() || current.nlink !== 1 || current.dev !== info.dev || current.ino !== info.ino ||
            current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ctimeMs !== info.ctimeMs) fail(409, pending);
      };
      await delay(400);
      await unchanged();
      if (await selectScan(dir, code) !== name) fail(409, pending);
      await mkdir(fileRoot(), { recursive: true });
      const filename = safeId() + '.bin', path = diskPath(filename);
      const output = await open(path, 'wx', 0o600);
      try {
        try {
          const buffer = Buffer.alloc(128 * 1024);
          for (let offset = 0; offset < info.size;) {
            const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, info.size - offset), offset);
            if (!bytesRead) fail(409, pending);
            await output.writeFile(buffer.subarray(0, bytesRead));
            offset += bytesRead;
          }
          await unchanged();
        } finally { await output.close(); }
      } catch (error) {
        await unlink(path).catch(() => {});
        throw error;
      }
      return { filename, path, size: info.size, originalname: 'Ricoh-MP501.pdf' };
    } finally { await handle.close(); }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (['EBUSY', 'ENOENT', 'EAGAIN'].includes((error as NodeJS.ErrnoException)?.code || '')) fail(409, pending);
    return fail(503, 'Não foi possível ler a pasta da Ricoh. Peça ao responsável para conferir o acesso do servidor.');
  }
}

export async function checkRicohPdf(file: PanelFile) {
  const handle = await open(file.path, 'r');
  try {
    const tail = Buffer.alloc(Math.min(file.size, 1024));
    const { bytesRead } = await handle.read(tail, 0, tail.length, file.size - tail.length);
    if (!/%%EOF[\s\x00]*$/.test(tail.toString('latin1', 0, bytesRead))) fail(409, 'O PDF está incompleto. Aguarde a conclusão do envio antes de tentar novamente.');
  } finally { await handle.close(); }
}
